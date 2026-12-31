// Regressão do comportamento herdado do NEXO (V2.2) sobre a cidade sintética
// do playground. Estes testes travam o comportamento ATUAL: se um deles
// quebrar numa melhoria, a mudança tem que ser intencional e justificada.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cidadeSintetica } from "./helpers.js";
import * as G from "../src/index.js";

const { geo } = cidadeSintetica();

const CASOS = [
  // [endereço, bairro, cep, status, viaKey]
  ["Rua Oito, Qd. 21 Lt. 4", "Setor Central", "", "verde", "8"],          // extenso → numeral + Q/L
  ["AV BRASIL, 340", "", "", "verde", "brasil"],                          // número exato
  ["Rua Sessenta e Oito, 220", "", "", "verde", "68"],                    // extenso composto
  ["QD 41 LT 3, RUA 12", "", "", "verde", "12"],                          // #15 Q/L antes da via
  ["Rua 10 esq. com Av. Goiás", "", "", "laranja", "10"],                 // #16 cruzamento; sem bairro, o ponto da rua não é amarelo
  ["Rod. GO-070 km 4", "", "", "laranja", "go 070"],                      // km não confirma porta
  ["Rua 80, 15", "Jardim Primavera", "74920123", "laranja", null],        // #4 guarda numérica + #17 CEP
  ["Rua das Flores, 120", "", "", "laranja", "das flores"],               // teto g=4: fica o ponto da rua
];

for (const [end, bairro, cep, status, viaKey] of CASOS) {
  test(`playground: ${end}`, () => {
    const r = geo(end, bairro, cep);
    assert.equal(r.status, status, r.motivo);
    assert.equal(r.viaKey, viaKey);
    assert.ok(r.coord && Number.isFinite(r.coord.lat) && Number.isFinite(r.coord.lon));
  });
}

test("rua 80 não casa com rua 8 (#4)", () => {
  const r = geo("Rua 80, 15");
  assert.notEqual(r.viaKey, "8");
});

test("km da rodovia aproxima o ponto, mas não confirma número de porta", () => {
  const r = geo("Rod. GO-070 km 4");
  assert.equal(r.numero, null);
  assert.equal(r.km, "4");
  assert.equal(r.metodo, "eixo");
});

test("km igual a um número gravado na rodovia: nunca verde, e o raio é o da via toda", () => {
  const ponto = (n) => ({ tp: "rodovia", n: String(n), q: null, l: null, b: "", c: "", la: -10, lo: -50 + n / 100, g: 1, k: 1 });
  const idx = { 1: { "br 999": [1, 5, 10, 19, 30, 40].map(ponto) } };
  const opts = { blocking: G.construirBlockingIndex(idx), cache: new Map() };
  const g = (e) => G.geocodificar({ codMunicipio: "1", enderecoCru: e }, idx, opts);
  const r = g("Rodovia BR 999 KM 19, S/N");
  assert.equal(r.status, "laranja");
  assert.equal(r.metodo, "eixo");
  assert.ok(Math.abs(r.coord.lon - -49.81) < 1e-9); // o trecho mais perto do km 19
  assert.ok(r.raio > 10000, String(r.raio));
  assert.equal(g("Rodovia BR 999, 19").status, "verde"); // número de porta continua confirmando
  assert.equal(g("Rodovia BR 999 KM 7, 30").numero, "30");
});

test("município não indexado → vermelho", () => {
  const { idx, opts } = cidadeSintetica();
  return import("../src/index.js").then(({ geocodificar }) => {
    const r = geocodificar({ codMunicipio: "0000000", enderecoCru: "Rua 8, 10" }, idx, opts);
    assert.equal(r.status, "vermelho");
  });
});

// ---------------------------------------------------------------------------
// Limitações conhecidas (backlog). Marcadas como `todo`: rodam, mas não falham
// a suíte. Cada uma vira teste normal quando for corrigida.
// ---------------------------------------------------------------------------

test("número sem vírgula: 'Av. Brazil 340' acha o 340", () => {
  const r = geo("Av. Brazil 340");
  assert.equal(r.numero, "340");
});

test("número sem vírgula: 'Rua Goias 125' não vaza '125' no nome da via", () => {
  const r = geo("Rua Goias 125");
  assert.equal(r.via, "goias");
});

