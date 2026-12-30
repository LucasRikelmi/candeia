// Separador por regras de um endereço numa linha só. É a referência que um modelo precisa superar.
// Só devolve campos; nunca coordenada.
import { normalizeBase, TIPOS_VIA, TIPOS_RODOVIA, SIGLAS_UF } from "../../src/index.js";

// Ponto de referência não ajuda a achar a rua e atrapalha o bairro.
const RE_REFERENCIA = /\b(?:perto|proximo|próximo|pr[oó]x|ao lado|em frente|na frente|atr[aá]s|depois|antes|vizinho|esquina com)\s+(?:d[aeo]s?|[aà]o?s?)\s+/i;
const UFS = new Set(SIGLAS_UF);
const TIPO_ABREV = new Set(["r", "av", "al", "tv", "trav", "rod", "est", "estr", "pca", "pc", "br", "lad", "vc"]);
const TIPO_FORTE = new Set(["rua", "avenida", "alameda", "travessa", "praca", "rodovia", "estrada", "viela", "beco", "ladeira", "largo"]);
const RE_CEP = /\b(\d{2})\.?(\d{3})-?(\d{3})\b/;
const ROTULO = new Set(["sala", "sl", "apto", "ap", "apartamento", "bloco", "bl", "quadra", "qd", "qda", "q", "lote", "lt", "l", "loja", "lj",
  "casa", "cs", "andar", "box", "galpao", "km", "conjunto", "conj", "cj", "modulo", "torre", "edificio", "ed"]);
const SOLTO = new Set(["terreo", "fundos", "frente", "sobrado", "sobreloja", "esquina", "parte", "anexo"]);
const ehNum = (t) => /^\d{1,6}[a-z]?$/.test(t || "");
const ehSn = (t) => t === "sn" || t === "s/n";
const ehTipo = (t, prox) => TIPOS_VIA.has(t) || TIPO_ABREV.has(t) || (TIPOS_RODOVIA.has(t) && /^\d{2,3}$/.test(prox || ""));

// lista: [{ cod, nome, uf, tamanho }]. tamanho desempata homônimos quando o texto não traz a UF.
export function prepararCidades(lista) {
  const porNome = new Map();
  for (const c of lista) {
    const k = normalizeBase(c.nome).replace(/[-/]/g, " ").replace(/\s+/g, " ");
    if (!porNome.has(k)) porNome.set(k, []);
    porNome.get(k).push(c);
  }
  for (const l of porNome.values()) l.sort((a, b) => b.tamanho - a.tamanho);
  const porTamanho = new Map(); // nº de palavras → nomes, para a busca com erro de digitação
  for (const k of porNome.keys()) { const n = k.split(" ").length; if (!porTamanho.has(n)) porTamanho.set(n, []); porTamanho.get(n).push(k); }
  return { porNome, porTamanho, max: Math.max(...porTamanho.keys()) };
}

// Distância com troca de letras vizinhas; para cedo quando passa de `lim`.
export function distancia(a, b, lim) {
  if (Math.abs(a.length - b.length) > lim) return lim + 1;
  let p2 = null, p1 = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const c = [i]; let min = i;
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(p1[j] + 1, c[j - 1] + 1, p1[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, p2[j - 2] + 1);
      c[j] = d; if (d < min) min = d;
    }
    if (min > lim) return lim + 1;
    p2 = p1; p1 = c;
  }
  return p1[b.length];
}

// Texto → tokens normalizados; `b` marca que havia vírgula, ponto e vírgula, "|" ou " - " antes.
function tokenizar(texto) {
  const out = [];
  const solto = texto.replace(/(\p{L}{3,})(\d)/gu, "$1 $2").replace(/(\d)(\p{L}{2,})/gu, "$1 $2"); // "flores123centro"
  for (const [i, seg] of solto.replace(/s\s*\/\s*n\b[ºo°]?/gi, " sn ").replace(/\/(?=\s*[a-z]{2}\b)/gi, ", ").split(/[,;|]|\s-\s|\s–\s/).entries()) {
    normalizeBase(seg.replace(/n[º°]\s*(?=\d)/gi, " ")).replace(/[/-]/g, " ").split(" ").filter(Boolean).forEach((t, j) => out.push({ t, b: i > 0 && j === 0 }));
  }
  return out;
}

