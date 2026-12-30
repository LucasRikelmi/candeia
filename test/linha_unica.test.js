// Separador por regras de bench/linha_unica (não faz parte do pacote). Endereços inventados.
import test from "node:test";
import assert from "node:assert/strict";
import { separar, prepararCidades } from "../bench/linha_unica/separar.mjs";

const cidades = prepararCidades([
  { cod: "3106200", nome: "Belo Horizonte", uf: "MG", tamanho: 900000 },
  { cod: "2305233", nome: "Horizonte", uf: "CE", tamanho: 30000 },
  { cod: "5208707", nome: "Goiânia", uf: "GO", tamanho: 700000 },
  { cod: "3152402", nome: "Ponte Nova", uf: "MG", tamanho: 20000 },
]);
const ler = (t) => { const s = separar(t, { cidades }); return [s.rua, s.num, s.bairro, s.cods[0]?.cod, s.cep]; };

for (const [texto, esperado] of [
  ["Rua das Flores, 123 - Centro, Goiânia - GO, 74000-000", ["rua das flores", "123", "centro", "5208707", "74000000"]],
  ["rua das flores 123 centro goiania go 74000000", ["rua das flores", "123", "centro", "5208707", "74000000"]],
  ["Goiânia GO, Centro, Rua das Flores, 123", ["rua das flores", "123", "centro", "5208707", ""]],
  ["rua 15 de novembro 80 centro goiania", ["rua 15 de novembro", "80", "centro", "5208707", ""]],
  ["avenida t 63 1200 setor bueno goiania", ["avenida t 63", "1200", "setor bueno", "5208707", ""]],
  ["rua das flores123centro bwlo horizonte", ["rua das flores", "123", "centro", "3106200", ""]],
  ["moro na rua das flores numero 123 no bairro centro em belo horizonte perto da ponte", ["rua das flores", "123", "centro", "3106200", ""]],
]) test(`linha única: ${texto}`, () => assert.deepEqual(ler(texto), esperado));
