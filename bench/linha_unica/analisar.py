"""python3 analisar.py <amostra.json> <manifesto.json> <saida1.json> [...]: resume a medição de medir.mjs."""
import json, re, sys, unicodedata
from collections import defaultdict
import random

L = {x["id"]: x for x in json.load(open(sys.argv[1]))}
R = [r for a in sys.argv[3:] for r in json.load(open(a))]
VAR = list(dict.fromkeys(r["v"] for r in R))
MOD = ["teto", "cru", "regras", "indice"]
FAT = {c for c, m in json.load(open(sys.argv[2]))["municipios"].items() if m["tipo"] == "fatiado"}


def n(s):
    s = unicodedata.normalize("NFD", (s or "").lower())
    return " ".join(re.sub(r"[^a-z0-9]+", " ", "".join(c for c in s if not unicodedata.combining(c)).replace("s/n", "sn")).split())


def ate(r, m, t): return r[m]["d"] is not None and r[m]["d"] <= t
def pct(l): return 100 * sum(l) / len(l) if l else float("nan")


def ic(rs, f):
    """IC 95% da média de f, sorteando municípios inteiros."""
    g = defaultdict(list)
    for r in rs: g[L[r["id"]]["cod"] if L[r["id"]]["base"] != "prefeitura" else r["id"]].append(f(r))
    k = list(g.values()); rnd = random.Random(7); o = []
    S = [(sum(v), len(v)) for v in k]
    for _ in range(400):
        a = [S[int(rnd.random() * len(S))] for _ in S]
        o.append(100 * sum(x for x, _ in a) / sum(y for _, y in a))
    o.sort(); return f"[{o[10]:+.1f}; {o[389]:+.1f}]"


def tabela(rs, nome):
    print(f"\n== {nome} (n={len(rs)})")
    print(f"{'':16s}" + "".join(f"{m:>16s}" for m in MOD) + "   teto-regras pp          teto-indice pp")
    for v in VAR + ["TODAS"]:
        l = [r for r in rs if v in (r["v"], "TODAS")]
        if not l: continue
        d = lambda m: (lambda r: ate(r, "teto", 100) - ate(r, m, 100))
        print(f"{v:16s}" + "".join(f"{pct([ate(r, m, 100) for r in l]):8.1f}/{pct([not ate(r, m, 1000) for r in l]):5.1f}  " for m in MOD)
              + "".join(f"  {pct([d(m)(r) for r in l]):+.1f} {ic(l, d(m))}" for m in ("regras", "indice")))


print("cada célula: % até 100 m / % acima de 1 km (ou sem resposta)")
tabela(R, "tudo")
for b in ("anp", "tse", "prefeitura"): tabela([r for r in R if L[r["id"]]["base"] == b], b)
tabela([r for r in R if L[r["id"]]["cod"] in FAT and L[r["id"]]["base"] != "prefeitura"], "ANP+TSE em município fatiado")
tabela([r for r in R if re.match(r"(?i)\s*(rua|avenida|av|r|travessa|alameda|praca|praça|rodovia|estrada)\b.*,.*\d", L[r["id"]]["endereco"])], "com tipo de via e número")

print("\n== campos certos (%)")
for m in ("regras", "indice"):
    for v in VAR:
        l = [r for r in R if r["v"] == v]
        num = lambda s: re.sub(r"^0+(?=\d)", "", (n(s).split() or [""])[0])
        cn = [r for r in l if re.match(r"\d", num(r["campos"]["num"]))]
        cb = [r for r in l if r["campos"]["bairro"]]
        print(f"{m:7s}{v:16s} cidade {pct([r[m].get('cod') == L[r['id']]['cod'] for r in l]):5.1f}  rua {pct([n(r[m].get('rua')) == n(r['campos']['rua']) for r in l]):5.1f}"
              f"  número {pct([num(r[m].get('num')) == num(r['campos']['num']) for r in cn]):5.1f}  bairro {pct([n(r[m].get('bairro')) == n(r['campos']['bairro']) for r in cb]):5.1f}")
