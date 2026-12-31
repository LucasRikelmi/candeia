// Lê endereço em frase comum ("moro na rua 8, número 120, perto da igreja, lá em Goiânia") com um
// rotulador de palavras pequeno: soma de pesos de uma tabela e Viterbi, em JavaScript puro.
//
// O modelo só diz que palavras são rua, número, complemento, bairro, cidade e UF. Ele não conhece
// endereço nenhum e não devolve coordenada: quem acha a rua e as opções é o índice (ver opcoes.js).
import { normalizeBase, TIPOS_VIA, SIGLAS_UF } from "./normalizar.js";
import { separarLinha, geocodificarLinha, LINHA_MAX, MAX_HOMONIMOS } from "./linha.js";
import { listarOpcoes } from "./opcoes.js";
import { acharEsquina } from "./esquina.js";

export const ROTULOS = ["O", "R", "N", "K", "B", "C", "U"]; // fora, rua, número, complemento, bairro, cidade, UF
const L = ROTULOS.length;
const UFS = new Set(SIGLAS_UF);
const ESTADOS = new Map(Object.entries({ acre: "ac", alagoas: "al", amazonas: "am", amapa: "ap", bahia: "ba", ceara: "ce", "distrito federal": "df",
  "espirito santo": "es", goias: "go", maranhao: "ma", "minas gerais": "mg", minas: "mg", "mato grosso do sul": "ms", "mato grosso": "mt", para: "pa",
  paraiba: "pb", pernambuco: "pe", piaui: "pi", parana: "pr", "rio de janeiro": "rj", "rio grande do norte": "rn", rondonia: "ro", roraima: "rr",
  "rio grande do sul": "rs", "santa catarina": "sc", sergipe: "se", "sao paulo": "sp", tocantins: "to" }));
const APELIDOS = new Map(Object.entries({ floripa: "florianopolis", sampa: "sao paulo", bh: "belo horizonte", beaga: "belo horizonte",
  poa: "porto alegre", jampa: "joao pessoa", bsb: "brasilia", "sao luis do maranhao": "sao luis" }));
const ABREV_TIPO = new Set(["r", "av", "tv", "al", "rod", "est", "pca", "trav", "br"]);
const TIPO_CLARO = new Set(["rua", "avenida", "travessa", "alameda", "praca", "rodovia", "estrada", "viela", "beco", "ladeira", "largo"]);

const ENCHIMENTO = /^(?:la|aqui|ali|ca|ai)$/; // "lá em Goiânia": não é bairro

// Texto → { t: palavras, p: pontuação antes de cada uma, cep }.
export function palavras(texto) {
  let cep = "";
  const s = String(texto ?? "").slice(0, LINHA_MAX).replace(/\b(\d{2})\.?(\d{3})-?(\d{3})\b/, (_, a, b, c) => { cep = a + b + c; return " ; "; })
    .replace(/\bs\s*\/\s*n\b[ºo°]?/gi, " sn ").replace(/(^|[^\d.,])(\d{1,3})\.(\d{3})(?![\d.])/g, "$1$2$3")
    .replace(/(\p{L}{3,})(\d)/gu, "$1 $2").replace(/(\d)(\p{L}{3,})/gu, "$1 $2").replace(/\bn[º°]/gi, " n ").replace(/(\d)[ºª°]/g, "$1");
  const t = [], p = [];
  let pont = "^";
  for (const m of s.matchAll(/[\p{L}\p{M}\d]+|[,;:.?!|()/-]|\s-\s/gu)) {
    const x = normalizeBase(m[0]);
    if (x && x !== "-" && x !== "/") { t.push(x); p.push(pont); pont = ""; } else pont = /[/-]/.test(m[0]) && !pont ? "-" : pont || ",";
  }
  return { t, p, cep };
}

const forma = (x) => (/^\d+$/.test(x) ? "9".repeat(Math.min(x.length, 5)) : /\d/.test(x) ? "a9" : x.length === 1 ? "x" : "a");
function hash(s, mascara) { // FNV-1a
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h ^ (h >>> 15)) & mascara;
}