// Cidades possíveis no texto, da melhor para a pior: { ini, fim, cods }.
function acharCidade(tk, cid) {
  const n = tk.length, palavras = tk.map((x) => x.t), achados = [];
  const ufEm = (i) => (UFS.has(palavras[i]) ? palavras[i].toUpperCase() : null);
  for (let i = 0; i < n; i++) for (let k = Math.min(cid.max, n - i); k >= 1; k--) {
    const lista = cid.porNome.get(palavras.slice(i, i + k).join(" "));
    if (!lista) continue;
    const uf = ufEm(i + k);
    const noUf = uf ? lista.filter((c) => c.uf === uf) : lista;
    if (!noUf.length) continue;
    const fim = i + k + (uf ? 1 : 0);
    const antes = palavras[i - 1], livre = !(TIPO_FORTE.has(antes) || ["da", "do", "de", "dos", "das"].includes(antes));
    const nota = (uf ? 4 : 0) + (fim === n ? 3 : 0) + (i === 0 && (uf || tk[i + k]?.b) ? 2 : 0) + (tk[i].b ? 1 : 0) +
      (antes === "cidade" ? 4 : antes === "em" ? 2.5 : 0) + k * 0.1 - (livre ? 0 : 1);
    achados.push({ ini: i, fim, nota, cods: noUf });
  }
  achados.sort((a, b) => b.nota - a.nota);
  const exato = achados[0];
  if (exato && (exato.nota >= 4 || (exato.nota >= 3 && exato.ini === 0))) return exato;
  // Erro de digitação no fim do texto (antes da UF). Um nome mais comprido e quase igual ganha de um
  // nome exato que é só o pedaço final dele ("bwlo horizonte" é Belo Horizonte, não Horizonte).
  const uf = ufEm(n - 1), f = uf ? n - 1 : n, tam = (c) => Math.log10(1 + c.tamanho);
  let melhor = null;
  for (let k = 1; k <= Math.min(cid.max, f); k++) {
    const alvo = palavras.slice(f - k, f).join(" ");
    if (alvo.length < 4) continue;
    const lim = alvo.length < 7 ? 1 : 2;
    for (const w of [k, k + 1, k - 1]) for (const nome of cid.porTamanho.get(w) || []) {
      const lista = uf ? cid.porNome.get(nome).filter((c) => c.uf === uf) : cid.porNome.get(nome);
      if (!lista.length) continue;
      const d = distancia(alvo, nome, lim);
      if (d > lim) continue;
      const nota = k * 0.9 - d + tam(lista[0]) * 0.2;
      if (!melhor || nota > melhor.nota) melhor = { ini: f - k, fim: n, k, nota, cods: lista };
    }
  }
  if (exato && exato.nota >= 2.5 && !(exato.fim === n && melhor && melhor.ini < exato.ini)) return exato;
  return melhor || exato || null;
}

