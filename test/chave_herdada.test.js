// Nome de via igual a propriedade herdada de Object ("constructor"): tem de ser tratado como nome comum.
// Endereços inventados e coordenadas fictícias.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as G from "../src/index.js";

const COD = "9999996";
const ponto = (n, extra = {}) => ({ tp: "rua", n: String(n), q: null, l: null, b: "centro", c: "70000000", la: -10, lo: -50, g: 1, k: 1, ...extra });
const opcoes = (idx) => {
  const cepIndex = G.construirIndiceCep(idx);
  return { blocking: G.construirBlockingIndex(idx), cepIndex, cepBairroIndex: G.construirIndiceCepBairro(idx, cepIndex), cache: new Map() };
};
const geo = (idx, enderecoCru, opts = opcoes(idx)) => G.geocodificar({ codMunicipio: COD, enderecoCru, bairro: "", cepConsulta: "" }, idx, opts);
const ENDERECOS = ["Rua Constructor, 20", "Constructor", "Rua Constructor 20", "Rua Vila Constructor, 20", "Rua X esq. Constructor", "Rua __proto__, 20"];

test("via que não existe com nome herdado de Object dá 'não encontrada', sem exceção", () => {
  const idx = { [COD]: { "getulio vargas": [ponto(20)] } };
  for (const e of ENDERECOS) for (const opts of [opcoes(idx), {}]) assert.equal(geo(idx, e, opts).status, "vermelho", e);
});

test("via chamada 'constructor' que existe no índice é encontrada", () => {
  const idx = { [COD]: { constructor: [ponto(20)], "vila constructor": [ponto(30, { b: "constructor" })] } };
  assert.equal(geo(idx, "Rua Constructor, 20").viaKey, "constructor");
  assert.equal(geo(idx, "Rua Vila Constructor, 30").status, "verde");
});

test("código de município herdado de Object é município não indexado", () => {
  assert.equal(G.geocodificar({ codMunicipio: "constructor", enderecoCru: "Rua A, 1" }, {}, {}).motivo, "Município não indexado");
});

test("similaridade não troca 'constructor' no fim do nome pela função herdada", () => {
  assert.equal(G.viaSimilarity("vila constructor", "vila constructor"), 1);
  assert.ok(G.viaSimilarity("vila constructor", "vila construtor") > 0.85);
});

test("bairro 'constructor' entra na contagem do CEP como qualquer outro", () => {
  const idx = { [COD]: { a: [ponto(1, { b: "constructor" }), ponto(2, { b: "constructor" }), ponto(3)] } };
  assert.equal(G.construirIndiceCepBairro(idx)[COD]["70000000"], "constructor");
});

test("loader: município único e fatiado aguentam o nome, e município herdado dá erro claro", async () => {
  const dic = { "getulio vargas": [ponto(20)] };
  const arq = {
    "manifesto.json": { municipios: { 1: { uf: "GO", tipo: "unico", arquivos: [] }, 2: { uf: "GO", tipo: "fatiado", arquivos: [] } } },
    "GO/1.json.gz": dic, "GO/2/f000.json.gz": dic,
    "GO/2/index.json.gz": { v: 1, cod: "2", entradas: 1, fatias: 1, centroide: [-10, -50], vias: { "getulio vargas": [0, 1] }, ceps: {} },
  };
  const fetch = async (url) => new Response(JSON.stringify(arq[url.replace("https://dados.teste/", "")]));
  const g = G.criarGeocodificador({ base: "https://dados.teste/", fetch });
  for (const municipio of ["1", "2"]) for (const e of ENDERECOS) assert.equal((await g.geocodificar(e, { municipio })).status, "vermelho", `${municipio} ${e}`);
  await assert.rejects(g.geocodificar("Rua A, 1", { municipio: "constructor" }), /manifesto/);
});

test("construirIndiceCnefe aceita via chamada 'constructor'", () => {
  const linha = { COD_MUNICIPIO: COD, NOM_TIPO_SEGLOGR: "RUA", NOM_SEGLOGR: "CONSTRUCTOR", NUM_ENDERECO: "20", LATITUDE: "-10", LONGITUDE: "-50", NV_GEO_COORD: "1" };
  assert.equal(G.construirIndiceCnefe([linha, linha])[COD].constructor.length, 2);
});