// Pistas de cada palavra. `municipios` (de prepararMunicipios) marca nomes que são de município.
export function pistas({ t, p }, municipios, mascara) {
  const n = t.length, cid = new Array(n).fill(""), est = new Array(n).fill("");
  for (let i = 0; i < n; i++) {
    for (let k = Math.min(municipios?.max || 0, n - i); k >= 1; k--) {
      const nome = t.slice(i, i + k).join(" ");
      if (!municipios.porNome.has(nome) && !APELIDOS.has(nome)) continue;
      for (let j = i; j < i + k; j++) if (!cid[j]) cid[j] = (j === i ? "B" : "I") + Math.min(k, 3) + (i + k === n ? "F" : "");
      break;
    }
    for (let k = Math.min(4, n - i); k >= 1; k--) if (ESTADOS.has(t.slice(i, i + k).join(" "))) { for (let j = i; j < i + k; j++) est[j] ||= "e" + k; break; }
    if (UFS.has(t[i]) && !est[i]) est[i] = i === n - 1 ? "UF" : "u";
  }
  const w = (i) => (i < 0 ? "<" : i >= n ? ">" : /^\d+$/.test(t[i]) ? forma(t[i]) : t[i]);
  const tipo = (i) => (i >= 0 && i < n ? (TIPO_CLARO.has(t[i]) ? "T" : ABREV_TIPO.has(t[i]) ? "t" : TIPOS_VIA.has(t[i]) ? "v" : "") : "");
  let desdeTipo = 9, desdePont = 0;
  return t.map((x, i) => {
    desdeTipo = tipo(i) === "T" || tipo(i) === "t" ? 0 : Math.min(desdeTipo + 1, 9);
    desdePont = p[i] ? 0 : Math.min(desdePont + 1, 6);
    const pp = p[i] ? "|" : "", pn = i + 1 < n && p[i + 1] ? "|" : i + 1 === n ? "$" : "", f = forma(x), pt = p[i + 1] || "";
    const l = ["0" + w(i), "f" + f + pp + pn, "-" + w(i - 1) + pp, "+" + w(i + 1) + pn, "=" + w(i - 2) + " " + w(i - 1), "#" + w(i + 1) + " " + w(i + 2),
      "a" + w(i - 1) + pp + w(i), "d" + w(i) + pn + w(i + 1), "s" + x.slice(-3), "p" + x.slice(0, 3), "c" + cid[i] + pp + pn, "e" + est[i] + pp,
      "C" + cid[i] + w(i - 1), "D" + cid[i] + (est[i + 1] || "") + (cid[i + 1] || "-"), "T" + desdeTipo + f, "P" + desdePont + pp + tipo(i), "Q" + tipo(i - 1) + tipo(i) + tipo(i + 1),
      "F" + Math.min(n - 1 - i, 3) + cid[i] + est[i], "I" + Math.min(i, 3) + f, "g" + forma(t[i - 1] || "") + f + forma(t[i + 1] || ""), "-2" + w(i - 2), "+2" + w(i + 2), "v" + pt + f];
    return l.map((s) => hash(s, mascara) * L);
  });
}

// modelo: { mascara, pesos: Int8Array | Float32Array, trans: (L+1)×L }. Devolve as `k` melhores leituras,
// da mais provável para a menos: [{ r: [rótulo de cada palavra], nota }].
export function leituras(fs, { pesos, trans }, k = 1) {
  const n = fs.length, passos = [];
  if (!n) return [];
  let ant = null; // ant[r] = [[nota, r anterior, posição na lista dele], ...] em ordem decrescente
  for (let i = 0; i < n; i++) {
    const atual = [];
    for (let r = 0; r < L; r++) {
      let e = 0;
      for (const b of fs[i]) e += pesos[b + r];
      if (!i) { atual.push([[e + trans[L * L + r], -1, 0]]); continue; }
      const l = [];
      for (let q = 0; q < L; q++) for (let j = 0; j < ant[q].length; j++) {
        const v = ant[q][j][0] + trans[q * L + r] + e;
        if (l.length < k || v > l[l.length - 1][0]) { l.push([v, q, j]); l.sort((a, b) => b[0] - a[0]); if (l.length > k) l.pop(); }
      }
      atual.push(l);
    }
    passos.push(atual); ant = atual;
  }
  return ant.flatMap((l, r) => l.map((x, j) => [x[0], r, j])).sort((a, b) => b[0] - a[0]).slice(0, k).map(([nota, r, j]) => {
    const out = new Array(n);
    for (let i = n - 1; i >= 0; i--) { out[i] = r; [, r, j] = passos[i][r][j]; }
    return { r: out, nota };
  });
}
export const rotular = (fs, modelo) => leituras(fs, modelo)[0]?.r ?? [];

