// Opções de endereço e leitura de frase comum, em cidade sintética.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as G from "../src/index.js";
import { lugaresDaVia, viasPossiveis } from "../src/opcoes.js";
import { interpretar, buscarEndereco, carregarModelo, leituras } from "../src/interprete.js";

const COD = "9999999";
const p = (la, lo, b, n, tp = "rua") => ({ tp, n, q: null, l: null, b, c: "", la, lo, g: 1 });
const reta = (la, lo, b, tp) => Array.from({ length: 10 }, (_, i) => p(la + i * 0.0005, lo, b, String(100 + i * 20), tp));
const RUAS = {
  "8": [...reta(-16.70, -49.10, "centro"), ...reta(-16.80, -49.20, "vila nova")],
  "getulio vargas": reta(-16.71, -49.11, "centro", "avenida"),
  "darci vargas": reta(-16.75, -49.15, "vila nova"),
  "go 070": [p(-16.6, -49.0, "zona rural", null, "rodovia"), p(-16.9, -49.3, "zona rural", null, "rodovia")],
};
const idx = { [COD]: RUAS }, blocking = G.construirBlockingIndex(idx), cepIndex = G.construirIndiceCep(idx);
const opts = { blocking, cepIndex, cepBairroIndex: G.construirIndiceCepBairro(idx, cepIndex), cache: new Map() };
const geo = {
  geocodificar: async (e, { municipio, bairro = "", cep = "" }) => G.geocodificar({ codMunicipio: municipio, enderecoCru: e, bairro, cepConsulta: cep }, idx, opts),
  viasPossiveis: async (rua, { max }) => { const r = viasPossiveis(rua, RUAS, blocking[COD], max); return { tipo: r.tipo, vias: r.vias.map((v) => ({ ...v, pontos: RUAS[v.via] })) }; },
};
const em = { municipios: [COD] };

test("rua de mesmo nome em dois bairros vira pergunta com as duas opções", async () => {
  const r = await G.listarOpcoes(geo, { rua: "Rua 8" }, em);
  assert.equal(r.perguntar, true);
  assert.equal(r.falta, "bairro");
  assert.deepEqual(r.bairros.sort(), ["centro", "vila nova"]);
});
test("o bairro escrito resolve a dúvida", async () => {
  const r = await G.listarOpcoes(geo, { rua: "Rua 8", bairro: "Vila Nova" }, em);
  assert.equal(r.perguntar, false);
  assert.deepEqual(r.opcoes[0].bairros, ["vila nova"]);
  assert.ok(Math.abs(r.opcoes[0].coord.lat + 16.8) < 0.01);
});
test("nome incompleto lista as ruas que o contêm", async () => {
  const r = await G.listarOpcoes(geo, { rua: "vargas" }, em);
  assert.equal(r.falta, "rua");
  assert.deepEqual(r.opcoes.map((o) => o.rua).sort(), ["avenida getulio vargas", "rua darci vargas"]);
});
test("rodovia com pontos esparsos é um lugar só", async () => {
  const r = await G.listarOpcoes(geo, { rua: "GO-070" }, em);
  assert.equal(r.total, 1);
});
test("sem cidade, sem rua ou com rua que não existe não inventa opção", async () => {
  assert.equal((await G.listarOpcoes(geo, { rua: "Rua 8" })).falta, "cidade");
  assert.equal((await G.listarOpcoes(geo, { rua: "" }, em)).falta, "rua");
  const r = await G.listarOpcoes(geo, { rua: "Rua Xyzwq" }, em);
  assert.deepEqual([r.perguntar, r.falta, r.opcoes.length], [true, "rua", 0]);
});
test("trecho com vazio pequeno no mesmo bairro continua um lugar", () => {
  const a = reta(-16.7, -49.1, "centro"), b = reta(-16.71, -49.1, "centro");
  assert.equal(lugaresDaVia([...a, ...b]).length, 1);
  assert.equal(lugaresDaVia([...a, ...b.map((x) => ({ ...x, b: "outro" }))]).length, 2);
});

const modelo = carregarModelo(JSON.parse(fs.readFileSync(new URL("../modelo/linguagem.json", import.meta.url))));
const municipios = G.prepararMunicipios([{ cod: COD, nome: "Vila Sintética", uf: "GO", tamanho: 10 }]);
test("frase comum vira campos", () => {
  const c = interpretar("oi, moro na rua 8 número 120, no centro, perto da igreja, lá em Vila Sintética", modelo, { municipios });
  assert.deepEqual([c.rua, c.numero, c.bairro, c.municipios], ["rua 8", "120", "centro", [COD]]);
});
test("frase comum chega às opções do índice", async () => {
  const a = await buscarEndereco(geo, "como chego na rua 8 em vila sintética go?", { modelo, municipios });
  assert.equal(a.perguntar, true);
  assert.equal(a.empatadas, 2);
  const b = await buscarEndereco(geo, "entregar na avenida getúlio vargas 140, por favor", { modelo, municipios, municipio: COD });
  assert.equal(b.opcoes[0].rua, "avenida getulio vargas");
  assert.equal(b.opcoes[0].numeroConfere, true);
});
test("texto vazio ou sem endereço não quebra e não traz ponto", async () => {
  for (const t of ["", "   ", "???", "bom dia, tudo bem?", null]) {
    const r = await buscarEndereco(geo, t, { modelo, municipios });
    assert.equal(r.opcoes.length, 0, String(t));
    assert.equal(r.perguntar, true);
  }
});
test("as k leituras vêm em ordem e sem repetição", () => {
  const w = { pesos: new Int8Array(8 * 7).map((_, i) => (i * 7) % 11), trans: new Array(56).fill(0) };
  const l = leituras([[0], [7], [14]], w, 5);
  assert.equal(new Set(l.map((x) => x.r.join())).size, 5);
  assert.ok(l.every((x, i) => !i || x.nota <= l[i - 1].nota));
});