test("número inexistente usa os vizinhos (330 entre 320 e 340), não o eixo da rua", () => {
  const r = geo("Rua Brasil, 330");
  assert.equal(r.metodo, "interpolacao", r.motivo);
  assert.equal(r.status, "amarelo"); // não é a porta medida: nunca verde
  const a = geo("Rua Brasil, 320").coord, b = geo("Rua Brasil, 340").coord;
  assert.ok(Math.abs(r.coord.lat - (a.lat + b.lat) / 2) < 1e-6 && Math.abs(r.coord.lon - (a.lon + b.lon) / 2) < 1e-6);
});

test("título abreviado: 'Av. Dr. Goias, 120' deveria casar exato", { todo: true }, () => {
  const r = geo("Av. Dr. Goias, 120");
  assert.equal(r.status, "verde");
});

// Candeia — melhorias medidas no benchmark ------------------------------------
const ponto = (tp, n, la, lo, b = "centro") => ({ tp, n, q: null, l: null, b, c: "", la, lo, g: 1 });
function cidade(dic, cod = "9") {
  const idx = { [cod]: dic };
  const opts = { blocking: G.construirBlockingIndex(idx), cepIndex: G.construirIndiceCep(idx), cache: new Map() };
  return (end, cep = "", bairro = "") => G.geocodificar({ codMunicipio: cod, enderecoCru: end, bairro, cepConsulta: cep }, idx, opts);
}

test("via que termina em número continua inteira quando existe ('Avenida T 63')", () => {
  const g = cidade({ "t 63": [ponto("avenida", "100", -16.7, -49.3)], "t": [ponto("rua", "63", -16.6, -49.2)] });
  const r = g("Avenida T 63");
  assert.equal(r.viaKey, "t 63");
});

test("tipo da consulta separa 'Rua 1' de 'Avenida 1' na mesma chave", () => {
  const g = cidade({ "1": [ponto("rua", "10", -16.70, -49.30), ponto("avenida", "10", -16.80, -49.40)] });
  assert.equal(g("Avenida 1, 10").coord.lat, -16.80);
  assert.equal(g("Rua 1, 10").coord.lat, -16.70);
});

// Candeia (PR #3) — endereço sem número: raio de incerteza e filtro por CEP.
// 0,001 grau de latitude ~ 111 m.
const trecho = (n, passo, cep = "", lat0 = -16.7) =>
  Array.from({ length: n }, (_, i) => ({ ...ponto("rua", null, lat0 - i * passo, -49.3), c: cep }));

test("sem número em rua curta: amarelo só quando o bairro confere e a rua não se repete em outro", () => {
  const g = cidade({ curta: trecho(10, 0.0002), dupla: [...trecho(10, 0.0002), ponto("rua", null, -16.7, -49.3, "vila nova")] });
  const r = g("Rua Curta", "", "Centro");
  assert.equal(r.status, "amarelo", r.motivo);
  assert.ok(r.raio >= 250 && r.raio <= G.RAIO_AMARELO_MAX, `raio ${r.raio}`);
  for (const [end, bairro] of [["Rua Curta", ""], ["Rua Curta", "Jardim Europa"], ["Rua Dupla", "Centro"]]) {
    const x = g(end, "", bairro);
    assert.equal(x.status, "laranja", `${end} [${bairro}] ${x.motivo}`);
    assert.ok(x.raio > r.raio);
    assert.deepEqual(x.coord, r.coord);
  }
});

test("raio conforme o que confere: bairro que desmente a rua aumenta, o ponto não muda", () => {
  const vizinhos = ["100", "110", "130", "140"].map((n) => ponto("rua", n, -16.70 - +n / 1e5, -49.30));
  const g = cidade({ w: vizinhos });
  const [ok, nada, contra] = ["Centro", "", "Jardim Europa"].map((b) => g("Rua W, 120", "", b));
  assert.deepEqual([ok, nada, contra].map((r) => r.metodo), ["interpolacao", "interpolacao", "interpolacao"]);
  assert.deepEqual([ok, nada, contra].map((r) => r.status), ["amarelo", "amarelo", "laranja"]);
  assert.ok(ok.raio < nada.raio && nada.raio < contra.raio, [ok, nada, contra].map((r) => r.raio).join());
  assert.deepEqual(contra.coord, ok.coord);
});

