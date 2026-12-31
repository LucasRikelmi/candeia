// Endereço inteiro digitado numa linha só: separa rua, número, complemento, bairro, cidade e CEP por
// regras e deixa o índice confirmar o corte. Módulo opcional: usa o geocodificador pela API pública e
// não muda o motor. Só separa campos; a coordenada vem sempre do motor. Medição em docs/LINHA_UNICA.md.
//
//   const municipios = prepararMunicipios(lista); // [{ cod, nome, uf }], os 5.570 ou só os seus
//   const r = await geocodificarLinha(geo, "rua 8 120 centro goiania go", { municipios });
import { normalizeBase, TIPOS_VIA, TIPOS_RODOVIA, SIGLAS_UF } from "./normalizar.js";

// Texto maior que isto é cortado: endereço não chega perto, e a busca da cidade cresce com o tamanho.
export const LINHA_MAX = 300;
// Homônimos sem UF no texto: quantos municípios são consultados (cada um é um download).
export const MAX_HOMONIMOS = 3;

// Ponto de referência não ajuda a achar a rua e atrapalha o bairro.
const RE_REFERENCIA = /\b(?:perto|proximo|próximo|pr[oó]x|ao lado|em frente|na frente|atr[aá]s|depois|antes|vizinho|esquina com)\s+(?:d[aeo]s?|[aà]o?s?)\s+/i;
const UFS = new Set(SIGLAS_UF);
const TIPO_ABREV = new Set(["r", "av", "al", "tv", "trav", "rod", "est", "estr", "pca", "pc", "br", "lad", "vc"]);
const TIPO_FORTE = new Set(["rua", "avenida", "alameda", "travessa", "praca", "rodovia", "estrada", "viela", "beco", "ladeira", "largo"]);
const RE_CEP = /\b(\d{2})\.?(\d{3})-?(\d{3})\b/;
const ROTULO = new Set(["sala", "sl", "apto", "ap", "apartamento", "bloco", "bl", "quadra", "qd", "qda", "q", "lote", "lt", "l", "loja", "lj",
  "casa", "cs", "apt", "salas", "sls", "lotes", "unid", "unidade", "letra", "gleba", "gl", "andar", "box", "galpao", "km", "conjunto", "conj", "cj", "modulo", "torre", "edificio", "ed"]);
// Tipos rurais que abrem o endereço no lugar de "rua". Ficam fora de TIPO_FORTE porque também são bairro.
const TIPO_RURAL = new Set(["sitio", "fazenda", "faz", "povoado", "pov", "localidade", "loc", "comunidade", "linha", "ramal", "corrego",
  "assentamento", "chacara", "vicinal", "travessao", "igarape"]);
const ABERTURA = new Set(["fica", "moro", "entregar", "entrega", "o", "endereco", "e", "em", "na", "no"]);
// Trecho que nunca é a rua, mesmo vindo logo antes do número.
const RE_SO_BAIRRO = /^(?:centro|sede|rural|(?:zona|area|z) (?:rural|urbana)(?: d.*)?)$/;
const SOLTO = new Set(["terreo", "fundos", "frente", "sobrado", "sobreloja", "esquina", "parte", "anexo"]);
const ehNum = (t) => /^\d{1,6}[a-z]?$/.test(t || "");
const ehSn = (t) => t === "sn" || t === "s/n";
const ehTipo = (t, prox) => TIPOS_VIA.has(t) || TIPO_ABREV.has(t) || (TIPOS_RODOVIA.has(t) && /^\d{2,3}$/.test(prox || ""));

// lista: [{ cod, nome, uf, tamanho }]. `tamanho` é opcional (população, por exemplo) e põe o maior
// primeiro entre homônimos quando o texto não traz a UF; sem ele vale a ordem da lista.
export function prepararMunicipios(lista) {
  const porNome = new Map();
  for (const c of lista) {
    const k = normalizeBase(c.nome).replace(/[-/]/g, " ").replace(/\s+/g, " ");
    if (!porNome.has(k)) porNome.set(k, []);
    porNome.get(k).push(c);
  }
  for (const l of porNome.values()) l.sort((a, b) => (b.tamanho || 0) - (a.tamanho || 0));
  const porTamanho = new Map(); // nº de palavras → nomes, para a busca com erro de digitação
  for (const k of porNome.keys()) { const n = k.split(" ").length; if (!porTamanho.has(n)) porTamanho.set(n, []); porTamanho.get(n).push(k); }
  return { porNome, porTamanho, max: Math.max(...porTamanho.keys()) };
}