export function separar(texto, { cidades = null } = {}) {
  let cep = "";
  let t = String(texto).replace(/\bcep\b:?/gi, " ").replace(RE_CEP, (_, a, b, c) => { cep = a + b + c; return " , "; });
  let tk = limparRotulos(tokenizar(t)), cods = [];
  if (cidades) {
    const c = acharCidade(tk, cidades);
    if (c) {
      cods = c.cods;
      tk = [...tk.slice(0, c.ini), ...tk.slice(c.fim).map((x, i) => (i === 0 ? { ...x, b: true } : x))];
    }
  }
  while (tk.length > 1 && ["em", "na", "no", "cidade"].includes(tk.at(-1).t)) tk.pop();
  // Onde a rua começa: tipo de via no começo ou depois de vírgula; senão, o primeiro tipo do texto.
  const ehInicio = (x, i) => TIPO_FORTE.has(x.t) || (TIPO_ABREV.has(x.t) && tk[i + 1] && !tk[i + 1].b);
  let ini = tk.findIndex((x, i) => (i === 0 || x.b) && ehInicio(x, i));
  if (ini < 0) ini = tk.findIndex(ehInicio);
  if (ini < 0) ini = 0;
  const antes = tk.slice(0, ini);
  const corpo = tk.slice(ini);
  const iNum = acharNumero(corpo);
  let rua, num = "", resto;
  if (iNum >= 0) {
    rua = corpo.slice(0, iNum); num = corpo[iNum].t; resto = corpo.slice(iNum + 1);
  } else {
    let f = corpo.findIndex((x, i) => i > 0 && (x.b || (ROTULO.has(x.t) && i > 1 && /^\d/.test(corpo[i + 1]?.t || ""))));
    if (f < 0) f = corpo.length;
    rua = corpo.slice(0, f); resto = corpo.slice(f);
  }
  const { compl, bairro } = separarResto(resto);
  const p = (l) => l.map((x) => x.t).join(" ");
  const ruaT = p(rua.filter((x) => x.t !== "n" || rua.length < 3));
  return { cods, cep, rua: ruaT, num, compl, bairro: bairro || p(antes), endereco: montarEndereco(ruaT, num, compl),
    corpo, iNum, antes: p(antes) };
}
// "numero 125" e "bairro Centro" viram separador; a referência ("perto da igreja", "ao lado do posto
// de saúde") sai com o substantivo dela. Roda antes da busca da cidade: há município chamado Ponte.
function limparRotulos(tk) {
  const out = [];
  let marca = false;
  for (let i = 0; i < tk.length; i++) {
    const { t, b } = tk[i], prox = tk[i + 1]?.t || "";
    const rotulo = t === "bairro" && prox !== "alto" && prox !== "novo" && i > 0 ||
      (["numero", "num", "nr"].includes(t) || (t === "n" && i > 1)) && /^\d/.test(prox);
    if (rotulo) {
      if (t === "bairro" && ["no", "do"].includes(out.at(-1)?.t)) out.pop();
      marca = true; continue;
    }
    const m = i > 0 && RE_REFERENCIA.exec(tk.slice(i, i + 5).map((x) => x.t).join(" ") + " ");
    if (m && m.index === 0) {
      i += m[0].trim().split(" ").length; // cai no substantivo; o for avança para depois dele
      if (tk[i + 1]?.t === "de" && !tk[i + 1].b) i += 2;
      marca = true; continue;
    }
    out.push({ t, b: b || marca }); marca = false;
  }
  return out;
}
export const montarEndereco = (rua, num, compl) => rua + (num || compl ? ", " + [num === "sn" ? "S/N" : num, compl].filter(Boolean).join(" ") : "");

export function acharNumero(c) {
  const minimo = ehTipo(c[0]?.t, c[1]?.t) ? 2 : 1;
  const virgula = c.findIndex((x, i) => i >= 1 && x.b && (ehNum(x.t) || ehSn(x.t)));
  if (virgula >= 0) return virgula;
  for (let i = minimo; i < c.length; i++) {
    const { t } = c[i], prox = c[i + 1];
    if (ehSn(t)) return i;
    if (!ehNum(t)) continue;
    if (ROTULO.has(c[i - 1].t) || TIPOS_RODOVIA.has(c[i - 1].t) && /^\d{2,3}$/.test(t)) continue;
    if (prox && !prox.b && (prox.t === "de" || prox.t === "km")) continue;      // "15 de novembro"
    if (prox && ehNum(prox.t) && !ROTULO.has(t)) continue;                       // "t 63 1200": 63 é do nome
    return i;
  }
  return -1;
}