test("número confere, mas bairro não e a rua se repete em 4 bairros: verde vira amarelo", () => {
  const g = cidade({ "3": ["centro", "vila a", "vila b", "vila c"].map((b, i) => ponto("rua", String(10 + i), -16.7 - i / 10, -49.3, b)) });
  assert.equal(g("Rua 3, 10", "", "Centro").status, "verde");
  assert.equal(g("Rua 3, 10").status, "verde"); // nada informado: não há o que desmentir
  const r = g("Rua 3, 10", "", "Setor Pedro Ludovico");
  assert.equal(r.status, "amarelo", r.motivo);
  assert.ok(r.raio >= 100);
});

test("sem número em via extensa: laranja com o raio no motivo", () => {
  const r = cidade({ longa: trecho(30, 0.002) })("Rua Longa");
  assert.equal(r.status, "laranja", r.motivo);
  assert.ok(r.raio > G.RAIO_AMARELO_MAX, `raio ${r.raio}`);
  assert.match(r.motivo, /raio de incerteza/);
});

test("via com menos de 3 pontos não informa raio e não fica amarela", () => {
  const r = cidade({ rara: trecho(2, 0.01) })("Rua Rara");
  assert.equal(r.raio, null);
  assert.equal(r.status, "laranja", r.motivo);
  assert.equal(r.metodo, "eixo");
});

test("mesmo número em dois pontos a mais de 1 km: laranja, com raio maior", () => {
  const g = cidade({ "8": [ponto("rua", "8", -16.70, -49.30), ponto("rua", "8", -16.71, -49.30)] });
  const r = g("Rua 8, 8");
  assert.equal(r.status, "laranja", r.motivo);
  assert.equal(r.metodo, "numero");
  assert.ok(r.raio > G.RAIO_AMARELO_MAX, `raio ${r.raio}`);
});

test("número repetido a poucas centenas de metros: verde vira amarelo", () => {
  const g = cidade({ "8": [ponto("rua", "8", -16.700, -49.30), ponto("rua", "8", -16.703, -49.30)] });
  const r = g("Rua 8, 8");
  assert.equal(r.status, "amarelo", r.motivo);
  assert.equal(r.metodo, "numero");
});

test("resultado traz confianca da tabela de calibração", () => {
  const r = cidade({ "1": [ponto("rua", "10", -16.70, -49.30)] })("Rua 1, 10");
  assert.ok(r.confianca.ate100m > 0.9, JSON.stringify(r.confianca));
  assert.ok(r.confianca.acima1km < 0.05);
  assert.equal(r.confianca.fonte, "independente");
  assert.equal(G.confiancaDe("cor_inexistente", 0), null);
  assert.equal(G.confiancaDe("verde", 35, "quadra_lote").fonte, "cnefe");
});

test("metodo do resultado: falha e cep", () => {
  const g = cidade({ curta: trecho(5, 0.0002, "74000001") });
  assert.equal(g("Rua Inexistente Total").metodo, "falha");
  assert.equal(g("Rua Inexistente Total", "74000001").metodo, "cep");
});

test("CEP informado restringe o eixo da rua ao trecho dele", () => {
  const g = cidade({ dupla: [...trecho(10, 0.0002, "74000001", -16.70), ...trecho(10, 0.0002, "74000002", -16.80)] });
  assert.ok(g("Rua Dupla", "74000002").coord.lat < -16.79);
  assert.ok(g("Rua Dupla", "74000001").coord.lat > -16.71);
});

test("verde nunca devolve raio 0: a porta do CNEFE não é o ponto exato do lugar", () => {
  const r = cidade({ "1": [ponto("rua", "10", -16.70, -49.30)] })("Rua 1, 10");
  assert.equal(r.status, "verde");
  assert.equal(r.raio, G.RAIO_AJUSTE.numero[0]);
});

// Candeia (PR #5) — DF: a quadra/conjunto/bloco está no nome do logradouro.
const DF = "5300108";
test("DF: conjunto abreviado + casa acha o lote como verde", () => {
  const g = cidade({
    "qnn 25 conjunto b": [ponto("edf", null, -15.8010, -48.12), ponto("edf", null, -15.8020, -48.12), ponto("edf", null, -15.8030, -48.12)]
      .map((p, i) => ({ ...p, l: String(45 + i) })),
    "qnn 25 conjunto a": [{ ...ponto("edf", null, -15.81, -48.13), l: "47" }],
  }, DF);
  const r = g("QNN 25 CJ B CASA 47");
  assert.equal(r.viaKey, "qnn 25 conjunto b");
  assert.equal(r.status, "verde", r.motivo);
  assert.equal(r.metodo, "lote");
  assert.equal(r.coord.lat, -15.8030);
});

