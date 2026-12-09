#!/usr/bin/env python3
"""Agregados do CNEFE 2022 para o painel (painel/).

Lê os zips do IBGE (um por UF, ex.: 12_AC.zip) e/ou o Parquet sem perda de cnefe_para_parquet.py
e grava, por UF, um JSON pequeno com contagens. Nada de linha individual sai daqui: o resultado
é só soma por município, por tipo de logradouro e por célula de uma grade de 0,1 grau.

    python pipeline/agregar_painel.py --zips DIR_ZIPS --saida DIR_AGREGADOS
    python pipeline/agregar_painel.py --parquet DIR_PARQUET --ufs MG,SP --saida DIR_AGREGADOS

Retomável: UF com <saida>/<UF>.json é pulada (use --refazer). Depois rode
pipeline/montar_painel.py para juntar as UFs no arquivo que o painel carrega.

As duas entradas dão o mesmo resultado, porque o Parquet guarda todas as colunas como texto.
Para conferir, rode as duas numa UF pequena e compare os JSON.
"""
from __future__ import annotations

import argparse
import json
import shutil
import sys
import tempfile
import time
import zipfile
from pathlib import Path

UFS = {
    "11": "RO", "12": "AC", "13": "AM", "14": "RR", "15": "PA", "16": "AP", "17": "TO",
    "21": "MA", "22": "PI", "23": "CE", "24": "RN", "25": "PB", "26": "PE", "27": "AL", "28": "SE",
    "29": "BA", "31": "MG", "32": "ES", "33": "RJ", "35": "SP", "41": "PR", "42": "SC", "43": "RS",
    "50": "MS", "51": "MT", "52": "GO", "53": "DF",
}
GRADE = 0.1  # graus; ~11 km no equador

COMP = [f"NOM_COMP_ELEM{i}" for i in range(1, 6)]
QUADRA_LOTE = " OR ".join(f"{c} IN ('QUADRA', 'LOTE')" for c in COMP)

SQL_MUNICIPIO = f"""
SELECT CAST(COD_MUNICIPIO AS VARCHAR) AS m,
       count(*) AS n,
       {", ".join(f"count(*) FILTER (WHERE COD_ESPECIE = '{e}') AS e{e}" for e in range(1, 9))},
       {", ".join(f"count(*) FILTER (WHERE NV_GEO_COORD = '{g}') AS g{g}" for g in range(1, 7))},
       count(*) FILTER (WHERE DSC_MODIFICADOR = 'SN' OR NUM_ENDERECO = '0') AS sem_numero,
       count(*) FILTER (WHERE {QUADRA_LOTE}) AS quadra_lote,
       count(*) FILTER (WHERE CEP LIKE '%000') AS cep_000,
       count(*) FILTER (WHERE CEP IS NULL) AS sem_cep,
       count(DISTINCT CEP) AS ceps,
       count(DISTINCT concat_ws('|', NOM_TIPO_SEGLOGR, NOM_TITULO_SEGLOGR, NOM_SEGLOGR)) AS vias,
       count(DISTINCT COD_SETOR) AS setores
FROM fonte GROUP BY 1 ORDER BY 1
"""

SQL_TIPO_VIA = """
SELECT coalesce(NOM_TIPO_SEGLOGR, '(sem tipo)') AS tipo, count(*) AS n
FROM fonte GROUP BY 1 ORDER BY 2 DESC, 1
"""

# Coordenadas de centróide (NV_GEO_COORD 5 e 6) ficam fora do mapa: desenhariam pontos falsos.
SQL_GRADE = f"""
SELECT CAST(floor(TRY_CAST(LATITUDE AS DOUBLE) / {GRADE}) AS INTEGER) AS y,
       CAST(floor(TRY_CAST(LONGITUDE AS DOUBLE) / {GRADE}) AS INTEGER) AS x,
       count(*) AS n
FROM fonte
WHERE TRY_CAST(LATITUDE AS DOUBLE) BETWEEN -35 AND 6
  AND TRY_CAST(LONGITUDE AS DOUBLE) BETWEEN -75 AND -28
  AND coalesce(NV_GEO_COORD, '1') NOT IN ('5', '6')
GROUP BY 1, 2 ORDER BY 1, 2
"""


