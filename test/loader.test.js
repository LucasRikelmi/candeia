// Loader do índice publicado: mesmo resultado do motor com o dicionário inteiro, baixando só o
// necessário. O "servidor" é um Map em memória no formato de pipeline/gerar_indice.py.
import { test } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import * as G from "../src/index.js";
import * as T from "./fixtures/geo-town.js";
import { cidadeSintetica } from "./helpers.js";

const { idx, geo } = cidadeSintetica();
const DIC = idx[T.COD];
const COD_FATIADO = "5299999";

function montarServidor({ fatias = 3 } = {}) {
  const arquivos = new Map();
  const por = (caminho, obj) => {
    const b = gzipSync(Buffer.from(JSON.stringify(obj)));
    arquivos.set(caminho, b);
    return { nome: caminho.split("/").pop(), bytes: b.length, sha256: createHash("sha256").update(b).digest("hex") };
  };
  const unico = por(`GO/${T.COD}.json.gz`, DIC);

  const chaves = Object.keys(DIC).sort();
  const porFatia = Math.ceil(chaves.length / fatias);
  const vias = {}, partes = [];
  chaves.forEach((k, i) => { const f = Math.floor(i / porFatia); vias[k] = [f, DIC[k].length]; (partes[f] ??= {})[k] = DIC[k]; });
  const cepBairro = G.construirIndiceCepBairro({ x: DIC }).x;
  const ceps = {};
  for (const k of chaves) for (const e of DIC[k]) if (e.c) {
    const c = (ceps[e.c] ??= [cepBairro[e.c] || "", 0, []]);
    c[1]++; if (!c[2].includes(vias[k][0])) c[2].push(vias[k][0]);
  }
  const cent = G.centroide(chaves.flatMap((k) => DIC[k]));
  const entradas = chaves.reduce((s, k) => s + DIC[k].length, 0);
  const arqF = [por(`GO/${COD_FATIADO}/index.json.gz`, { v: 1, cod: COD_FATIADO, entradas, fatias: partes.length,
    centroide: [cent.lat, cent.lon], vias, ceps })];
  partes.forEach((p, f) => arqF.push(por(`GO/${COD_FATIADO}/f${String(f).padStart(3, "0")}.json.gz`, p)));
  arquivos.set("manifesto.json", Buffer.from(JSON.stringify({ versao_formato: 1, municipios: {
    [T.COD]: { uf: "GO", tipo: "unico", entradas, arquivos: [unico] },
    [COD_FATIADO]: { uf: "GO", tipo: "fatiado", entradas, fatias: partes.length, arquivos: arqF },
  } })));
  const pedidos = [];
  const fetch = async (url) => {
    const caminho = url.replace("https://dados.teste/", "");
    pedidos.push(caminho);
    const b = arquivos.get(caminho);
    return b ? new Response(b) : new Response("nao achei", { status: 404 });
  };
  return { arquivos, pedidos, fetch };
}

const CONSULTAS = [
  ["Rua Oito, Qd. 21 Lt. 4", "Setor Central", ""], ["AV BRASIL, 340", "", ""], ["Rua Sessenta e Oito, 220", "", ""],
  ["QD 41 LT 3, RUA 12", "", ""], ["Rua 10 esq. com Av. Goiás", "", ""], ["Rod. GO-070 km 4", "", ""],
  ["Rua 80, 15", "Jardim Primavera", "74920123"], ["Rua das Flores, 120", "", ""], ["Rua Brasil, 330", "", ""],
  ["Avenida Brasil", "", ""], ["Rua Inexistente Total", "", ""], ["Av. Brazil 340", "", ""],
];

for (const cod of [T.COD, COD_FATIADO]) {
  test(`loader (${cod === T.COD ? "único" : "fatiado"}) dá o mesmo resultado do motor`, async () => {
    const { fetch } = montarServidor();
    const g = G.criarGeocodificador({ base: "https://dados.teste/", fetch });
    for (const [end, bairro, cep] of CONSULTAS) {
      const a = geo(end, bairro, cep);
      const b = await g.geocodificar(end, { municipio: cod, bairro, cep });
      assert.equal(b.status, a.status, end);
      assert.equal(b.viaKey, a.viaKey, end);
      assert.equal(b.metodo, a.metodo, end);
      assert.equal(b.raio, a.raio, end);
      assert.ok(Math.abs(b.coord.lat - a.coord.lat) < 1e-9 && Math.abs(b.coord.lon - a.coord.lon) < 1e-9, end);
    }
  });
}

test("fatiado baixa o índice e só a fatia da via pedida", async () => {
  const { fetch, pedidos } = montarServidor({ fatias: 4 });
  const g = G.criarGeocodificador({ base: "https://dados.teste/", fetch });
  await g.geocodificar("AV BRASIL, 340", { municipio: COD_FATIADO });
  const fatias = pedidos.filter((p) => /\/f\d{3}\.json\.gz$/.test(p));
  assert.deepEqual(pedidos.filter((p) => !fatias.includes(p)), ["manifesto.json", `GO/${COD_FATIADO}/index.json.gz`]);
  assert.equal(fatias.length, 1);
  const antes = pedidos.length;
  await g.geocodificar("AV BRASIL, 320", { municipio: COD_FATIADO });
  assert.equal(pedidos.length, antes, "segunda consulta na mesma via não baixa nada");
});

test("hash que não confere com o manifesto é erro", async () => {
  const s = montarServidor();
  const b = s.arquivos.get(`GO/${T.COD}.json.gz`);
  s.arquivos.set(`GO/${T.COD}.json.gz`, gzipSync(Buffer.from(JSON.stringify({ adulterado: [] }))));
  assert.notDeepEqual(s.arquivos.get(`GO/${T.COD}.json.gz`), b);
  const g = G.criarGeocodificador({ base: "https://dados.teste/", fetch: s.fetch });
  await assert.rejects(g.geocodificar("AV BRASIL, 340", { municipio: T.COD }), /hash/);
});

