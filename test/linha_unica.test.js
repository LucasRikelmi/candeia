// Endereço numa linha só (src/linha.js). Endereços inventados.
import test from "node:test";
import assert from "node:assert/strict";
import { separarLinha, geocodificarLinha, prepararMunicipios, LINHA_MAX } from "../src/index.js";

const municipios = prepararMunicipios([
  { cod: "2305233", nome: "Horizonte", uf: "CE", tamanho: 30000 },
  { cod: "3106200", nome: "Belo Horizonte", uf: "MG", tamanho: 900000 },
  { cod: "5208707", nome: "Goiânia", uf: "GO", tamanho: 700000 },
  { cod: "3152402", nome: "Ponte Nova", uf: "MG", tamanho: 20000 },
  { cod: "2200000", nome: "Bom Jesus", uf: "PI", tamanho: 10000 },
  { cod: "5203500", nome: "Bom Jesus", uf: "GO", tamanho: 15000 },
]);
const ler = (t) => { const s = separarLinha(t, { municipios }); return [s.rua, s.numero, s.bairro, s.municipios[0], s.cep]; };

for (const [texto, esperado] of [
  ["Rua das Flores, 123 - Centro, Goiânia - GO, 74000-000", ["rua das flores", "123", "centro", "5208707", "74000000"]],
  ["rua das flores 123 centro goiania go 74000000", ["rua das flores", "123", "centro", "5208707", "74000000"]],
  ["Goiânia GO, Centro, Rua das Flores, 123", ["rua das flores", "123", "centro", "5208707", ""]],
  ["rua 15 de novembro 80 centro goiania", ["rua 15 de novembro", "80", "centro", "5208707", ""]],
  ["avenida t 63 1200 setor bueno goiania", ["avenida t 63", "1200", "setor bueno", "5208707", ""]],
  ["rua das flores123centro bwlo horizonte", ["rua das flores", "123", "centro", "3106200", ""]],
  ["Rua das Flores, 7.522, Apto 101 - Centro, Goiânia - GO", ["rua das flores", "7522", "centro", "5208707", ""]],
  ["Rua das Flores (antiga Rua A), 123 - Centro, Goiânia - GO", ["rua das flores", "123", "centro", "5208707", ""]],
  ["Goiânia GO, Zona Rural, Fazenda Boa Vista, s/n", ["fazenda boa vista", "sn", "zona rural", "5208707", ""]],
  ["moro na avenida das flores, 123, centro, goiania", ["avenida das flores", "123", "centro", "5208707", ""]],
  ["moro na rua das flores numero 123 no bairro centro em belo horizonte perto da ponte", ["rua das flores", "123", "centro", "3106200", ""]],
]) test(`linha única: ${texto}`, () => assert.deepEqual(ler(texto), esperado));

test("linha única: evidência do município", () => {
  const ev = (t) => separarLinha(t, { municipios });
  assert.equal(ev("rua a 10 centro goiania go").evidenciaMunicipio, "uf");
  assert.equal(ev("rua a 10 centro goiania").evidenciaMunicipio, "nome");
  assert.equal(ev("rua a 10 centro goiannia").evidenciaMunicipio, "aproximada");
  assert.deepEqual(ev("rua a 10, centro, bom jesus").municipios, ["5203500", "2200000"]);
  assert.deepEqual(ev("rua a 10, centro, bom jesus pi").municipios, ["2200000"]);
  assert.deepEqual(ev("rua goiania 123 setor sul").municipios, []); // nome da rua não é cidade
});

// Motor de mentira: confirma só a via e o bairro conhecidos.
const motor = (vias, chamadas = []) => ({
  chamadas,
  async geocodificar(endereco, { municipio, bairro }) {
    chamadas.push([municipio, endereco, bairro]);
    const via = endereco.split(",")[0];
    return { viaScore: vias[municipio]?.[via] ? 1 : 0, bairroMatch: vias[municipio]?.[via] === bairro, metodo: "eixo" };
  },
});

test("linha única: o índice decide onde a rua termina quando não há número nem vírgula", async () => {
  const geo = motor({ 5208707: { "rua das flores": "jardim america" } });
  const r = await geocodificarLinha(geo, "rua das flores jardim america goiania go", { municipios });
  assert.deepEqual([r.rua, r.bairro, r.municipio], ["rua das flores", "jardim america", "5208707"]);
});

test("linha única: homônimo sem UF fica com o município em que a rua existe e devolve os dois", async () => {
  const geo = motor({ 2200000: { "rua das flores": "centro" } });
  const r = await geocodificarLinha(geo, "rua das flores 10 centro bom jesus", { municipios });
  assert.equal(r.municipio, "2200000");
  assert.equal(r.municipios.length, 2);
});

test("linha única: sem cidade no texto não consulta nada; com município informado consulta", async () => {
  const geo = motor({});
  const r = await geocodificarLinha(geo, "rua das flores 10", { municipios });
  assert.equal(r.resultado, null);
  assert.equal(geo.chamadas.length, 0);
  const s = await geocodificarLinha(geo, "rua das flores 10 centro", { municipio: 5208707 });
  assert.equal(s.municipio, "5208707");
  assert.equal(s.evidenciaMunicipio, "informado");
});

test("linha única: cidade sem UF só vale se a rua existir nela", async () => {
  const geo = motor({ 5208707: { "rua das flores": "centro" } });
  const falsa = await geocodificarLinha(geo, "rua das acacias 10 ponte nova", { municipios }); // Ponte Nova pode ser o bairro
  assert.deepEqual([falsa.resultado, falsa.municipio, falsa.municipioConfirmado, falsa.municipios], [null, null, false, ["3152402"]]);
  const certa = await geocodificarLinha(geo, "rua das flores 10 centro goiania", { municipios });
  assert.deepEqual([certa.municipio, certa.municipioConfirmado], ["5208707", true]);
  const comUf = await geocodificarLinha(geo, "rua das acacias 10 ponte nova mg", { municipios });
  assert.deepEqual([comUf.municipio, comUf.municipioConfirmado], ["3152402", true]);
  const forcada = await geocodificarLinha(geo, "rua das acacias 10 ponte nova", { municipios, aceitarNaoConfirmado: true });
  assert.deepEqual([forcada.municipio, forcada.municipioConfirmado], ["3152402", false]);
});

test("linha única: entrada vazia, nula ou enorme não quebra", async () => {
  for (const t of ["", null, undefined, "   ", ",,,", "123", "goiania", "x ".repeat(100000)]) {
    const r = await geocodificarLinha(motor({}), t, { municipios });
    assert.equal(typeof r.rua, "string");
    assert.ok(r.rua.length <= LINHA_MAX);
  }
});
