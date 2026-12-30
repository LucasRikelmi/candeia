// Equivalência de grafia do nome da via e complemento grudado, um teste por regra.
// Endereços inventados e coordenadas fictícias.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as G from "../src/index.js";
import { chaveGrafia, separarComplemento } from "../src/grafia.js";
import { SCORE_GRAFIA } from "../src/geocodificar.js";

const COD = "9999996";
const linha = (tp, x0, qtd = 4) => Array.from({ length: qtd }, (_, i) => ({ tp, n: String(10 + i * 10), q: null,
  l: null, b: "centro", c: "70000000", la: -10, lo: -50 + (x0 + i * 20) / 109600, g: 1, k: 1 }));
const nomes = ["ruy barbosa", "raphael sampaio", "thereza cristina", "15 de novembro", "vii de setembro",
  "primeiro de maio", "dom pedro ii", "pio x", "projetada 5", "maj joao alves", "padre anchieta",
  "santa luzia", "25 de marco", "oswaldo cruz", "conde matarazzo", "getulio vargas", "sala 9", "bloco 5", "i"];
const idx = { [COD]: Object.fromEntries(nomes.map((v, i) => [v, linha("rua", i * 3000)])) };
const opts = { blocking: G.construirBlockingIndex(idx), cepIndex: G.construirIndiceCep(idx), cache: new Map() };
const geo = (enderecoCru) => G.geocodificar({ codMunicipio: COD, enderecoCru, bairro: "", cepConsulta: "" }, idx, opts);
const casa = (pares, score) => {
  for (const [end, via] of pares) {
    const r = geo(end);
    assert.equal(r.viaKey, via, end);
    assert.equal(r.status, "verde", `${end}: ${r.motivo}`);
    if (score) assert.equal(r.viaScore, score, end);
  }
};

test("grafia antiga: y/i", () => casa([["Rua Rui Barbosa, 20", "ruy barbosa"]], SCORE_GRAFIA));
test("grafia antiga: ph/f", () => casa([["Rua Rafael Sampaio, 20", "raphael sampaio"]], SCORE_GRAFIA));
test("grafia antiga: th/t", () => casa([["Rua Tereza Cristina, 20", "thereza cristina"]], SCORE_GRAFIA));
test("grafia antiga: w/v", () => casa([["Rua Osvaldo Cruz, 20", "oswaldo cruz"]], SCORE_GRAFIA));
test("grafia antiga não mexe em rua de uma letra", () => {
  assert.equal(chaveGrafia("y"), "y");
  assert.notEqual(geo("Rua Y, 20").viaKey, "i");
});

test("romano, algarismo e extenso são o mesmo nome, nos dois sentidos", () => casa([
  ["Rua XV de Novembro, 20", "15 de novembro"], ["Rua Quinze de Novembro, 20", "15 de novembro"],
  ["Rua 7 de Setembro, 20", "vii de setembro"], ["Rua Sete de Setembro, 20", "vii de setembro"],
]));
test("dia por extenso sem o 'e'", () => casa([["Rua Vinte Cinco de Março, 20", "25 de marco"]]));
test("ordinal: 1º, 1 e primeiro", () => casa([
  ["Rua 1º de Maio, 20", "primeiro de maio"], ["Rua 1o de Maio, 20", "primeiro de maio"],
  ["Rua I de Maio, 20", "primeiro de maio"], ["Rua Dom Pedro Segundo, 20", "dom pedro ii"],
]));
test("romano de uma letra só vale depois de nome de regente ou em data", () => {
  casa([["Rua Pio 10, 20", "pio x"]]);
  assert.equal(chaveGrafia("projetada v"), "projetada v");
  assert.notEqual(geo("Rua Projetada V, 20").status, "verde"); // "projetada 5" é outra rua
});

test("título abreviado na consulta ou no índice", () => casa([
  ["Rua Major João Alves, 20", "maj joao alves"], ["Rua Pe. Anchieta, 20", "padre anchieta"],
  ["Rua Sta. Luzia, 20", "santa luzia"], ["Rua Cde. Matarazzo, 20", "conde matarazzo"],
]));
test("título: sigla seguida de número continua sendo rodovia, e 'sen denominacao' fica como está", () => {
  assert.equal(chaveGrafia("pe 15"), "pe 15");
  assert.equal(chaveGrafia("sen denominacao"), "sen denominacao");
});

for (const compl of ["SALA 416", "SALA416", "APTO 302", "AP-302", "BLOCO B", "BL 2 APTO 11", "QD 10 LT 5", "QD10LT5", "QDA 10", "LT 5", "QD A"]) {
  test(`complemento grudado no nome da via: ${compl}`, () => casa([[`Rua Getúlio Vargas ${compl}, 20`, "getulio vargas"]], 1));
}
test("complemento sem vírgula: o número da sala não vira número da porta", () => {
  assert.notEqual(geo("Rua Getúlio Vargas SALA 20").numero, "20");
  assert.equal(geo("Rua Getúlio Vargas 30 SALA 20").numero, "30");
});
test("quadra e lote colados continuam sendo lidos", () => {
  assert.equal(separarComplemento("getulio vargas qd10lt5"), "getulio vargas qd 10 lt 5");
  const e = G.extrairEntidades("Rua Getúlio Vargas QD10LT5, S/N");
  assert.deepEqual([e.quadra, e.lote], ["10", "5"]);
});
test("rótulo que é o próprio nome da rua não é cortado", () => casa([["Rua Sala 9, 20", "sala 9"], ["Rua Bloco 5, 20", "bloco 5"]]));

test("grafia igual à do índice ganha da equivalente", () => {
  const dic = { [COD]: { "rui barbosa": linha("rua", 0, 2), "ruy barbosa": linha("rua", 3000, 9) } };
  const g = (e) => G.geocodificar({ codMunicipio: COD, enderecoCru: e }, dic, {});
  assert.equal(g("Rua Rui Barbosa, 20").viaKey, "rui barbosa");
  assert.equal(g("Rua Ruy Barbosa, 20").viaKey, "ruy barbosa");
});
