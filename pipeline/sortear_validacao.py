"""Sorteia a amostra de validação com referência independente do CNEFE (critérios em docs/VALIDACAO.md).

Bases (baixadas à parte, na pasta --fontes):
  anp/p*.json                  API de revendedores da ANP, páginas de /v1/combustivel
  tse.csv                      eleitorado_local_votacao_2024.csv
  bh.csv                       endereço do cadastro técnico municipal de Belo Horizonte
  contagem/*.geojson           pontos de endereço de Contagem (AddressForAll, preservCutGeo-BR2021)
  populacao.json               população do Censo 2022 por município (API do IBGE, agregado 4714)
  malhas/*.json                malha municipal por UF (API de malhas do IBGE)
  manifesto.json               manifesto do índice publicado

Grava em --saida: desenvolvimento.csv, holdout.csv.enc e resumo.json. O holdout é sorteado com um
segredo que não está no repositório e só sai cifrado: nem o script nem a semente pública o reproduzem.

  pip install shapely pyproj
  python sortear_validacao.py --fontes fontes --segredo segredo.txt --saida validacao

Para abrir o holdout (uma única vez, com as regras congeladas):
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass file:segredo.txt -in holdout.csv.enc -out holdout.csv
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import re
import subprocess
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

SEMENTE = "candeia-validacao-2026-12-30"
POR_BASE = {"anp": 1500, "tse": 1500, "prefeitura": 1000}
PASSOS = (5, 15)  # endereços por município: primeiro até 5, e até 15 só se a cota não fechar
BH, CONTAGEM = "3106200", "3118601"
ACURACIA_MAX = 20  # metros, declarada pela ANP
ORIGENS_ANP = {"Agente de fiscalização da ANP", "Agente de Fiscalização de órgão conveniado",
               "Servidor da ANP - PMQC"}
CAMPOS = ["id", "base", "cod", "uf", "faixa", "endereco", "complemento", "bairro", "cep", "lat", "lon", "peso"]


def ordem(semente: str, chave: str) -> str:
    return hashlib.sha256(f"{semente}|{chave}".encode()).hexdigest()


def faixa(pop: int) -> str:
    return "ate20k" if pop <= 20_000 else "20a100k" if pop <= 100_000 else "100a500k" if pop <= 500_000 else "mais500k"


def dividir(populacao: dict[str, tuple[str, int]], usados: set[str]) -> dict[str, str]:
    """Lado de cada município. Usado em ajuste ou validação anterior → desenvolvimento; os demais se
    alternam dentro de cada estrato UF × porte, na ordem do hash, começando pelo holdout."""
    estratos: dict[tuple[str, str], list[str]] = defaultdict(list)
    lado = {}
    for c, (uf, pop) in populacao.items():
        if c in usados:
            lado[c] = "desenvolvimento"
        elif c != CONTAGEM:
            estratos[uf, faixa(pop)].append(c)
    for cods in estratos.values():
        for i, c in enumerate(sorted(cods, key=lambda c: ordem(SEMENTE, c))):
            lado[c] = "desenvolvimento" if i % 2 else "holdout"
    lado[BH], lado[CONTAGEM] = "desenvolvimento", "holdout"
    return lado


def sortear(pontos: list[dict], cota: int, semente: str) -> list[dict]:
    """Rodízio entre os estratos, um endereço por vez, até fechar a cota. No estrato, os municípios
    entram na ordem do hash. Estrato esgotado sai do rodízio e a cota dele vai para os outros."""
    por: dict[tuple[str, str], dict[str, list[dict]]] = defaultdict(lambda: defaultdict(list))
    for p in pontos:
        por[p["uf"], p["faixa"]][p["cod"]].append(p)
    filas = {}
    for e, muns in por.items():
        listas = [sorted(muns[c], key=lambda p: ordem(semente, p["id"])) for c in sorted(muns, key=lambda c: ordem(semente, c))]
        fila, ini = [], 0
        for fim in PASSOS:
            for lista in listas:
                fila += lista[ini:fim]
            ini = fim
        filas[e] = fila
    saida, i = [], 0
    while len(saida) < cota:
        vivos = [e for e in sorted(filas, key=lambda e: ordem(semente, "|".join(e))) if i < len(filas[e])]
        if not vivos:
            raise SystemExit(f"só há {len(saida)} endereços para a cota de {cota}")
        saida += [filas[e][i] for e in vivos][:cota - len(saida)]
        i += 1
    return saida


def pesar(linhas: list[dict], populacao: dict[str, tuple[str, int]]) -> None:
    """Peso = população do estrato ÷ endereços sorteados no estrato, com média 1."""
    pop = Counter()
    for uf, p in populacao.values():
        pop[uf, faixa(p)] += p
    n = Counter((x["uf"], x["faixa"]) for x in linhas)
    bruto = [pop[x["uf"], x["faixa"]] / n[x["uf"], x["faixa"]] for x in linhas]
    media = sum(bruto) / len(bruto)
    for x, b in zip(linhas, bruto):
        x["peso"] = round(b / media, 4)


def sem_coordenada_repetida(pontos: list[dict]) -> list[dict]:
    """Coordenada igual em endereços diferentes indica ponto calculado: sai todo mundo."""
    n = Counter((round(p["lat"], 6), round(p["lon"], 6)) for p in pontos)
    return [p for p in pontos if n[round(p["lat"], 6), round(p["lon"], 6)] == 1]


# ---------- leitura das fontes ----------

def _norm(s: str) -> str:
    s = "".join(c for c in unicodedata.normalize("NFD", s.upper()) if unicodedata.category(c) != "Mn")
    return re.sub(r"[^A-Z0-9]", "", s)


def _num(s) -> float | None:
    try:
        return float(str(s).replace(",", "."))
    except ValueError:
        return None


def ler_populacao(f: Path) -> tuple[dict[str, tuple[str, int]], dict[tuple[str, str], str]]:
    pop, nomes = {}, {}
    for x in json.loads(f.read_text(encoding="utf-8"))[0]["resultados"][0]["series"]:
        cod = x["localidade"]["id"]
        nome, uf = x["localidade"]["nome"].rsplit(" - ", 1)
        pop[cod] = (uf, int(x["serie"]["2022"]))
        nomes[uf, _norm(nome)] = cod
    return pop, nomes


def municipios_usados(manifesto: dict) -> set[str]:
    """Municípios das duas amostras anteriores, refeitos pelas regras com que foram sorteados."""
    from amostrar_benchmark import escolher_municipios
    usados = set(escolher_municipios(manifesto, "candeia-2026-11-13", 2, 2))
    por_uf = defaultdict(list)
    for c, m in manifesto["municipios"].items():
        if m["entradas"] > 0 and c not in usados:
            por_uf[m["uf"]].append(c)
    for cods in por_uf.values():
        usados |= set(sorted(cods, key=lambda c: ordem("candeia-amostra2-2026-11-18", c))[:4])
    return usados


def ler_anp(pasta: Path, nomes: dict) -> list[dict]:
    out = {}
    for f in sorted(pasta.glob("p*.json")):
        for x in json.loads(f.read_text(encoding="utf-8")).get("data") or []:
            la, lo, ac = _num(x["latitude"]), _num(x["longitude"]), _num(x["estimativaAcuracia"])
            cod = nomes.get((x["uf"], _norm(x["municipio"])))
            if (cod and la is not None and lo is not None and x["origemInformacao"] in ORIGENS_ANP
                    and ac is not None and ac <= ACURACIA_MAX and x["endereco"].strip()):
                out[x["codigoSIMP"]] = dict(id="anp-" + x["codigoSIMP"], base="anp", cod=cod, uf=x["uf"], lat=la, lon=lo,
                                            endereco=x["endereco"], complemento=x["complemento"], bairro=x["bairro"], cep=x["cep"])
    return list(out.values())


def ler_tse(f: Path, nomes: dict) -> list[dict]:
    out = {}
    with open(f, encoding="latin1", newline="") as g:
        for r in csv.DictReader(g, delimiter=";"):
            la, lo = _num(r["NR_LATITUDE"]), _num(r["NR_LONGITUDE"])
            cod = nomes.get((r["SG_UF"], _norm(r["NM_MUNICIPIO"])))
            casas = min(len(r[k].partition(".")[2]) for k in ("NR_LATITUDE", "NR_LONGITUDE"))
            if r["NR_TURNO"] != "1" or not cod or la is None or lo is None or casas < 4 or not r["DS_ENDERECO"].strip():
                continue
            k = "-".join((r["SG_UF"], r["CD_MUNICIPIO"], r["NR_ZONA"], r["NR_LOCAL_VOTACAO"]))
            out[k] = dict(id="tse-" + k, base="tse", cod=cod, uf=r["SG_UF"], lat=la, lon=lo, endereco=r["DS_ENDERECO"],
                          complemento="", bairro=r["NM_BAIRRO"], cep=r["NR_CEP"])
    # duas zonas no mesmo prédio são um local só
    return list({(p["cod"], p["endereco"], p["lat"], p["lon"]): p for p in out.values()}.values())


def ler_bh(f: Path) -> list[dict]:
    from pyproj import Transformer
    tr = Transformer.from_crs(31983, 4326, always_xy=True)
    out = []
    with open(f, encoding="utf-8", newline="") as g:
        for r in csv.DictReader(g, delimiter=";"):
            m = re.match(r"POINT \(([\d.]+) ([\d.]+)\)", r["GEOMETRIA"] or "")
            if not m or r["EXISTENCIA_NUM_LOCAL"] != "Sim" or not (_num(r["NUMERO_IMOVEL"]) or 0) > 0:
                continue
            lo, la = tr.transform(float(m[1]), float(m[2]))
            out.append(dict(id="bh-" + r["IDEND"], base="prefeitura", cod=BH, uf="MG", lat=la, lon=lo, complemento="",
                            endereco=f"{r['DESC_TIPO_LOGRADOURO']} {r['NOME_LOGRADOURO']}, {r['NUMERO_IMOVEL']}{r['LETRA_IMOVEL']}",
                            bairro=r["NOME_BAIRRO_POPULAR"], cep=r["CEP"].partition(".")[0]))
    return out


def ler_contagem(pasta: Path) -> list[dict]:
    out = {}
    for f in sorted(pasta.glob("*.geojson")):
        for x in json.loads(f.read_text(encoding="utf-8"))["features"]:
            via, num = x["properties"].get("addr:street"), x["properties"].get("addr:housenumber")
            if x["geometry"]["type"] != "Point" or not via or not num:
                continue
            lo, la = x["geometry"]["coordinates"]
            k = f"{via}|{num}|{la}|{lo}"
            out[k] = dict(id="ctg-" + hashlib.sha256(k.encode()).hexdigest()[:16], base="prefeitura", cod=CONTAGEM, uf="MG",
                          lat=la, lon=lo, endereco=f"{via}, {num}", complemento="", bairro="", cep="")
    return list(out.values())


def dentro_do_municipio(pontos: list[dict], pasta: Path) -> list[dict]:
    from shapely import prepare
    from shapely.geometry import Point, shape
    geo = {}
    for f in pasta.glob("*.json"):
        for ft in json.loads(f.read_text(encoding="utf-8"))["features"]:
            g = shape(ft["geometry"]).buffer(0.002)  # ~200 m: a malha é simplificada
            prepare(g)
            geo[ft["properties"]["codarea"]] = g
    return [p for p in pontos if p["cod"] in geo and geo[p["cod"]].contains(Point(p["lon"], p["lat"]))]


def em_csv(linhas: list[dict]) -> bytes:
    s = io.StringIO()
    w = csv.DictWriter(s, CAMPOS, lineterminator="\n")
    w.writeheader()
    w.writerows(sorted(linhas, key=lambda x: (x["base"], x["cod"], x["id"])))
    return s.getvalue().encode()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--fontes", required=True, type=Path)
    ap.add_argument("--segredo", required=True, type=Path, help="arquivo com o segredo do holdout; fica fora do repositório")
    ap.add_argument("--saida", required=True, type=Path)
    a = ap.parse_args()
    segredo = a.segredo.read_text(encoding="ascii").strip()
    if len(segredo) < 32:
        raise SystemExit("segredo curto demais")
    if (a.saida / "holdout.csv.enc").exists():
        raise SystemExit("já existe um holdout em --saida; não sorteio por cima")

    populacao, nomes = ler_populacao(a.fontes / "populacao.json")
    usados = municipios_usados(json.loads((a.fontes / "manifesto.json").read_text(encoding="utf-8")))
    lado = dividir(populacao, usados)
    bases = {"anp": ler_anp(a.fontes / "anp", nomes), "tse": ler_tse(a.fontes / "tse.csv", nomes),
             "prefeitura": ler_bh(a.fontes / "bh.csv") + ler_contagem(a.fontes / "contagem")}
    resumo = {"semente": SEMENTE, "sha256_segredo": hashlib.sha256(segredo.encode()).hexdigest(),
              "municipios_usados": len(usados), "elegiveis": {}, "sorteados": {}}
    partes = {"desenvolvimento": [], "holdout": []}
    for b, pontos in bases.items():
        lidos = len(pontos)
        pontos = dentro_do_municipio(pontos, a.fontes / "malhas") if b != "prefeitura" else pontos
        pontos = sem_coordenada_repetida(pontos)
        for p in pontos:
            p["faixa"] = faixa(populacao[p["cod"]][1])
            p["lat"], p["lon"] = round(p["lat"], 7), round(p["lon"], 7)
        resumo["elegiveis"][b] = {"lidos": lidos, "apos_filtros": len(pontos)}
        for nome, linhas in partes.items():
            semente = SEMENTE if nome == "desenvolvimento" else segredo
            meus = [p for p in pontos if lado.get(p["cod"]) == nome]
            if b == "prefeitura":
                s = sorted(meus, key=lambda p: ordem(semente, p["id"]))[:POR_BASE[b]]
            else:
                s = sortear(meus, POR_BASE[b], semente)
            pesar(s, populacao)
            linhas += s
            resumo["sorteados"][f"{nome}/{b}"] = {
                "enderecos": len(s), "municipios": len({p["cod"] for p in s}), "ufs": len({p["uf"] for p in s}),
                "por_faixa": dict(Counter(p["faixa"] for p in s)),
                "max_por_municipio": max(Counter(p["cod"] for p in s).values())}
    assert not {p["cod"] for p in partes["desenvolvimento"]} & {p["cod"] for p in partes["holdout"]}
    assert not {p["cod"] for p in partes["holdout"]} & usados

    a.saida.mkdir(parents=True, exist_ok=True)
    dev = em_csv(partes["desenvolvimento"])
    (a.saida / "desenvolvimento.csv").write_bytes(dev)
    cifrado = a.saida / "holdout.csv.enc"
    claro = em_csv(partes["holdout"])
    subprocess.run(["openssl", "enc", "-aes-256-cbc", "-pbkdf2", "-iter", "600000", "-salt", "-pass", f"file:{a.segredo}",
                    "-out", str(cifrado)], input=claro, check=True)
    resumo["sha256"] = {"desenvolvimento.csv": hashlib.sha256(dev).hexdigest(), "holdout.csv": hashlib.sha256(claro).hexdigest(),
                        "holdout.csv.enc": hashlib.sha256(cifrado.read_bytes()).hexdigest()}
    fontes = {}
    for f in sorted(x for x in a.fontes.rglob("*") if x.is_file()):
        fontes[f.relative_to(a.fontes).as_posix()] = hashlib.sha256(f.read_bytes()).hexdigest()
    resumo["sha256_fontes"] = hashlib.sha256(json.dumps(fontes, sort_keys=True).encode()).hexdigest()
    (a.saida / "resumo.json").write_text(json.dumps(resumo, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps(resumo, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