// Distância com troca de letras vizinhas; para cedo quando passa de `lim`.
function distancia(a, b, lim) {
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

// Cidade no texto: { ini, fim, cods, evidencia }, ou null. `evidencia`: "uf" (nome seguido da UF),
// "nome" (só o nome) ou "aproximada" (nome com erro de digitação).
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
    achados.push({ ini: i, fim, nota, cods: noUf, evidencia: uf ? "uf" : "nome" });
  }
  achados.sort((a, b) => b.nota - a.nota);
  const exato = achados[0];
  if (exato && (exato.nota >= 4 || (exato.nota >= 3 && exato.ini === 0))) return exato;
  // Erro de digitação no fim do texto (antes da UF). Um nome mais comprido e quase igual ganha de um
  // nome exato que é só o pedaço final dele ("bwlo horizonte" é Belo Horizonte, não Horizonte).
  const uf = ufEm(n - 1), f = uf ? n - 1 : n, tam = (c) => Math.log10(1 + (c.tamanho || 0));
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
      if (!melhor || nota > melhor.nota) melhor = { ini: f - k, fim: n, k, nota, cods: lista, evidencia: "aproximada" };
    }
  }
  if (exato && exato.nota >= 2.5 && !(exato.fim === n && melhor && melhor.ini < exato.ini)) return exato;
  // Nome de município solto no meio ("Rua Goiânia 123") não é cidade.
  return melhor;
}

export function separarLinha(texto, { municipios = null } = {}) {
  let cep = "", evidencia = null;
  const t = String(texto ?? "").slice(0, LINHA_MAX).replace(/\bcep\b:?/gi, " ").replace(RE_CEP, (_, a, b, c) => { cep = a + b + c; return " , "; })
    .replace(/\([^)]*\)/g, " ")                              // "Rua P (Loteamento X), 300"
    .replace(/(^|[^\d.,])(\d{1,3})\.(\d{3})(?![\d.])/g, "$1$2$3"); // "7.522" é 7522
  let tk = limparRotulos(tokenizar(t)), cods = [];
  if (municipios) {
    const c = acharCidade(tk, municipios);
    if (c) {
      cods = c.cods; evidencia = c.evidencia;
      tk = [...tk.slice(0, c.ini), ...tk.slice(c.fim).map((x, i) => (i === 0 ? { ...x, b: true } : x))];
    }
  }
  while (tk.length > 1 && ["em", "na", "no", "cidade"].includes(tk.at(-1).t)) tk.pop();
  const ini = acharInicio(tk);
  let antes = tk.slice(0, ini);
  while (antes.length && ABERTURA.has(antes[0].t)) antes = antes.slice(1); // "fica em Centro, na rua x"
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
  return { municipios: cods.map((c) => c.cod), evidenciaMunicipio: evidencia, cep, rua: ruaT, numero: num, complemento: compl,
    bairro: (ini > 0 && corpo[0].b && p(antes)) || bairro || p(antes), endereco: montarEndereco(ruaT, num, compl), _corpo: corpo, _iNum: iNum, _antes: p(antes) };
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
const montarEndereco = (rua, num, compl) => rua + (num || compl ? ", " + [num === "sn" ? "S/N" : num, compl].filter(Boolean).join(" ") : "");

// Onde a rua começa: tipo de via no começo ou depois de vírgula; senão, o trecho logo antes de
// ", 123" ou ", s/n"; senão, o primeiro tipo no meio do texto ("centro rua x", "moro na rua x").
function acharInicio(tk) {
  const ehInicio = (x, i) => TIPO_FORTE.has(x.t) || (TIPO_ABREV.has(x.t) && tk[i + 1] && !tk[i + 1].b);
  const tipoClaro = (x) => TIPO_FORTE.has(x.t) || x.t === "r" || x.t === "av";
  let ini = tk.findIndex((x, i) => (i === 0 || x.b) && ehInicio(x, i));
  if (ini >= 0) return ini;
  const num = tk.findIndex((x, i) => i > 0 && x.b && (ehNum(x.t) || ehSn(x.t)));
  if (num > 0) {
    let fim = num;
    while (fim > 0) {
      let k = fim - 1;
      while (k > 0 && !tk[k].b) k--;
      if (!RE_SO_BAIRRO.test(tk.slice(k, fim).map((x) => x.t).join(" "))) {
        const dentro = tk.findIndex((x, i) => i >= k && i < fim && tipoClaro(x)); // "na rua x, 123"
        return dentro > k && /^\d{1,2}[ao]$/.test(tk[dentro - 1].t) ? dentro - 1 : Math.max(dentro, k);
      }
      fim = k;
    }
    return 0;
  }
  ini = tk.findIndex((x, i) => (i === 0 || x.b) && TIPO_RURAL.has(x.t));
  if (ini >= 0) return ini;
  ini = tk.findIndex(ehInicio);
  if (ini > 0 && /^\d{1,2}[ao]$/.test(tk[ini - 1].t)) ini--; // "10a rua 38"
  if (ini < 0) ini = tk.findIndex((x) => TIPO_RURAL.has(x.t));
  return Math.max(ini, 0);
}

