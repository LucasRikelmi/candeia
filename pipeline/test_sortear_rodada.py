"""Testes do sortear_rodada.py: o que já foi usado não volta, e o lado do holdout não entra."""
from __future__ import annotations

import unittest

from sortear_rodada import elegiveis, longe_dos_usados


def ponto(i: str, cod: str, lat: float, lon: float = -50.0, faixa: str = "ate20k") -> dict:
    return {"id": i, "cod": cod, "lat": lat, "lon": lon, "faixa": faixa}


class Rodada(unittest.TestCase):
    def test_afastamento(self):
        usados = [{"lat": "-10.0", "lon": "-50.0"}]
        pts = [ponto("mesmo", "1", -10.0), ponto("a80m", "1", -10.00072), ponto("a130m", "1", -10.00117),
               ponto("leste90m", "1", -10.0, -49.99918), ponto("longe", "1", -11.0)]
        self.assertEqual([p["id"] for p in longe_dos_usados(pts, usados)], ["a130m", "longe"])

    def test_afastamento_no_sul(self):
        # a 33 graus o grau de longitude tem ~93 km: 95 m ainda precisa ser achado na grade
        usados = [{"lat": "-33.0", "lon": "-52.0"}]
        self.assertEqual(longe_dos_usados([ponto("x", "1", -33.0, -52.0 + 95 / 93_362)], usados), [])

    def test_elegiveis(self):
        lado = {"1": "desenvolvimento", "2": "holdout", "3": "desenvolvimento", "4": "desenvolvimento"}
        usados = [{"id": "u", "lat": "-10.0", "lon": "-50.0"}, {"id": "g", "lat": "-20.0", "lon": "-50.0"}]
        pts = [ponto("novo", "1", -5), ponto("holdout", "2", -6), ponto("cidade_vista", "3", -7),
               ponto("g", "4", -20, faixa="mais500k"), ponto("grande", "4", -21, faixa="mais500k")]
        self.assertEqual([p["id"] for p in elegiveis(pts, lado, {"3", "4"}, usados)], ["novo", "grande"])


if __name__ == "__main__":
    unittest.main()