test("DF: a casa também é o lote quando vem depois da vírgula", () => {
  const g = cidade({
    "qnn 25 conjunto b": [45, 46, 47].map((l, i) => ({ ...ponto("edf", null, -15.8010 - i / 1000, -48.12), l: String(l) })),
  }, DF);
  const r = g("QNN 25 Conjunto B, Casa 47");
  assert.equal(r.metodo, "lote", r.motivo);
  assert.equal(r.lote, "47");
  assert.equal(r.coord.lat, -15.8030);
});

test("DF: a casa só vira lote no bairro ou CEP da consulta", () => {
  const lotes = (b, c, la) => [1, 2, 3].map((l, i) => ({ ...ponto("edf", null, la - i / 1000, -47.8), l: String(l), b, c }));
  const g = cidade({ "quadra 3 conjunto h": [...lotes("paranoa", "71570000", -15.77), ...lotes("sobradinho", "73000000", -15.65)] }, DF);
  assert.ok(Math.abs(g("Quadra 3 Conjunto H, Casa 2", "", "Sobradinho").coord.lat + 15.651) < 1e-9);
  assert.ok(Math.abs(g("Quadra 3 Conjunto H, Casa 2", "71570000").coord.lat + 15.771) < 1e-9);
  for (const r of [g("Quadra 3 Conjunto H, Casa 2"), g("Quadra 3 Conjunto H, Casa 2", "", "Ceilandia")]) {
    assert.equal(r.lote, null);
    assert.notEqual(r.status, "verde", r.motivo);
  }
});

test("fora do DF a casa não é lote nem com a quadra no nome da via", () => {
  const g = cidade({ "quadra 37": [1, 2, 3].map((l, i) => ({ ...ponto("quadra", null, -16.70 - i / 1000, -49.30), l: String(l) })) });
  const r = g("Quadra 37, Casa 3");
  assert.equal(r.lote, null);
  assert.notEqual(r.status, "verde", r.motivo);
});

test("casa sem vírgula não atrapalha a leitura literal do nome da via", () => {
  const tres = (tp, la) => [0, 1, 2].map((i) => ponto(tp, null, la - i / 1000, -49.3));
  const g = cidade({ c: tres("quadra", -16.7), "da quadra c": tres("rua", -16.8), monjolo: tres("nucleo rural", -16.9),
    alto: [...tres("rua", -17), ...tres("rua", -17)], "alto casa 20": tres("rua", -17.1) });
  assert.equal(g("Quadra C Casa 2").viaKey, "c");
  assert.equal(g("Núcleo Rural Monjolo Casa 3").viaKey, "monjolo");
  assert.equal(g("Rua Alto Casa 20").viaKey, "alto casa 20");
  assert.equal(g("Rua Alto Casa 21").viaKey, "alto");
});

test("rodovia: 'TO 020 Casa 2' não é o número 2 da rodovia", () => {
  const g = cidade({ "to 020": [ponto("rodovia", "2", -10.2, -48.3), ponto("rodovia", "900", -10.4, -48.1), ponto("rodovia", "1800", -10.6, -48.0)] });
  const r = g("Rodovia TO 020 Casa 2");
  assert.equal(r.viaKey, "to 020");
  assert.equal(r.numero, null);
  assert.notEqual(r.status, "verde", r.motivo);
});

test("rua comum: 'Casa 20' não casa com o lote 20", () => {
  const g = cidade({
    "das flores": [18, 19, 20].map((l, i) => ({ ...ponto("rua", null, -16.70 - i / 100, -49.30), l: String(l) })),
  });
  for (const end of ["Rua das Flores Casa 20", "Rua das Flores, Casa 20"]) {
    const r = g(end), semCasa = g("Rua das Flores");
    assert.equal(r.lote, null, end);
    assert.equal(r.casa, "20", end);
    assert.notEqual(r.status, "verde", end);
    assert.deepEqual(r.coord, semCasa.coord, end);
  }
  assert.equal(g("Rua das Flores Lote 20").metodo, "lote");
});