export function separarResto(resto) {
  const compl = [], bairro = [];
  let i = 0;
  while (i < resto.length) {
    const { t } = resto[i], prox = resto[i + 1]?.t || "";
    if (ROTULO.has(t) && /^(\d+[a-z]?|[a-z]\d*)$/.test(prox) && !(t === "conjunto" && /^[a-z]{2,}/.test(prox))) { compl.push(t, prox); i += 2; }
    else if (SOLTO.has(t) && !bairro.length) { compl.push(t); i++; }
    else if ((/^\d/.test(t) || /^[a-z]$/.test(t)) && !bairro.length) { compl.push(t); i++; }
    else { bairro.push(resto[i]); i++; }
  }
  // Com vírgulas, o bairro é o último trecho; o que vem antes é complemento.
  const ult = bairro.findLastIndex((x) => x.b);
  const b = ult > 0 ? bairro.slice(ult) : bairro;
  if (ult > 0) compl.push(...bairro.slice(0, ult).map((x) => x.t));
  return { compl: compl.join(" "), bairro: b.map((x) => x.t).join(" ") };
}

// Regras + índice: propõe cortes possíveis entre rua e bairro e fica com o que o motor confirma.
// Usa só a API pública; não lê a coordenada para decidir.
export async function geocodificarLinha(geo, texto, { cidades = null, municipio = null, maxCortes = 8 } = {}) {
  const s = separar(texto, { cidades });
  const cods = municipio ? [municipio] : s.cods.slice(0, 3).map((c) => c.cod);
  let melhor = null;
  const c = s.corpo, p = (l) => l.map((x) => x.t).join(" ");
  const hip = [{ rua: s.rua, num: s.num, compl: s.compl, bairro: s.bairro, base: true }];
  const minimo = ehTipo(c[0]?.t, c[1]?.t) ? 2 : 1;
  const fimRua = s.iNum >= 0 ? s.iNum : c.length;
  if (s.iNum < 0) {
    for (let k = Math.min(fimRua, minimo + maxCortes); k >= minimo; k--) {
      const r = separarResto(c.slice(k));
      hip.push({ rua: p(c.slice(0, k)), num: "", compl: r.compl, bairro: r.bairro || s.antes });
    }
  } else {
    // O número pode ser do nome da rua, e outro número adiante pode ser a porta.
    for (let k = minimo; k < c.length; k++) {
      if (k === s.iNum || !(ehNum(c[k].t) || ehSn(c[k].t)) || ROTULO.has(c[k - 1].t)) continue;
      const r = separarResto(c.slice(k + 1));
      hip.push({ rua: p(c.slice(0, k)), num: c[k].t, compl: r.compl, bairro: r.bairro || s.antes });
    }
    const r = separarResto(c.slice(s.iNum + 1));
    hip.push({ rua: p(c.slice(0, s.iNum + 1)), num: "", compl: r.compl, bairro: r.bairro || s.antes });
  }
  for (const [iC, municipio] of cods.entries()) for (const h of hip) {
    if (!h.rua) continue;
    const r = await geo.geocodificar(montarEndereco(h.rua, h.num, h.compl), { municipio, bairro: h.bairro, cep: s.cep });
    const nota = (r.viaScore || 0) + (r.bairroMatch ? 0.12 : 0) + (r.metodo === "numero" ? 0.1 : 0) + (r.cepMatch ? 0.08 : 0) +
      Math.min(h.rua.split(" ").length, 8) * 0.01 + (h.base ? 0.03 : 0) - iC * 0.02;
    if (!melhor || nota > melhor.nota) melhor = { nota, r, h, municipio };
  }
  return { ...s, ...(melhor?.h || {}), cod: melhor?.municipio ?? null, resultado: melhor?.r ?? null };
}
