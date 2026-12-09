#!/usr/bin/env python3
"""Junta os agregados por UF (agregar_painel.py) no arquivo que o painel carrega.

    python pipeline/montar_painel.py --agregados DIR_AGREGADOS --municipios municipios.csv \\
        --saida painel/dados/cnefe2022.json

--municipios é o CSV de https://github.com/kelvins/municipios-brasileiros (MIT), usado só para o
nome e o ponto da sede de cada município (colunas codigo_ibge, nome, latitude, longitude). Os
números vêm todos do CNEFE.

Falta de UF não é erro silencioso: o arquivo registra quais UFs entraram, e o painel mostra.
"""
from __future__ import annotations

import argparse
import csv
import json
import sys
from datetime import date
from pathlib import Path

UFS = [  # (sigla, código, nome)
    ("RO", "11", "Rondônia"), ("AC", "12", "Acre"), ("AM", "13", "Amazonas"), ("RR", "14", "Roraima"),
    ("PA", "15", "Pará"), ("AP", "16", "Amapá"), ("TO", "17", "Tocantins"), ("MA", "21", "Maranhão"),
    ("PI", "22", "Piauí"), ("CE", "23", "Ceará"), ("RN", "24", "Rio Grande do Norte"), ("PB", "25", "Paraíba"),
    ("PE", "26", "Pernambuco"), ("AL", "27", "Alagoas"), ("SE", "28", "Sergipe"), ("BA", "29", "Bahia"),
    ("MG", "31", "Minas Gerais"), ("ES", "32", "Espírito Santo"), ("RJ", "33", "Rio de Janeiro"),
    ("SP", "35", "São Paulo"), ("PR", "41", "Paraná"), ("SC", "42", "Santa Catarina"),
    ("RS", "43", "Rio Grande do Sul"), ("MS", "50", "Mato Grosso do Sul"), ("MT", "51", "Mato Grosso"),
    ("GO", "52", "Goiás"), ("DF", "53", "Distrito Federal"),
]
CAMPOS = (["n"] + [f"e{i}" for i in range(1, 9)] + [f"g{i}" for i in range(1, 7)]
          + ["sem_numero", "quadra_lote", "cep_000", "ceps", "vias", "setores"])
TIPOS_POR_UF = 15


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--agregados", type=Path, required=True)
    p.add_argument("--municipios", type=Path, required=True)
    p.add_argument("--saida", type=Path, required=True)
    a = p.parse_args()

    with a.municipios.open(encoding="utf-8") as f:
        sedes = {r["codigo_ibge"]: (r["nome"], round(float(r["latitude"]), 3), round(float(r["longitude"]), 3))
                 for r in csv.DictReader(f)}

    ufs, municipios, tipos, celulas = [], [], {}, []
    for sigla, cod, nome in UFS:
        arq = a.agregados / f"{sigla}.json"
        if not arq.exists():
            print(f"aviso: {sigla} sem agregado, fica fora", file=sys.stderr)
            continue
        d = json.loads(arq.read_text(encoding="utf-8"))
        if d["uf"] != sigla:
            raise SystemExit(f"{arq}: UF {d['uf']} != {sigla}")
        iu = len(ufs)
        ufs.append({"sigla": sigla, "cod": cod, "nome": nome, "origem": d["origem"]})
        for m, v in d["municipios"].items():
            if not m.startswith(cod):
                raise SystemExit(f"{sigla}: município {m} fora da UF")
            nome, lat, lon = sedes.get(m, (m, None, None))
            municipios.append([m, nome, iu, lat, lon] + [v[c] for c in CAMPOS])
        tipos[sigla] = d["tipos_via"][:TIPOS_POR_UF] + (
            [["(outros)", sum(n for _, n in d["tipos_via"][TIPOS_POR_UF:])]] if len(d["tipos_via"]) > TIPOS_POR_UF else [])
        celulas += [[y, x, n, iu] for y, x, n in d["grade"]]
        passo = d["grade_graus"]

    sem_nome = [m[0] for m in municipios if m[1] == m[0]]
    if sem_nome:
        print(f"aviso: {len(sem_nome)} municípios sem nome no CSV: {sem_nome[:5]}", file=sys.stderr)
    saida = {
        "fonte": "IBGE, Cadastro Nacional de Endereços para Fins Estatísticos (CNEFE), Censo Demográfico 2022",
        "licenca": "CC BY 4.0 (agregados); nomes dos municípios: kelvins/municipios-brasileiros (MIT)",
        "gerado_em": date.today().isoformat(),
        "ufs": ufs,
        "campos": ["cod", "nome", "uf", "lat", "lon"] + list(CAMPOS),
        "municipios": municipios,
        "tipos_via": tipos,
        "grade": {"passo_graus": passo, "campos": ["y", "x", "n", "uf"], "celulas": celulas},
    }
    a.saida.parent.mkdir(parents=True, exist_ok=True)
    a.saida.write_text(json.dumps(saida, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    total = sum(m[5] for m in municipios)
    print(f"{len(ufs)} UFs, {len(municipios)} municípios, {total:,} endereços, {len(celulas)} células, "
          f"{a.saida.stat().st_size / 1e6:.2f} MB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
