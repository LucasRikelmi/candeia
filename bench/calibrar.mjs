// Gera src/calibracao_tabela.js: a fração de respostas até 100 m e acima de 1 km por cor e faixa de raio.
//
//   node bench/calibrar.mjs --independente a.json[,b.json] --cnefe resultados_candeia.json   # grava a tabela
//   node bench/calibrar.mjs --independente a.json[,b.json] --ajustar 1   # sugere a e b de src/incerteza.js
//   node bench/calibrar.mjs --independente b.json --medir 1              # mede raio, cor e confiança
//
// --independente: saída de bench/independente.mjs. ANP, TSE e prefeitura entram com o mesmo peso em cada
// célula, para Belo Horizonte (uma cidade, quase toda verde) não puxar o resultado. A consulta completa
// vale 1; sem bairro e CEP, 0,5; sem um dos dois, 0,25.
// --cnefe: saída de bench/rodar.mjs, usada só para quadra e lote, que quase não existem nessas bases.
import { readFileSync, writeFileSync } from "node:fs";
import { faixaRaio } from "../src/calibracao.js";
import { RAIO_COBERTURA } from "../src/incerteza.js";

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
if (!args.independente) { console.error("uso: node bench/calibrar.mjs --independente R[,R] (--cnefe R | --ajustar 1 | --medir 1)"); process.exit(2); }
const SAIDA = args.saida || new URL("../src/calibracao_tabela.js", import.meta.url).pathname;
const MIN_ENDERECOS = 30, MIN_CNEFE = 200, MIN_BASE = 10;
const PESO = { completo: 1, sem_bairro_cep: 0.5, sem_bairro: 0.25, sem_cep: 0.25 };
const dados = args.independente.split(",").flatMap((p) => JSON.parse(readFileSync(p, "utf8")));
const perto = (x) => x.dist != null && x.dist <= 100, longe = (x) => x.dist == null || x.dist > 1000;
const METODOS_CNEFE = ["quadra_lote", "lote", "quadra"];

const agrupar = (xs, f) => { const g = {}; for (const x of xs) (g[f(x)] ??= []).push(x); return g; };
const enderecos = (xs) => new Set(xs.map((x) => x.id)).size;
// Peso de cada resposta: o da variante, dividido pelo total da base na célula. Base com menos de
// MIN_BASE respostas na célula não recebe o peso inteiro de uma base.
function pesos(xs) {
  const n = {};
  for (const x of xs) n[x.base] = (n[x.base] || 0) + 1;
  const maior = Math.max(...Object.values(n));
  return xs.map((x) => PESO[x.variante] / (n[x.base] >= MIN_BASE ? n[x.base] : maior));
}
function media(xs, f) {
  const w = pesos(xs);
  let s = 0, t = 0;
  xs.forEach((x, i) => { s += w[i] * f(x); t += w[i]; });
  return s / t;
}
const quantil = (v, q) => v.sort((a, b) => a - b)[Math.floor(q * (v.length - 1))];
const pct = (v) => (100 * v).toFixed(1).padStart(5);

if (args.ajustar) {
  // Regressão de quantil em escala log (o erro vai de metros a dezenas de km), por busca em grade.
  const As = [20, 25, 30, 35, 40, 50, 60, 75, 100, 125, 150, 200, 250, 300, 400, 500, 700, 1000, 1500, 2000, 3000, 4000];
  const Bs = [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3];
  for (const [sit, todos] of Object.entries(agrupar(dados.filter((x) => x.bruto != null && x.dist != null), (x) => x.situacao)).sort()) {
    const w = pesos(todos);
    let melhor = [Infinity];
    for (const a of As) for (const b of Bs) {
      let s = 0;
      todos.forEach((x, i) => {
        const e = Math.log(x.dist + 10) - Math.log(a + b * x.bruto + 10);
        s += w[i] * (e > 0 ? RAIO_COBERTURA * e : (RAIO_COBERTURA - 1) * e);
      });
      if (s < melhor[0]) melhor = [s, a, b];
    }
    console.log(`${sit.padEnd(28)} endereços ${String(enderecos(todos)).padStart(4)}  a=${melhor[1]} b=${melhor[2]}`);
  }
  process.exit(0);
}