test("DF: bloco da superquadra é preservado", () => {
  const g = cidade({
    "sqs 308": [ponto("edf", null, -15.82, -47.91)],
    "sqs 308 bloco c": [ponto("edf", null, -15.8205, -47.9105), ponto("edf", null, -15.8206, -47.9106), ponto("edf", null, -15.8207, -47.9107)],
  });
  assert.equal(g("SQS 308 BL C AP 101").viaKey, "sqs 308 bloco c");
});

// Candeia (PR #6) — interpolação
test("interpolação respeita o lado da via (paridade)", () => {
  const g = cidade({ x: [
    ponto("rua", "100", -16.700, -49.300), ponto("rua", "200", -16.701, -49.300),   // pares
    ponto("rua", "101", -16.700, -49.301), ponto("rua", "201", -16.701, -49.301),   // ímpares, outro lado
  ] });
  const r = g("Rua X, 151");
  assert.equal(r.metodo, "interpolacao");
  assert.ok(Math.abs(r.coord.lon + 49.301) < 1e-9, JSON.stringify(r.coord));
  assert.ok(Math.abs(r.coord.lat + 16.7005) < 1e-6);
});

test("número fora da faixa da via usa o vizinho mais próximo, não o eixo", () => {
  const g = cidade({ y: ["100", "110", "120", "300", "310"].map((n, i) => ponto("rua", n, -16.70 - +n / 1e5, -49.30)) });
  const r = g("Rua Y, 330");
  assert.equal(r.metodo, "interpolacao");
  assert.ok(Math.abs(r.coord.lat + 16.7031) < 1e-9, JSON.stringify(r.coord));
});

test("vizinho de número colado vale mesmo gravado no bairro ao lado", () => {
  const g = cidade({ f: [
    ponto("rua", "599", -16.7000, -49.3000, "jardim america"), ponto("rua", "930", -16.7050, -49.3000, "jardim america"),
    ponto("rua", "843", -16.7040, -49.3000, "centro"), ponto("rua", "847", -16.7041, -49.3000, "centro"),
  ] });
  const r = g("Rua F, 845", "", "Jardim América");
  assert.ok(Math.abs(r.coord.lat + 16.70405) < 2e-5, JSON.stringify(r.coord));
});

test("homônima distante não vence quando o bairro informado existe na via", () => {
  const g = cidade({ m: [
    ponto("beco", "60", -16.7000, -49.3000, "vila a"), ponto("beco", "62", -16.7001, -49.3000, "vila a"), ponto("beco", "64", -16.7002, -49.3000, "vila a"),
    ponto("beco", "84", -16.8000, -49.3000, "vila b"), ponto("beco", "86", -16.8001, -49.3000, "vila b"),
  ] });
  const r = g("Beco M, 85", "", "Vila A");
  assert.ok(Math.abs(r.coord.lat + 16.7) < 0.001, JSON.stringify(r.coord));
});

test("número gravado no lugar errado não arrasta a estimativa", () => {
  const g = cidade({ w: [
    ...["40", "42", "44", "48", "50"].map((n) => ponto("rua", n, -16.70 - +n / 1e5, -49.30)),
    ponto("rua", "46", -16.7060, -49.30), // vizinho imediato a ~600 m dos outros
  ] });
  const r = g("Rua W, 47");
  assert.ok(Math.abs(r.coord.lat + 16.70047) < 5e-5, JSON.stringify(r.coord));
});

test("número repetido longe na via: fica a ocorrência cercada pelos vizinhos, sem virar verde", () => {
  const g = cidade({ z: [
    ponto("rua", "214", -16.7100, -49.30), // solta, a ~1 km
    ponto("rua", "210", -16.7001, -49.30), ponto("rua", "214", -16.7002, -49.30), ponto("rua", "218", -16.7003, -49.30),
  ] });
  const r = g("Rua Z, 214");
  assert.equal(r.metodo, "numero");
  assert.ok(Math.abs(r.coord.lat + 16.7002) < 1e-9, JSON.stringify(r.coord));
  assert.notEqual(r.status, "verde");
});

test("quadra, conjunto e chácara não entram na votação: o número é lote, não distância", () => {
  const pts = () => ["1", "2", "3", "30"].map((n) => ponto("edf", n, -16.70 - +n / 1e5, -49.30));
  const g = cidade({ "qnn 10 conjunto e": pts(), "acacias": pts() });
  assert.equal(g("Edf QNN 10 Conjunto E, 40").metodo, "eixo");
  assert.equal(g("Edf Acácias, 40").metodo, "interpolacao");
});

