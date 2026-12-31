// Opções de endereço e leitura de frase comum, em cidade sintética.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as G from "../src/index.js";
import { lugaresDaVia, viasPossiveis } from "../src/opcoes.js";
import { acharEsquina, encontros } from "../src/esquina.js";
import { interpretar, buscarEndereco, carregarModelo, leituras } from "../src/interprete.js";

const COD = "9999999";
const p = (la, lo, b, n, tp = "rua") => ({ tp, n, q: null, l: null, b, c: "", la, lo, g: 1 });
const reta = (la, lo, b, tp) => Array.from({ length: 10 }, (_, i) => p(la + i * 0.0005, lo, b, String(100 + i * 20), tp));
const RUAS = {
  "8": [...reta(-16.70, -49.10, "centro"), ...reta(-16.80, -49.20, "vila nova")],
  "getulio vargas": reta(-16.71, -49.11, "centro", "avenida"),
  "darci vargas": reta(-16.75, -49.15, "vila nova"),
  // Cruza a Rua 8 do Centro (-16.70 a -16.6955) e não a da Vila Nova.
  "da bahia": Array.from({ length: 10 }, (_, i) => p(-16.698, -49.102 + i * 0.0004, "centro", String(10 + i * 10))),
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

test("sobra no nome da rua: a lista usa a via que o motor acha", async () => {
  const r = await G.listarOpcoes(geo, { rua: "avenida getulio vargas residencial das flores", numero: "140" }, em);
  assert.equal(r.opcoes[0].rua, "avenida getulio vargas");
  assert.equal(r.opcoes[0].numeroConfere, true);
  assert.ok(r.opcoes[0].viaScore <= G.GATE_EXATO);
});
test("acharEsquina separa o par de ruas e não confunde nome de rua", () => {
  const par = (t) => { const e = acharEsquina(t); return e && [e.antes.trim(), e.depois.trim(), e.fraca]; };
  assert.deepEqual(par("Rua 8, esquina com a Rua da Bahia, Centro"), ["Rua 8", "Rua da Bahia, Centro", false]);
  assert.deepEqual(par("RUA 8 ESQ. C/ AV BRASIL"), ["RUA 8", "AV BRASIL", false]);
  assert.deepEqual(par("na esquina da Rua 8 com a Bahia"), ["Rua 8", "Bahia", false]);
  assert.deepEqual(par("Rua 8 com Avenida Brasil"), ["Rua 8", "Avenida Brasil", false]);
  assert.deepEqual(par("rua 8 com portão azul"), ["rua 8", "portão azul", true]);
  for (const t of ["Linha Esquina da Sorte", "moro na rua 8, 120", "", null]) assert.equal(par(t), null, String(t));
});
test("encontros: mais próximo primeiro, e nada quando as ruas não se cruzam", () => {
  const e = encontros(RUAS["8"], RUAS["da bahia"]);
  assert.equal(e.length, 1);
  assert.ok(Math.abs(e[0].coord.lat + 16.698) < 0.0005 && Math.abs(e[0].coord.lon + 49.1) < 0.0005);
  assert.deepEqual(encontros(RUAS["darci vargas"], RUAS["da bahia"]), []);
});
test("a esquina dá o ponto e resolve qual das ruas de mesmo nome", async () => {
  for (const t of ["rua 8 esquina com a rua da bahia, vila sintética go", "na esquina da rua 8 com a bahia, em vila sintética go"]) {
    const r = await buscarEndereco(geo, t, { modelo, municipios }), o = r.opcoes[0];
    assert.equal(r.perguntar, false, t);
    assert.deepEqual([o.rua, o.metodo, o.cruzamentoConfere, r.ignorado], ["rua 8", "cruzamento", true, []], t);
    assert.ok(Math.abs(o.coord.lat + 16.698) < 0.0005, t);
  }
});
test("número achado no índice vale mais que o ponto da esquina", async () => {
  const r = await G.listarOpcoes(geo, { rua: "Rua 8", numero: "100", cruzamento: "rua da bahia" }, em);
  assert.deepEqual([r.opcoes[0].metodo, r.opcoes[0].cruzamentoConfere, r.perguntar], ["numero", true, false]);
});
test("o que não entrou na busca volta em `ignorado`, como foi escrito", async () => {
  const ign = async (t) => (await buscarEndereco(geo, t, { modelo, municipios, municipio: COD })).ignorado;
  assert.deepEqual(await ign("avenida getúlio vargas 140, perto do Hospital São José"), ["perto do Hospital São José"]);
  assert.deepEqual(await ign("avenida getúlio vargas 140 esquina com rua Xyzwq, centro"), ["esquina com rua Xyzwq"]);
  assert.deepEqual(await ign("avenida getúlio vargas 140, depois a gente se fala"), []);
  assert.deepEqual(await ign("avenida getúlio vargas 140, centro"), []);
});
test("esquina sem vírgula antes da cidade, e nome de cidade que é nome de rua", async () => {
  // O modelo separa mal "são paulo" depois da segunda rua ("rua augusta são" + "paulo"): vale o nome de município.
  const sp = G.prepararMunicipios([{ cod: COD, nome: "São Paulo", uf: "SP", tamanho: 10 }]);
  for (const t of ["rua 8 esquina com rua da bahia são paulo", "rua 8 esquina com rua da bahia são paulo sp", "rua 8 esquina com rua da bahia em são paulo"]) {
    const r = await buscarEndereco(geo, t, { modelo, municipios: sp });
    assert.deepEqual([r.opcoes[0]?.metodo, r.campos.cruzamento, r.ignorado], ["cruzamento", "rua da bahia", []], t);
  }
  const r = await buscarEndereco(geo, "rua 8 esquina com rua são paulo", { modelo, municipios: sp, municipio: COD });
  assert.deepEqual(r.ignorado, ["esquina com rua são paulo"]); // não corta o nome da rua
});
test("\"lá em\" e \"aqui em\" não viram bairro", async () => {
  for (const t of ["moro na rua 8, lá em Vila Sintética", "moro na rua 8 lá em Vila Sintética", "rua 8, aqui em Vila Sintética go"])
    assert.equal((await buscarEndereco(geo, t, { modelo, municipios })).campos.bairro, "", t);
});
test("fim do nome da rua que também é cidade não vira resposta em outra cidade", async () => {
  const cid = G.prepararMunicipios([{ cod: COD, nome: "Flores", uf: "PE", tamanho: 10 }]);
  for (const t of ["rua das flores", "quero ir na rua das flores", "rua das flores, 10"]) {
    const r = await buscarEndereco(geo, t, { modelo, municipios: cid });
    assert.deepEqual([r.perguntar, r.falta, r.opcoes.length, r.campos.rua], [true, "cidade", 0, "rua das flores"], t);
  }
  const r = await buscarEndereco(geo, "avenida getulio vargas em flores", { modelo, municipios: cid });
  assert.deepEqual([r.perguntar, r.opcoes[0].rua], [false, "avenida getulio vargas"]);
});
test("cidade colada na rua: nome igual confirma, nome parecido pergunta a cidade e mantém a opção", async () => {
  const cid = G.prepararMunicipios([{ cod: COD, nome: "Rio Verde", uf: "GO", tamanho: 10 }]);
  const ok = await buscarEndereco(geo, "avenida getulio vargas rio verde", { modelo, municipios: cid });
  assert.deepEqual([ok.perguntar, ok.opcoes[0].rua], [false, "avenida getulio vargas"]);
  const duvida = await buscarEndereco(geo, "avenida g vargas rio verde", { modelo, municipios: cid });
  assert.deepEqual([duvida.perguntar, duvida.falta, duvida.opcoes[0]?.rua, duvida.opcoes[0]?.empatada], [true, "cidade", "avenida getulio vargas", true]);
});
test("município que o índice não tem volta em `foraDoIndice`, sem erro", async () => {
  const falta = "8888888", erro = () => { throw Object.assign(new Error("fora"), { codigo: G.FORA_DO_INDICE }); };
  const g = { geocodificar: async (e, o) => (o.municipio === falta ? erro() : geo.geocodificar(e, o)), viasPossiveis: async (r, o) => (o.municipio === falta ? erro() : geo.viasPossiveis(r, o)) };
  const cid = G.prepararMunicipios([{ cod: falta, nome: "Boa Esperança do Norte", uf: "MT" }, { cod: COD, nome: "Boa Esperança", uf: "MT", tamanho: 10 }]);
  for (const t of ["rua 8 em boa esperança do norte mt", "rua 8, 100, boa esperança do norte - mt"]) {
    const r = await buscarEndereco(g, t, { modelo, municipios: cid });
    assert.deepEqual([r.perguntar, r.falta, r.opcoes.length, r.foraDoIndice], [true, "cidade", 0, [falta]], t);
    const l = await G.geocodificarLinha(g, t, { municipios: cid });
    assert.deepEqual([l.resultado, l.foraDoIndice], [null, [falta]], t);
  }
  // A cidade informada por quem chama continua dando erro.
  await assert.rejects(G.geocodificarLinha(g, "rua 8", { municipios: cid, municipio: falta }), { codigo: G.FORA_DO_INDICE });
});
test("o carregador identifica o município fora do índice por `codigo`", async () => {
  const c = G.criarGeocodificador({ base: "https://x/", fetch: async () => new Response(JSON.stringify({ municipios: {} })) });
  await assert.rejects(c.geocodificar("rua 8", { municipio: "5101837" }), { codigo: "municipio_fora_do_indice" });
});
