// Esquina de duas ruas: acha o par no texto ("rua X esquina com rua Y") e o ponto onde elas se
// encontram, que é onde os pontos do índice das duas ruas mais se aproximam.
import { _haversine } from "./posicionar.js";

export const ESQUINA_M = 120;       // ruas cujos pontos não chegam a isto não se cruzam, até onde o índice mostra
export const RAIO_ESQUINA = 120;    // cobre cerca de 80% dos erros em 90 esquinas da ANP e do TSE (ajuste)
export const OUTRA_ESQUINA_M = 400; // encontros mais afastados que isto são esquinas diferentes

const TIPO = "(?:rua|r|avenida|av|travessa|trav|tv|pass|passagem|alameda|al|rodovia|rod|estrada|est|praça|praca|pça|viela|via|br|linha)\\b";
const ART = "(?:(?:a|o|as|os)\\s+)?";
const RE_DA_COM = new RegExp(`(?:\\bna\\s+)?\\b(?:esquina|esq|cruzamento|encontro)\\b\\.?\\s+(?:entre|d[aeo]s?)\\s+${ART}([^,;()|]{2,60}?)\\s+(?:com|c/|e)\\s*${ART}(?=\\S)`, "i");
const RE_MARCA = new RegExp(`(?:\\b(?:na|de)\\s+)?\\b(?:esquina|esq|cruzamento)\\b\\.?\\s*(?:com\\b|c/|d[aeo]s?\\b|/)?\\s*${ART}(?=\\S)`, "i");
const RE_COM = new RegExp(`\\s(?:com\\s+|c/\\s*)${ART}(?=${TIPO})`, "i");
const RE_COM_SOLTO = new RegExp(`\\s(?:com\\s+|c/\\s*)${ART}(?=[\\p{L}\\d])`, "iu"), RE_TIPO = new RegExp(`(?<![\\p{L}\\d])${TIPO}`, "iu");

// Texto → { antes, depois, fraca }: `depois` começa na segunda rua. null se o texto não fala em esquina.
export function acharEsquina(texto) {
  const t = String(texto ?? "");
  let m = RE_DA_COM.exec(t);
  if (m) return { antes: `${t.slice(0, m.index)} ${m[1]}`, depois: t.slice(m.index + m[0].length), fraca: false };
  m = RE_MARCA.exec(t);
  // "Linha Esquina da Sorte", "moro na esquina": sem nome de rua antes, não há par.
  if (m && (t.slice(0, m.index).match(/[\p{L}\p{M}\d]+/gu) || []).length < 2) m = null;
  m ??= RE_COM.exec(t);
  // "av 85 com t-63": sem o tipo na segunda rua, "com" pode ser outra coisa ("rua 8 com portão azul").
  // Sai marcado como `fraca`, e só vale se o índice mostrar as duas ruas se encontrando.
  const fraca = !m;
  if (!m && (m = RE_COM_SOLTO.exec(t)) && !RE_TIPO.test(t.slice(0, m.index))) m = null;
  return m ? { antes: t.slice(0, m.index).replace(/[\s,(–-]+$/, ""), depois: t.slice(m.index + m[0].length), fraca } : null;
}

// Encontros entre duas listas de pontos do índice, do mais próximo ao mais distante:
// [{ coord, metros, a, b }], com `a` e `b` os pontos de cada rua junto ao encontro.
export function encontros(pontosA, pontosB, limite = ESQUINA_M) {
  const g = 0.0015, grade = new Map(), pares = [];
  for (const p of pontosB) {
    const k = Math.floor(p.la / g) + "," + Math.floor(p.lo / g);
    if (!grade.has(k)) grade.set(k, []);
    grade.get(k).push(p);
  }
  for (const a of pontosA) {
    const i = Math.floor(a.la / g), j = Math.floor(a.lo / g);
    let m = null;
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (const b of grade.get(i + x + "," + (j + y)) || []) {
      const d = _haversine(a.la, a.lo, b.la, b.lo);
      if (d <= limite && (!m || d < m.metros)) m = { metros: d, a, b, coord: { lat: (a.la + b.la) / 2, lon: (a.lo + b.lo) / 2 } };
    }
    if (m) pares.push(m);
  }
  pares.sort((x, y) => x.metros - y.metros);
  const out = [];
  for (const p of pares) if (!out.some((o) => _haversine(o.coord.lat, o.coord.lon, p.coord.lat, p.coord.lon) <= OUTRA_ESQUINA_M)) out.push(p);
  return out;
}