// Pesos publicados como texto base64 (ver bench/linguagem_natural/treinar.mjs).
export function carregarModelo({ mascara, escala, trans, pesos }) {
  const b = atob(pesos), a = new Int8Array(b.length);
  for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
  return { mascara, escala, trans, pesos: a };
}

const LIGACAO = new Set(["da", "de", "do", "das", "dos"]);
const temNome = (rua) => rua.split(" ").some((x) => !TIPOS_VIA.has(x) && !ABREV_TIPO.has(x) && !LIGACAO.has(x));

function campos(s, r, municipios) {
  const trechos = {};
  for (let i = 0; i < r.length;) {
    let j = i;
    while (j < r.length && r[j] === r[i]) j++;
    (trechos[ROTULOS[r[i]]] ??= []).push(s.t.slice(i, j));
    i = j;
  }
  // Trechos repetidos do mesmo rótulo: vale o mais longo (o primeiro, no empate).
  const um = (k) => (trechos[k] || []).reduce((a, b) => (b.length > a.length ? b : a), []).join(" ");
  const complemento = (trechos.K || []).map((x) => x.join(" ")).join(" ");
  let numero = (trechos.N || [[]])[0].filter((x) => /^\d/.test(x) || x === "sn").join(" ");
  if (!numero && /\bsem numero\b/.test(s.t.join(" "))) numero = "sn";
  const cidade = APELIDOS.get(um("C")) || um("C"), ufEscrita = um("U"), uf = ESTADOS.get(ufEscrita) || (UFS.has(ufEscrita) ? ufEscrita : "");
  const c = municipios && cidade ? separarLinha(`${cidade}${uf ? " " + uf : ""}`, { municipios }) : null;
  const bairro = um("B"), rua = um("R");
  // Cidade logo depois da rua, sem número, pontuação nem "em" entre as duas: pode ser o fim do nome ("Rua das
  // Flores", "Avenida Belo Horizonte"). `inteira` é o nome com ela.
  let inteira = null;
  if (cidade && !uf) {
    const alvo = um("C").split(" ").length, fim = r.findIndex((k, i) => ROTULOS[k] === "C" && r.slice(i, i + alvo).every((x) => x === k) && s.t.slice(i, i + alvo).join(" ") === um("C"));
    let i = fim;
    while (i > 0 && !s.p[i] && !PARA.has(s.t[i - 1]) && ROTULOS[r[i - 1]] !== "N") i--;
    const ini = r.findIndex((k, q) => q >= i && q < fim && ROTULOS[k] === "R");
    if (ini >= 0) inteira = s.t.slice(ini, fim + alvo).join(" ");
  }
  if (inteira && !temNome(rua)) return { rua: inteira, numero, complemento, bairro: "", cidade: "", uf, cep: s.cep, municipios: [], evidenciaMunicipio: null, inteira: null };
  return { rua, numero, complemento, bairro: ENCHIMENTO.test(bairro) ? "" : bairro, cidade, uf, cep: s.cep,
    municipios: c ? c.municipios : [], evidenciaMunicipio: c ? c.evidenciaMunicipio : null, inteira };
}