function acharNumero(c) {
  const minimo = ehTipo(c[0]?.t, c[1]?.t) ? 2 : 1;
  const virgula = c.findIndex((x, i) => i >= 1 && x.b && (ehNum(x.t) || ehSn(x.t)));
  // "s/n" escrito vale mais que um número solto antes dele ("linha 14 gleba 13 s/n").
  const sn = c.findIndex((x, i) => i >= minimo && ehSn(x.t));
  if (virgula >= 0 && (sn < 0 || virgula <= sn)) return virgula;
  if (sn >= 0) return sn;
  for (let i = minimo; i < c.length; i++) {
    const { t } = c[i], prox = c[i + 1];
    if (!ehNum(t)) continue;
    if (ROTULO.has(c[i - 1].t) || TIPOS_RODOVIA.has(c[i - 1].t) && /^\d{2,3}$/.test(t)) continue;
    if (prox && !prox.b && (prox.t === "de" || prox.t === "km")) continue;      // "15 de novembro"
    if (prox && ehNum(prox.t) && !ROTULO.has(t)) continue;                       // "t 63 1200": 63 é do nome
    return i;
  }
  return -1;
}

function separarResto(resto) {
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

// Nota da via a partir da qual a rua confirma a cidade lida do texto (GATE_EXATO do motor).
const VIA_CONFIRMA = 0.92;

// Propõe cortes possíveis entre rua, número e bairro, consulta cada um e fica com o que o índice mais
// confirma (nome da via, bairro, número, CEP). Devolve o resultado do motor em `resultado` .
//
// Muito bairro tem nome de município ("Centro, São Francisco"), então cidade lida sem UF só vale se a
// rua existir nela. Se não existir, `resultado` vem null, `municipioConfirmado` false e `municipios` traz
// os palpites: pergunte a cidade e chame de novo com `municipio`. `aceitarNaoConfirmado` desliga isso.
export async function geocodificarLinha(geo, texto, { municipios = null, municipio = null, maxCortes = 8, aceitarNaoConfirmado = false } = {}) {
  const s = separarLinha(texto, { municipios });
  const cods = municipio != null ? [String(municipio)] : s.municipios.slice(0, MAX_HOMONIMOS);
  const c = s._corpo, p = (l) => l.map((x) => x.t).join(" ");
  const hip = [{ rua: s.rua, numero: s.numero, complemento: s.complemento, bairro: s.bairro, base: true }];
  const propor = (fim, numero, ini) => {
    const r = separarResto(c.slice(ini));
    hip.push({ rua: p(c.slice(0, fim)), numero, complemento: r.compl, bairro: (s._antes && c[0].b && s._antes) || r.bairro || s._antes });
  };
  const minimo = ehTipo(c[0]?.t, c[1]?.t) ? 2 : 1;
  if (s._iNum < 0) {
    for (let k = Math.min(c.length, minimo + maxCortes); k >= minimo; k--) propor(k, "", k);
  } else if (!c[s._iNum].b && s.numero !== "sn") {
    // Sem vírgula antes, o número pode ser do nome da rua, e outro adiante pode ser a porta.
    for (let k = minimo; k < c.length; k++) {
      if (k !== s._iNum && (ehNum(c[k].t) || ehSn(c[k].t)) && !ROTULO.has(c[k - 1].t)) propor(k, c[k].t, k + 1);
    }
    propor(s._iNum + 1, "", s._iNum + 1);
  }
  let melhor = null;
  const foraDoIndice = [];
  for (const [i, cod] of cods.entries()) for (const h of hip) {
    if (!h.rua || foraDoIndice.includes(cod)) continue;
    const endereco = montarEndereco(h.rua, h.numero, h.complemento);
    let r;
    try { r = await geo.geocodificar(endereco, { municipio: cod, bairro: h.bairro, cep: s.cep }); } catch (e) {
      // Cidade lida do texto que o índice não tem: não é falha de quem chamou. A informada em `municipio` é.
      if (e?.codigo !== "municipio_fora_do_indice" || municipio != null) throw e;
      foraDoIndice.push(cod); continue;
    }
    const nota = (r.viaScore || 0) + (r.bairroMatch ? 0.12 : 0) + (r.metodo === "numero" ? 0.1 : 0) + (r.cepMatch ? 0.08 : 0) +
      Math.min(h.rua.split(" ").length, 8) * 0.01 + (h.base ? 0.03 : 0) - i * 0.02;
    if (!melhor || nota > melhor.nota) melhor = { nota, r, h, cod, endereco };
  }
  const h = melhor?.h || s;
  const confirmado = !!melhor && (municipio != null || s.evidenciaMunicipio === "uf" || (melhor.r.viaScore || 0) >= VIA_CONFIRMA);
  const vale = confirmado || aceitarNaoConfirmado;
  return {
    resultado: vale ? melhor?.r ?? null : null, municipio: vale ? melhor?.cod ?? null : null, municipioConfirmado: confirmado,
    municipios: municipio != null ? cods : s.municipios, evidenciaMunicipio: municipio != null ? "informado" : s.evidenciaMunicipio,
    endereco: melhor?.endereco ?? s.endereco, rua: h.rua, numero: h.numero, complemento: h.complemento, bairro: h.bairro, cep: s.cep, foraDoIndice,
  };
}