def agregar(con, uf: str, origem: str) -> dict:
    cols = [d[0] for d in con.execute("SELECT * FROM fonte LIMIT 0").description]
    faltando = {"COD_MUNICIPIO", "COD_ESPECIE", "NV_GEO_COORD", "CEP", "LATITUDE", "LONGITUDE",
                "NUM_ENDERECO", "DSC_MODIFICADOR", "COD_SETOR", "NOM_SEGLOGR", *COMP} - set(cols)
    if faltando:
        raise RuntimeError(f"{uf}: colunas ausentes: {sorted(faltando)}")
    t0 = time.time()
    cur = con.execute(SQL_MUNICIPIO)
    nomes = [d[0] for d in cur.description]
    municipios = {r[0]: dict(zip(nomes[1:], r[1:])) for r in cur.fetchall()}
    tipos = con.execute(SQL_TIPO_VIA).fetchall()
    grade = con.execute(SQL_GRADE).fetchall()
    return {
        "uf": uf, "origem": origem, "grade_graus": GRADE,
        "linhas": sum(m["n"] for m in municipios.values()),
        "municipios": municipios,
        "tipos_via": [[t, n] for t, n in tipos],
        "grade": [list(c) for c in grade],
        "segundos": round(time.time() - t0, 1),
    }


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--zips", type=Path, help="pasta com os zips do IBGE (<cod>_<UF>.zip)")
    p.add_argument("--parquet", type=Path, help="pasta do Parquet sem perda (uf=<UF>/COD_MUNICIPIO=*/)")
    p.add_argument("--saida", type=Path, required=True)
    p.add_argument("--ufs", help="lista de UFs, ex.: MG,SP (padrão: todas as encontradas)")
    p.add_argument("--memoria", default="3GB")
    p.add_argument("--threads", type=int, default=2)
    p.add_argument("--refazer", action="store_true")
    a = p.parse_args()
    if not a.zips and not a.parquet:
        p.error("informe --zips ou --parquet")

    import duckdb

    filtro = set(a.ufs.upper().split(",")) if a.ufs else None
    a.saida.mkdir(parents=True, exist_ok=True)
    fontes: list[tuple[str, str, Path]] = []
    if a.zips:
        for z in sorted(a.zips.glob("*_*.zip")):
            cod, uf = z.stem.split("_", 1)
            if UFS.get(cod) == uf:
                fontes.append((uf, "zip", z))
    if a.parquet:
        ja = {f[0] for f in fontes}
        for d in sorted(a.parquet.glob("uf=*")):
            uf = d.name[3:]
            if uf in UFS.values() and uf not in ja:
                fontes.append((uf, "parquet", d))
    if filtro:
        fontes = [f for f in fontes if f[0] in filtro]
    if not fontes:
        print("nenhuma UF encontrada", file=sys.stderr)
        return 1

    for uf, tipo, caminho in fontes:
        destino = a.saida / f"{uf}.json"
        if destino.exists() and not a.refazer:
            print(f"{uf}: já existe, pulando")
            continue
        con = duckdb.connect()
        con.execute(f"SET memory_limit = '{a.memoria}'; SET threads = {a.threads}")
        tmp = None
        try:
            if tipo == "zip":
                tmp = Path(tempfile.mkdtemp(prefix=f"painel_{uf}_"))
                with zipfile.ZipFile(caminho) as zf:
                    csvs = [n for n in zf.namelist() if n.lower().endswith(".csv")]
                    if len(csvs) != 1:
                        raise RuntimeError(f"{caminho.name}: esperado 1 CSV, achei {csvs}")
                    zf.extract(csvs[0], tmp)
                csv = (tmp / csvs[0]).as_posix().replace("'", "''")
                con.execute(f"CREATE VIEW fonte AS SELECT * FROM read_csv('{csv}', delim=';', header=true, "
                            f"all_varchar=true, quote='\"')")
            else:
                glob = (caminho / "*" / "*.parquet").as_posix().replace("'", "''")
                con.execute(f"CREATE VIEW fonte AS SELECT * FROM read_parquet('{glob}', hive_partitioning=true, "
                            f"hive_types={{'COD_MUNICIPIO': VARCHAR}})")
            r = agregar(con, uf, tipo)
        finally:
            con.close()
            if tmp:
                shutil.rmtree(tmp, ignore_errors=True)
        destino.write_text(json.dumps(r, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"{uf}: {r['linhas']:,} linhas, {len(r['municipios'])} municípios, "
              f"{len(r['grade'])} células, {r['segundos']} s", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