// Frase → campos, da leitura mais provável. Com `k` > 1, as k leituras distintas em `leituras`.
export function interpretar(texto, modelo, { municipios = null, k = 1 } = {}) {
  const s = palavras(texto), ls = leituras(pistas(s, municipios, modelo.mascara), modelo, k);
  if (!ls.length) return { rua: "", numero: "", complemento: "", bairro: "", cidade: "", uf: "", cep: s.cep, municipios: [], evidenciaMunicipio: null, leituras: [] };
  const vistos = new Set(), todas = [];
  for (const l of ls) {
    const c = campos(s, l.r, municipios), chave = [c.rua, c.numero, c.bairro, c.cidade, c.uf].join("|");
    if (!vistos.has(chave)) { vistos.add(chave); todas.push({ ...c, perda: (ls[0].nota - l.nota) / modelo.escala }); }
  }
  return { ...todas[0], leituras: todas };
}

export const LEITURAS = 12;
export const MAX_CIDADES = 3; // cidades diferentes consultadas por frase: cada uma é um download
const VIA_COLADA = 0.97; // nota da rua que confirma cidade colada no nome dela
const PESO_PERDA = 0.15, BONUS_REGRA = 0.1;

const CRUS = /[\p{L}\p{M}\d]+/gu;
const crus = (texto) => [...String(texto ?? "").matchAll(CRUS)].map((m) => ({ x: normalizeBase(m[0]), i: m.index, f: m.index + m[0].length }));
const RE_FIM = /[,;:.?!|()\n]|\s[-–]\s/;
const PARA = new Set(["em", "no", "na", "nos", "nas", "la", "aqui"]); // "... com a rua 9 em Goiânia", "... no Setor Sul"

// "rua augusta são paulo sp": onde começa o nome de município que fecha o trecho (com ou sem UF), se
// antes dele sobra nome de rua. -1 se não há. "Rua São Paulo" não perde o nome.
function cidadeNoFim(t, municipios) {
  const fins = [t.length];
  for (let k = 1; k <= 4; k++) { const u = t.slice(-k).join(" "); if (t.length > k && (ESTADOS.has(u) || (k === 1 && UFS.has(u)))) fins.push(t.length - k); }
  let ini = -1;
  for (const f of fins) for (let i = f - 1; i > 0 && f - i <= (municipios?.max || 0); i--) {
    const nome = t.slice(i, f).join(" ");
    if ((municipios.porNome.has(nome) || APELIDOS.has(nome)) && t.slice(0, i).some((x) => !TIPOS_VIA.has(x) && !ABREV_TIPO.has(x)) && (ini < 0 || i < ini)) ini = i;
  }
  return ini;
}

// Texto depois de "esquina com" → { rua, resto }: a segunda rua vai até a pontuação, até "em"/"no" ou
// até onde o modelo já lê bairro ou cidade. Sem vírgula antes da cidade o modelo pode errar esse limite, e
// por isso sai também o corte pelo nome de município. Devolve os cortes na ordem em que devem ser tentados.
function cortesDaOutraRua(depois, modelo, municipios) {
  // "Av. Dr. Albeny": ponto de abreviatura não encerra o nome.
  const pont = RE_FIM.exec(depois.replace(/(?<![\p{L}\d])(\p{L}{1,4})\./gu, "$1 ")), ate = pont ? pont.index : depois.length;
  const t = crus(depois.slice(0, ate)), s = palavras(depois.slice(0, ate));
  let n = t.findIndex((w, i) => i > 0 && PARA.has(w.x));
  if (n < 0) n = t.length;
  if (s.t.length === t.length) {
    const r = rotular(pistas(palavras(depois), municipios, modelo.mascara), modelo).slice(0, t.length).map((k) => ROTULOS[k]);
    const j = r.findIndex((k, i) => i > 0 && (("BCU".includes(k) && k !== r[0]) ||
      ("NK".includes(k) && r[i - 1] === "R" && (s.t[i] === "sn" || (/^[a-z]{4,}$/.test(s.t[i - 1]) && !TIPOS_VIA.has(s.t[i - 1])))))); // "Linha 21" é nome
    if (j > 0) n = Math.min(n, j);
  }
  const c = cidadeNoFim(t.map((w) => w.x), municipios), cortes = [n];
  if (c > 0 && c !== n) cortes.push(c);
  return cortes.filter(Boolean).map((k) => ({ rua: depois.slice(0, t[k - 1].f).trim(), resto: depois.slice(t[k - 1].f) }));
}

