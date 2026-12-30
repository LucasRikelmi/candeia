"""Testes do sortear_validacao.py: separação por município, cota, teto por cidade e pesos."""
from __future__ import annotations

import unittest
from collections import Counter

from sortear_validacao import BH, CONTAGEM, dividir, faixa, pesar, sem_coordenada_repetida, sortear

POP = {f"11{i:05d}": ("RO", 10_000 if i < 40 else 50_000) for i in range(60)} | {
    BH: ("MG", 2_300_000), CONTAGEM: ("MG", 620_000)}


def ponto(cod: str, i: int) -> dict:
    uf, pop = POP[cod]
    return dict(id=f"{cod}-{i}", cod=cod, uf=uf, faixa=faixa(pop), lat=-10 - i / 1e3, lon=-60 - int(cod[2:]) / 1e3)


class Sorteio(unittest.TestCase):
    def test_faixas(self):
        self.assertEqual([faixa(n) for n in (20_000, 20_001, 100_000, 500_000, 500_001)],
                         ["ate20k", "20a100k", "20a100k", "100a500k", "mais500k"])

    def test_usado_nunca_vai_para_o_holdout(self):
        usados = {"1100000", "1100045"}
        lado = dividir(POP, usados)
        self.assertEqual(set(lado), set(POP))
        self.assertTrue(all(lado[c] == "desenvolvimento" for c in usados))
        self.assertEqual((lado[BH], lado[CONTAGEM]), ("desenvolvimento", "holdout"))
        for f in ("ate20k", "20a100k"):  # os não usados se dividem ao meio no estrato
            n = Counter(lado[c] for c, (uf, p) in POP.items() if uf == "RO" and faixa(p) == f and c not in usados)
            self.assertIn(n["holdout"] - n["desenvolvimento"], (0, 1))

    def test_cota_teto_e_determinismo(self):
        pts = [ponto(c, i) for c in POP if c.startswith("11") for i in range(30)]
        a = sortear(pts, 100, "s")
        self.assertEqual(len(a), 100)
        self.assertEqual(len({p["id"] for p in a}), 100)
        self.assertEqual(max(Counter(p["cod"] for p in a).values()), 5)
        self.assertEqual(Counter(p["faixa"] for p in a), {"ate20k": 50, "20a100k": 50})
        self.assertEqual([p["id"] for p in a], [p["id"] for p in sortear(list(reversed(pts)), 100, "s")])
        self.assertNotEqual([p["id"] for p in a], [p["id"] for p in sortear(pts, 100, "outro")])

    def test_estrato_pequeno_cede_a_cota(self):
        pts = [ponto("1100000", i) for i in range(3)] + [ponto(f"11000{c}", i) for c in range(40, 60) for i in range(30)]
        self.assertEqual(Counter(p["faixa"] for p in sortear(pts, 100, "s")), {"ate20k": 3, "20a100k": 97})
        with self.assertRaises(SystemExit):
            sortear(pts[:3], 100, "s")

    def test_pesos(self):
        s = [ponto("1100000", 0), ponto("1100045", 0), ponto("1100045", 1)]
        pesar(s, POP)
        self.assertAlmostEqual(sum(p["peso"] for p in s) / 3, 1, places=3)
        self.assertAlmostEqual(s[0]["peso"] / s[1]["peso"], (40 * 10_000) / (20 * 50_000 / 2), places=2)

    def test_coordenada_repetida_sai_inteira(self):
        a, b, c = ponto("1100000", 0), ponto("1100000", 0), ponto("1100000", 1)
        self.assertEqual(sem_coordenada_repetida([a, b, c]), [c])


if __name__ == "__main__":
    unittest.main()
