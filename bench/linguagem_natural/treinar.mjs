// Treina o rotulador de src/interprete.js: perceptron estruturado com média, em Node puro.
//   node bench/linguagem_natural/treinar.mjs treino.json municipios.json saida.json [frases] [épocas] [bits]
// treino.json: [{ cod, tipo, logradouro, numero, bairro, cep }]; municipios.json: [{ cod, nome, uf }]
import fs from "node:fs";
import { prepararMunicipios } from "../../src/linha.js";
import { palavras, pistas, rotular, ROTULOS } from "../../src/interprete.js";
import { gerar, sorteador } from "./gerar.mjs";

const L = ROTULOS.length;
// "[r rua x] [n 12]" → { t, p, y }. As palavras de cada trecho são contadas em separado.
export function lerRotulado(frase) {
  const partes = [];
  let i = 0;
  for (const m of frase.matchAll(/\[([rnkbcup]) ([^\]]*)\]/g)) { partes.push(["O", frase.slice(i, m.index)], [m[1].toUpperCase(), m[2]]); i = m.index + m[0].length; }
  partes.push(["O", frase.slice(i)]);
  const texto = partes.map((x) => x[1]).join(""), s = palavras(texto), y = [];
  const semCep = partes.map(([r, x]) => [r === "P" ? "O" : r, x]);
  for (const [r, x] of semCep) for (let k = palavras(x).t.length; k > 0; k--) y.push(ROTULOS.indexOf(r));
  return { texto, s, y, ok: y.length === s.t.length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [, , arq, muns, saida, nFrases = "40000", epocas = "4", bits = "15"] = process.argv;
  const X = JSON.parse(fs.readFileSync(arq)), lista = JSON.parse(fs.readFileSync(muns)), M = prepararMunicipios(lista);
  const porCod = new Map(lista.map((c) => [c.cod, c])), r = sorteador(20261231), mascara = 2 ** +bits - 1;
  const D = [];
  let fora = 0;
  while (D.length < +nFrases) {
    const x = X[Math.floor(r() * X.length)];
    // Metade das vezes, cidade sorteada do país: o modelo não deve decorar nome de cidade.
    const e = lerRotulado(gerar(x, r() < 0.5 ? porCod.get(x.cod) : lista[Math.floor(r() * lista.length)], X, r));
    if (!e.ok || !e.y.length) { fora++; continue; }
    D.push({ f: pistas(e.s, M, mascara), y: e.y });
  }
  const V = D.splice(0, 2000), tam = (mascara + 1) * L, w = new Float32Array(tam), a = new Float64Array(tam);
  const tr = new Float32Array((L + 1) * L), ta = new Float64Array((L + 1) * L);
  let c = 1;
  for (let ep = 0; ep < +epocas; ep++) {
    let erros = 0;
    for (let i = D.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [D[i], D[j]] = [D[j], D[i]]; }
    for (const { f, y } of D) {
      const z = rotular(f, { pesos: w, trans: tr });
      if (z.some((v, i) => v !== y[i])) {
        erros++;
        for (let i = 0; i < y.length; i++) {
          if (z[i] !== y[i]) for (const b of f[i]) { w[b + y[i]]++; a[b + y[i]] += c; w[b + z[i]]--; a[b + z[i]] -= c; }
          const p = (i ? y[i - 1] : L) * L + y[i], q = (i ? z[i - 1] : L) * L + z[i];
          if (p !== q) { tr[p]++; ta[p] += c; tr[q]--; ta[q] -= c; }
        }
      }
      c++;
    }
    console.error(`época ${ep + 1}: ${(100 * erros / D.length).toFixed(1)}% das frases com erro no treino`);
  }
  const mw = w.map((v, i) => v - a[i] / c), mt = Array.from(tr, (v, i) => v - ta[i] / c);
  const ord = Float32Array.from(mw, Math.abs).sort(), esc = 127 / (ord[Math.floor(ord.length * 0.9999)] || 1);
  const pesos = Int8Array.from(mw, (v) => Math.max(-127, Math.min(127, Math.round(v * esc)))), trans = mt.map((v) => Math.round(v * esc));
  const erro = V.filter((v) => rotular(v.f, { pesos, trans }).some((z, i) => z !== v.y[i])).length;
  fs.writeFileSync(saida, JSON.stringify({ mascara, escala: +esc.toFixed(2), trans, pesos: Buffer.from(pesos.buffer).toString("base64") }));
  console.error(`descartadas ${fora}; validação sintética: ${(100 * erro / V.length).toFixed(1)}% das frases com algum erro; pesos não nulos ${pesos.filter(Boolean).length}`);
}