const REFERENCIA = "(?:(?:bem|logo|quase|ali|fica)\\s+)*(?:(?:perto|pr[oó]xim[oa]s?|prox\\.?|ao lado|do lado|(?:em|na) frente|defronte|vizinh[oa])\\s+(?:d[aeo]s?|[aà]o?s?)|(?:atr[aá]s|antes|depois|em cima|ao fundo|nos fundos)\\s+d[aeo]s?)\\s+";
// Trechos de ponto de referência ("perto do hospital"), como foram escritos. Param na pontuação ou
// onde começa um campo que foi usado (rua, bairro que conferiu, cidade).
function referencias(texto, c) {
  const s = String(texto ?? ""), usados = [c.rua, c.bairro, c.cidade].map((v) => crus(v).map((w) => w.x)).filter((v) => v.length), out = [];
  const re = new RegExp(`(?<![\\p{L}\\d])${REFERENCIA}`, "giu");
  for (let m; (m = re.exec(s));) {
    const pont = RE_FIM.exec(s.slice(re.lastIndex)), ate = pont ? re.lastIndex + pont.index : s.length;
    const t = crus(s.slice(re.lastIndex, ate));
    let n = Math.min(t.length, 6);
    for (let i = 0; i < n; i++) if ((i > 0 && PARA.has(t[i].x)) || usados.some((u) => u.every((w, j) => t[i + j]?.x === w))) n = i;
    while (n && /^(?:d[aeo]s?|e|n|numero|rua|avenida|av|bairro|cidade)$/.test(t[n - 1].x)) n--;
    if (n) { const fim = re.lastIndex + t[n - 1].f; out.push(s.slice(m.index, fim).trim()); re.lastIndex = fim; }
  }
  return out;
}

// Frase → opções de endereço, com `ignorado`: o que a pessoa escreveu e não entrou na busca.
//
// "Rua X esquina com rua Y" é buscado como rua X com `cruzamento`. Se as duas não se encontram no
// índice, vale a leitura sem a esquina, e ela aparece em `ignorado`.
export async function buscarEndereco(geo, texto, opcoes = {}) {
  const esq = acharEsquina(texto);
  let r = null;
  if (esq) {
    let rua = "";
    for (const corte of cortesDaOutraRua(esq.depois, opcoes.modelo, opcoes.municipios)) {
      const x = await buscar(geo, `${esq.antes}, ${corte.resto.replace(/^[\s,;:.)]+/, "")}`, corte.rua, opcoes);
      if (!r || x.opcoes[0]?.cruzamentoConfere || x._nota > r._nota) { r = x; rua = corte.rua; }
      if (r.opcoes[0]?.cruzamentoConfere) break;
    }
    if (r) {
      if (!r.opcoes[0]?.cruzamentoConfere) {
        const inteira = await buscar(geo, texto, "", opcoes);
        if (esq.fraca || inteira._nota > r._nota) r = inteira;
      }
      // A primeira rua não existe na cidade e a segunda sim: a que ficou de fora é a primeira.
      const o = r.opcoes[0], nome = (v) => crus(v).map((w) => w.x).filter((w) => !TIPOS_VIA.has(w)).join(" ");
      if (!o?.cruzamentoConfere && !esq.fraca) r.fora = o?.rua && nome(o.rua) === nome(rua) ? `esquina com ${esq.antes.trim().split(RE_FIM)[0].trim()}` : `esquina com ${rua}`;
    }
  }
  r ??= await buscar(geo, texto, "", opcoes);
  const { _nota, fora, ...saida } = r;
  const ignorado = referencias(texto, { ...saida.campos, bairro: saida.opcoes[0]?.bairroConfere ? saida.campos.bairro : "" });
  if (fora) ignorado.unshift(fora);
  return { ...saida, ignorado };
}