if (args.medir) {
  const linha = (nome, xs) => {
    const r = xs.filter((x) => x.raio != null), c = xs.filter((x) => x.confianca);
    if (!xs.length) return;
    console.log(`${nome.padEnd(34)} n=${String(xs.length).padStart(5)} ≤100 m ${pct(xs.filter(perto).length / xs.length)} >1 km ${pct(xs.filter(longe).length / xs.length)}` +
      ` | raio cobre ${r.length ? pct(r.filter((x) => x.dist <= x.raio).length / r.length) : "    —"} mediano ${r.length ? quantil(r.map((x) => x.raio), 0.5) : "—"} m, sem raio ${xs.length - r.length}` +
      ` | confianca prevê ≤100 m ${c.length ? pct(c.reduce((s, x) => s + x.confianca.ate100m, 0) / c.length) : "—"} >1 km ${c.length ? pct(c.reduce((s, x) => s + x.confianca.acima1km, 0) / c.length) : "—"}`);
  };
  for (const variante of ["completo", "sem_bairro_cep"]) {
    for (const [base, xs] of Object.entries(agrupar(dados.filter((x) => x.variante === variante), (x) => x.base))) {
      console.log(`\n${base}, ${variante}`);
      linha("todos", xs);
      linha("com número", xs.filter((x) => x.com_numero));
      linha("sem número", xs.filter((x) => !x.com_numero));
      for (const [cor, ys] of Object.entries(agrupar(xs, (x) => x.status)).sort()) linha(cor, ys);
    }
  }
  console.log("\nTodas as bases, consulta completa, por cor e faixa de raio");
  for (const [k, xs] of Object.entries(agrupar(dados.filter((x) => x.variante === "completo"), (x) => `${x.status}|${faixaRaio(x.raio)}`)).sort()) linha(k, xs);
  process.exit(0);
}

if (!args.cnefe) { console.error("falta --cnefe para gravar a tabela"); process.exit(2); }
const arred = (v) => +v.toFixed(3);
function tabela(xs, min, contar, media) {
  const t = {};
  for (const [k, c] of Object.entries(agrupar(xs, (x) => x.status))) t[k] = [arred(media(c, perto)), arred(media(c, longe)), contar(c)];
  for (const [k, c] of Object.entries(agrupar(xs, (x) => `${x.status}|${faixaRaio(x.raio)}`)))
    if (contar(c) >= min) t[k] = [arred(media(c, perto)), arred(media(c, longe)), contar(c)];
  return Object.fromEntries(Object.entries(t).sort());
}
const quadra = (x) => METODOS_CNEFE.includes(x.metodo);
const ind = tabela(dados.filter((x) => !quadra(x)), MIN_ENDERECOS, enderecos, media);
// N (rua inexistente) não tem gabarito: fica fora.
const cnefe = JSON.parse(readFileSync(args.cnefe, "utf8")).filter((x) => x.cenario !== "N" && quadra(x));
const cn = tabela(cnefe, MIN_CNEFE, (c) => c.length, (c, f) => c.filter(f).length / c.length);
const js = (o) => JSON.stringify(o, null, 1).replace(/\n\s*/g, " ");
writeFileSync(SAIDA, `// GERADO por bench/calibrar.mjs — não editar à mão.
// chave "cor|faixa de raio" (ou só "cor") → [P(erro <= 100 m), P(erro > 1 km), endereços]
// CALIBRACAO: coordenadas de fora do CNEFE (ANP, TSE, prefeitura de BH), ${enderecos(dados)} endereços.
export const CALIBRACAO = ${js(ind)};
// CALIBRACAO_CNEFE: só quadra e lote, no benchmark sobre o próprio CNEFE (${cnefe.length} respostas).
export const CALIBRACAO_CNEFE = ${js(cn)};
`);
console.log(`gravado ${SAIDA}: ${Object.keys(ind).length} + ${Object.keys(cn).length} células`);