test("vizinhos que se contradizem (raio acima de 1 km) não valem: fica o eixo da rua", () => {
  const g = cidade({ n: ["1", "2", "3", "5", "6", "8"].map((n, i) => ponto("nucleo", n, -16.70 - i * 0.015 * (i % 2 ? 1 : -1), -49.30)) });
  assert.equal(g("Núcleo N, 4").metodo, "eixo");
});

test("rua achada por semelhança usa o ponto do número, sem virar verde", () => {
  const { geo } = cidadeSintetica();
  const certo = geo("Rua Tocantins, 20");
  const r = geo("Rua Tukantins, 20"); // nota ~0,87: abaixo de "mesma rua", acima de "rua encontrada"
  assert.equal(r.status, "amarelo");
  assert.equal(r.metodo, "numero");
  assert.deepEqual(r.coord, certo.coord);
});

// Cidade inventada em que a quadra faz parte do nome da via, com a rua "curta" longe dali.
function cidadeComQuadraNoNome() {
  const p = (tp, n, la, lo) => ({ tp, n: String(n), q: null, l: null, b: "", c: "", la, lo, g: 1, k: 1 });
  const rua = (tp, la, lo) => [10, 12, 14, 16].map((n, i) => p(tp, n, la + i / 1e4, lo));
  const idx = { 5200000: {
    "26": rua("rua", -10.5, -48.5), "26 qd 133": rua("rua", -10, -48), "26 qd 135": rua("rua", -10.2, -48.2),
    "lo 23 c 27 quadra t33": rua("rua", -10.1, -48.1), "lo 23 c 28 quadra t33": rua("rua", -10.3, -48.3),
    "avenida dom bosco bloco 790 comercio": rua("edf", -10.01, -48.01),
    "avenida dom bosco bloco 785 comercio": rua("edf", -10.02, -48.02),
    "getulio vargas": rua("avenida", -10.03, -48.03),
    "60": rua("rua", -10.4, -48.4), "br 060": rua("rodovia", -10.6, -48.6), "br 153 ou bandeirante": rua("rodovia", -10.7, -48.7),
    "12": rua("alameda", -10.8, -48.8), "40": rua("rua", -10.9, -48.9),
  } };
  const opts = { blocking: G.construirBlockingIndex(idx), cache: new Map() };
  return (e) => G.geocodificar({ codMunicipio: "5200000", enderecoCru: e }, idx, opts);
}

test("quadra ou bloco que faz parte do nome da via não é cortado, mesmo com erro de digitação", () => {
  const g = cidadeComQuadraNoNome();
  for (const [e, via, numero] of [
    ["Rua 26 QD 133", "26 qd 133", null],
    ["Rua 26QD 133", "26 qd 133", null],
    ["Rua 26QD 133, 12", "26 qd 133", "12"],
    ["Ra LO 23 C 27 Quadra T33, 12", "lo 23 c 27 quadra t33", "12"],
    ["EDF Avenida Dom Bosc Bloco 790 Comercio", "avenida dom bosco bloco 790 comercio", null],
    ["Av. Getulio Vargas Sala 416", "getulio vargas", null], // complemento de verdade continua saindo
    ["Av. Getulio Vargs Bloco 2 Sala 416, 14", "getulio vargas", "14"],
    ["Rua 26 Sala 133", "26", null], // mesmo número, outro rótulo
  ]) {
    const r = g(e);
    assert.deepEqual([r.viaKey, r.numero], [via, numero], e);
  }
});

test("rodovia sem a palavra 'Rodovia': 'BR 060' não cai na Rua 60", () => {
  const g = cidadeComQuadraNoNome();
  for (const [e, via, numero, km] of [
    ["BR 060", "br 060", null, null],
    ["BR-060, 12", "br 060", "12", null],
    ["BR 060 12", "br 060", "12", null],
    ["BR 60 KM 5", "br 060", null, "5"],
    ["Rodovia BR 060", "br 060", null, null],
    ["BR 153 KM 540", "br 153 ou bandeirante", null, "540"],
    ["GO 040 KM 5", null, null, null], // rodovia do estado fora do índice: melhor nada que a Rua 40
    ["Rua 60, 12", "60", "12", null],
    ["AL 12", "12", null, null],      // fora de Alagoas, "AL 12" é a Alameda 12
  ]) {
    const r = g(e);
    assert.deepEqual([r.viaKey, r.numero, r.km], [via, numero, km], e);
  }
});