// As regras de linha.js e o modelo propõem leituras e o índice confirma:
// ganha a que acha a cidade, a rua e o bairro escritos. As regras acertam mais no endereço escrito do
// jeito comum, o modelo na frase corrida. `municipio` (código do IBGE) vale para texto sem cidade.
async function buscar(geo, texto, cruzamento, { modelo, municipios, municipio = null, max } = {}) {
  const lidas = interpretar(texto, modelo, { municipios, k: LEITURAS }).leituras, dado = municipio != null ? String(municipio) : null;
  const g = await geocodificarLinha(geo, texto, { municipios, municipio: dado }), abertas = new Set(g.municipios.slice(0, MAX_HOMONIMOS));
  const candidatas = [];
  if (g.municipioConfirmado) {
    const cods = dado || g.evidenciaMunicipio === "uf" ? [g.municipio] : [g.municipio, ...g.municipios.filter((x) => x !== g.municipio)].slice(0, MAX_CIDADES);
    candidatas.push({ rua: g.rua, numero: g.numero, complemento: g.complemento, bairro: ENCHIMENTO.test(g.bairro || "") ? "" : g.bairro, cep: g.cep, municipios: cods, evidenciaMunicipio: g.evidenciaMunicipio, perda: 0, regra: true });
  }
  for (const c of lidas) {
    if (c.rua && c.municipios.length && !(dado && c.evidenciaMunicipio !== "uf")) candidatas.push({ ...c, municipios: c.municipios.slice(0, c.uf ? 2 : MAX_CIDADES) });
    // Quem chama já sabe a cidade: nome de município sem UF no texto costuma ser bairro.
    else if (c.rua && dado) candidatas.push({ ...c, bairro: c.bairro || c.cidade, cidade: "", municipios: [dado], evidenciaMunicipio: "informado" });
  }
  const primeira = candidatas.find((c) => c.evidenciaMunicipio === "uf") || candidatas.find((c) => !c.regra);
  let melhor = null;
  const fora = new Set(g.foraDoIndice);
  for (const c of candidatas) {
    const novas = c.municipios.filter((x) => !abertas.has(x));
    if (novas.length && abertas.size && abertas.size + novas.length > MAX_CIDADES + 2) continue;
    novas.forEach((x) => abertas.add(x));
    const r = await listarOpcoes(geo, { ...c, cruzamento }, { municipios: c.municipios, max }), o = r.opcoes[0];
    r.foraDoIndice.forEach((x) => fora.add(x));
    // A leitura mais provável leva só a cidade que o índice não tem: outra leitura acharia a cidade errada.
    if (c === primeira && r.foraDoIndice.length === c.municipios.length) { melhor = { nota: 0, c, r }; break; }
    const nota = ({ uf: 0.6, informado: 0.6, nome: 0.4 }[c.evidenciaMunicipio] || 0) + (c.regra ? BONUS_REGRA : 0) - c.perda * PESO_PERDA +
      (o ? o.viaScore + (o.bairroConfere ? 0.3 : c.bairro ? -0.1 : 0) + (o.numeroConfere ? 0.1 : 0) + (o.cepConfere ? 0.1 : 0) + (o.cruzamentoConfere ? 0.4 : 0) : -0.5) + (c.numero ? 0.05 : 0);
    if (!melhor || nota > melhor.nota) melhor = { nota, c, r };
  }
  const { rua = "", numero = "", complemento = "", bairro = "", cidade = "", uf = "", cep = "", municipios: cods = [] } = melhor?.c || lidas[0] || {};
  // Sem outra confirmação, cidade colada no nome da rua é palpite: as opções ficam, mas a cidade é perguntada.
  const o = melhor?.r.opcoes[0], incerta = o && !dado && melhor.c.inteira && !(o.viaScore >= VIA_COLADA || o.bairroConfere || o.cepConfere || o.cruzamentoConfere);
  if (incerta) melhor.r = { ...melhor.r, perguntar: true, falta: "cidade", opcoes: melhor.r.opcoes.map((x, i) => ({ ...x, empatada: x.empatada || !i })) };
  return { campos: { rua, numero, complemento, bairro, cidade, uf, cep, cruzamento, municipios: cods }, _nota: melhor ? melhor.nota : -Infinity, leitura: melhor ? (melhor.c.regra ? "regras" : "modelo") : null,
    ...(melhor?.r || await listarOpcoes(geo, { rua }, { municipios: [] })), foraDoIndice: [...fora] };
}
