"""Sorteia uma rodada nova de validação com os postos (ANP) e locais de votação (TSE) ainda não usados
(critérios em docs/VALIDACAO.md, "Rodadas seguintes").

Usa a mesma pasta --fontes de sortear_validacao.py, sem as prefeituras. Só entram municípios do lado
do desenvolvimento: a divisão é pública e refeita aqui, então o holdout não precisa ser aberto.

  python sortear_rodada.py --fontes fontes --rodada 2 --usadas desenvolvimento.csv --saida rodada2.csv
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
from collections import Counter
from pathlib import Path

from sortear_validacao import (SEMENTE, dentro_do_municipio, dividir, em_csv, faixa, ler_anp, ler_populacao,
                               ler_tse, municipios_usados, pesar, sem_coordenada_repetida, sortear)

COTA = 1500       # endereços por base
AFASTAMENTO = 100  # metros até qualquer ponto já usado, de qualquer base


def longe_dos_usados(pontos: list[dict], usados: list[dict], metros: float = AFASTAMENTO) -> list[dict]:
    """Tira o ponto a menos de `metros` de um ponto já usado: é o mesmo lugar ou o vizinho dele."""
    passo = 0.002  # grade de ~200 m; o lado em longitude encolhe até ~165 m no sul, ainda acima de 100 m
    grade: dict[tuple[int, int], list[tuple[float, float]]] = {}
    for u in usados:
        la, lo = float(u["lat"]), float(u["lon"])
        grade.setdefault((math.floor(la / passo), math.floor(lo / passo)), []).append((la, lo))

    def perto(p: dict) -> bool:
        i, j = math.floor(p["lat"] / passo), math.floor(p["lon"] / passo)
        return any(math.hypot((p["lat"] - la) * 111_320, (p["lon"] - lo) * 111_320 * math.cos(math.radians(la))) < metros
                   for a in (-1, 0, 1) for b in (-1, 0, 1) for la, lo in grade.get((i + a, j + b), ()))
    return [p for p in pontos if not perto(p)]


def elegiveis(pontos: list[dict], lado: dict[str, str], cidades_vistas: set[str], usados: list[dict]) -> list[dict]:
    """Lado do desenvolvimento, em cidade que nenhuma amostra usou. Acima de 500 mil habitantes quase
    todas já foram usadas: ali vale a cidade repetida, com endereço novo."""
    ids = {u["id"] for u in usados}
    novos = [p for p in pontos if lado.get(p["cod"]) == "desenvolvimento" and p["id"] not in ids
             and (p["faixa"] == "mais500k" or p["cod"] not in cidades_vistas)]
    return longe_dos_usados(novos, usados)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--fontes", required=True, type=Path)
    ap.add_argument("--rodada", required=True, type=int)
    ap.add_argument("--usadas", required=True, type=Path, nargs="+", help="CSVs das amostras já usadas")
    ap.add_argument("--saida", required=True, type=Path)
    a = ap.parse_args()
    if a.saida.exists():
        raise SystemExit(f"{a.saida} já existe; não sorteio por cima")
    populacao, nomes = ler_populacao(a.fontes / "populacao.json")
    antigos = municipios_usados(json.loads((a.fontes / "manifesto.json").read_text(encoding="utf-8")))
    lado = dividir(populacao, antigos)
    usados = []
    for f in a.usadas:
        with open(f, encoding="utf-8", newline="") as g:
            usados += list(csv.DictReader(g))
    if any(lado[u["cod"]] != "desenvolvimento" for u in usados):
        raise SystemExit("há amostra usada fora do lado do desenvolvimento: a divisão mudou")
    vistas = antigos | {u["cod"] for u in usados}
    semente = f"{SEMENTE}|rodada{a.rodada}"
    linhas, resumo = [], {"rodada": a.rodada, "bases": {}}
    for base, pontos in (("anp", ler_anp(a.fontes / "anp", nomes)), ("tse", ler_tse(a.fontes / "tse.csv", nomes))):
        pontos = sem_coordenada_repetida(dentro_do_municipio(pontos, a.fontes / "malhas"))
        for p in pontos:
            p["faixa"] = faixa(populacao[p["cod"]][1])
            p["lat"], p["lon"] = round(p["lat"], 7), round(p["lon"], 7)
        livres = elegiveis(pontos, lado, vistas, usados)
        s = sortear(livres, COTA, semente)
        pesar(s, populacao)
        linhas += s
        resumo["bases"][base] = {
            "nao_usados_no_desenvolvimento": sum(lado.get(p["cod"]) == "desenvolvimento" for p in pontos)
            - sum(u["base"] == base for u in usados),
            "elegiveis": len(livres), "sorteados": len(s), "municipios": len({p["cod"] for p in s}),
            "ufs": len({p["uf"] for p in s}), "por_faixa": dict(Counter(p["faixa"] for p in s)),
            "em_cidade_nova": sum(p["cod"] not in vistas for p in s)}
    corpo = em_csv(linhas)
    a.saida.write_bytes(corpo)
    resumo["sha256"] = hashlib.sha256(corpo).hexdigest()
    resumo["sha256_usadas"] = [hashlib.sha256(f.read_bytes()).hexdigest() for f in a.usadas]
    print(json.dumps(resumo, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