test("arquivo já descomprimido pelo servidor (Content-Encoding) também é lido", async () => {
  const s = montarServidor();
  s.arquivos.set(`GO/${T.COD}.json.gz`, Buffer.from(JSON.stringify(DIC)));
  const g = G.criarGeocodificador({ base: "https://dados.teste/", fetch: s.fetch });
  assert.equal((await g.geocodificar("AV BRASIL, 340", { municipio: T.COD })).status, "verde");
});

test("município fora do manifesto e sem município são erros claros", async () => {
  const g = G.criarGeocodificador({ base: "https://dados.teste/", fetch: montarServidor().fetch });
  await assert.rejects(g.geocodificar("Rua 1", { municipio: "1234567" }), /manifesto/);
  await assert.rejects(g.geocodificar("Rua 1", {}), /municipio/);
});

// Município fatiado com a mesma via gravada em mais de uma grafia, em fatias diferentes.
function servidorDeGrafias() {
  const pts = (tp, x0, qtd) => Array.from({ length: qtd }, (_, i) => ({ tp, n: String(10 + i * 10), q: null, l: null,
    b: "centro", c: "70000000", la: -10, lo: -50 + (x0 + i * 20) / 109600, g: 1, k: 1 }));
  const dic = { "c 2": pts("rua", 0, 3), "c-2": pts("rua", 9000, 9), "ruy barbosa": pts("rua", 20000, 3),
    "ruy barboza": pts("rua", 30000, 3), "xv de novembro": pts("rua", 40000, 3), "quinze d novembro": pts("rua", 50000, 3),
    "thiago reis": pts("rua", 60000, 3), "tiago reys": pts("rua", 70000, 9), "vila c 7": pts("rua", 80000, 3) };
  const arq = new Map(), vias = {};
  Object.keys(dic).forEach((k, f) => {
    vias[k] = [f, dic[k].length];
    arq.set(`GO/1/f${String(f).padStart(3, "0")}.json.gz`, { [k]: dic[k] });
  });
  arq.set("GO/1/index.json.gz", { v: 1, cod: "1", entradas: 39, fatias: 9, centroide: [-10, -50], vias, ceps: {} });
  arq.set("manifesto.json", { municipios: { 1: { uf: "GO", tipo: "fatiado", arquivos: [] } } });
  const fetch = async (url) => new Response(JSON.stringify(arq.get(url.replace("https://dados.teste/", ""))));
  return { dic: { 1: dic }, fetch };
}
test("fatiado: grafia equivalente escolhe a mesma via que o dicionário inteiro", async () => {
  const { dic, fetch } = servidorDeGrafias();
  const geoL = G.criarGeocodificador({ base: "https://dados.teste/", fetch });
  const opts = { blocking: G.construirBlockingIndex(dic), cache: new Map() };
  for (const [end, via] of [["Rua C2, 20", "c-2"], ["Rua Rui Barbosa, 20", "ruy barbosa"], ["Rua 15 de Novembro, 20", "xv de novembro"],
    ["Rua Tiago Reis, 20", "tiago reys"], ["Vila C7, 20", "vila c 7"]]) {
    const inteiro = G.geocodificar({ codMunicipio: "1", enderecoCru: end }, dic, opts);
    const fatiado = await geoL.geocodificar(end, { municipio: "1" });
    assert.equal(inteiro.viaKey, via, end);
    assert.equal(fatiado.viaKey, via, end);
    assert.deepEqual(fatiado.coord, inteiro.coord, end);
  }
});

test("fatiado: quadra no nome da via e rodovia sem a palavra 'Rodovia' baixam a fatia certa", async () => {
  const p = (tp, la) => [{ tp, n: "12", q: null, l: null, b: "", c: "", la, lo: -48, g: 1, k: 1 }];
  const ruas = { "26": p("rua", -10), "26 qd 133": p("rua", -10.1), "lo 23 c 27 quadra t33": p("rua", -10.2),
    "60": p("rua", -10.3), "br 060": p("rodovia", -10.4) };
  const vias = {}, arquivos = {};
  Object.keys(ruas).forEach((k, i) => { vias[k] = [i, 1]; arquivos[`GO/5200000/f00${i}.json.gz`] = { [k]: ruas[k] }; });
  arquivos["GO/5200000/index.json.gz"] = { v: 1, cod: "5200000", entradas: 5, fatias: 5, centroide: [-10, -48], vias, ceps: {} };
  arquivos["manifesto.json"] = { municipios: { 5200000: { uf: "GO", tipo: "fatiado", arquivos: [] } } };
  const base = "https://dados.teste/";
  const geoL = G.criarGeocodificador({ base, fetch: async (u) => new Response(JSON.stringify(arquivos[u.slice(base.length)])) });
  const dic = { 5200000: ruas }, opts = { blocking: G.construirBlockingIndex(dic), cache: new Map() };
  for (const [end, via] of [["Rua 26QD 133, 12", "26 qd 133"], ["Ra LO 23 C 27 Quadra T33, 12", "lo 23 c 27 quadra t33"],
    ["BR 060", "br 060"], ["BR 060 12", "br 060"], ["Rua 60, 12", "60"]]) {
    const inteiro = G.geocodificar({ codMunicipio: "5200000", enderecoCru: end }, dic, opts);
    const fatiado = await geoL.geocodificar(end, { municipio: "5200000" });
    assert.deepEqual([inteiro.viaKey, fatiado.viaKey], [via, via], end);
    assert.deepEqual(fatiado.coord, inteiro.coord, end);
  }
});
