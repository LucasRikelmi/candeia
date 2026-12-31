// Portado do geo_core.js V2.2 do NEXO; mudanças do Candeia marcadas com "Candeia".
import { normalizeBase, normNum, ABREV, normalizarPrefixoRodovia, TIPOS_VIA, TIPOS_RODOVIA, ehCodigoRodovia, RUIDO_COMPLEMENTO, RE_COMPL_GLUED, _RE_COM_CRUZAMENTO, extensoParaNumeral } from "./normalizar.js";
import { separarComplemento, removerComplemento } from "./grafia.js";

// ----------------------------------------------------------------------
// 2) EXTRAÇÃO DE ENTIDADES — LADO RUNTIME (endereço digitado, "sujo")
// ----------------------------------------------------------------------

// #14 — Regexes de quadra/lote: prefixo de 1 letra (q/l) exige \s+
// para evitar falso-positivo. Ex.: "nivel5" não é lote 5.
// Versões com grupo de captura (extração) e sem (limpeza).
export const _RE_QUADRA_EXT   = /\b(?:quadra\s*|qd\s*|q\s+)0*([0-9]+[a-z]?)\b/g;
export const _RE_LOTE_EXT     = /\b(?:lote\s*|lt\s*|l\s+)0*([0-9]+[a-z]?(?:-[0-9]+)?)\b/g;
export const _RE_QUADRA_CLEAN = /\b(?:quadra\s*|qd\s*|q\s+)0*[0-9]+[a-z]?\b/g;
export const _RE_LOTE_CLEAN   = /\b(?:lote\s*|lt\s*|l\s+)0*[0-9]+[a-z]?(?:-[0-9]+)?\b/g;
// Km também precisa sair do bloco antes da tokenização da via — sem isso,
// "GO-222 KM 5,5" (onde a vírgula DECIMAL confunde a detecção da 1ª vírgula
// do endereço, truncando a base ali) deixava "km 5" vazar para dentro do
// nome da via extraído (ex.: via="go 222 km 5" em vez de "go 222").
// Cobre "km 5", "km 5,5", o caso já truncado "km 5" (vírgula virou espaço)
// e "km-5"/"km -5" (hífen entre "km" e o número, ex.: "RODOVIA GO-040 KM-28").
export const _RE_KM_CLEAN = /\bkm\.?[\s-]*[0-9]+(?:[.,\s][0-9]+)?\b/gi;

// Candeia — marco quilométrico no texto cru: "KM 25,5", "KM. 09", "KM, 09", "KM-28", "KM02". A vírgula
// colada em 1 a 3 dígitos é decimal; "KM 21, 159" (com espaço) separa o número de porta.
const _RE_KM_CRU = /\bkm[.,\s-]*(\d+)(?:[.,](\d{1,3})(?!\d))?/i;

// Helper interno: extrai via normalizada de um bloco de texto já normalizado.
export function _extrairViaDeBloco(bloco) {
  let b = bloco
    .replace(_RE_QUADRA_CLEAN, " ")
    .replace(_RE_LOTE_CLEAN, " ")
    .replace(_RE_KM_CLEAN, " ")
    .replace(/\bs\s*\/?\s*n\b/g, " ")
    .replace(/\bsem numero\b/g, " ");
  _RE_QUADRA_CLEAN.lastIndex = 0;
  _RE_LOTE_CLEAN.lastIndex  = 0;
  _RE_KM_CLEAN.lastIndex    = 0;
  let tokens = b.split(/\s+/).filter(Boolean);
  tokens = tokens.filter((tok, i) => tok !== tokens[i - 1]);
  let tipo = null;
  if (tokens.length && (TIPOS_VIA.has(tokens[0]) || ehCodigoRodovia(tokens, 0))) {
    tipo = tokens[0];
    tokens = tokens.slice(1);
  }
  return { tipo, tokens };
}

// #19 — O campo bairro às vezes vem preenchido com quadra/lote em vez de nome de
// bairro de verdade (ex.: "QD 10 LT 05 SALA 2"). Comparar isso com um bairro de verdade
// nunca vai bater — mas o valor não é lixo, é quadra/lote que foi digitado
// no campo errado. geocodificar() reaproveita como sinal de desempate
// quando o próprio endereço não trouxe essa informação (ver uso).
export function _extrairQLDeBairro(bairroNorm) {
  let quadra = null, lote = null;
  bairroNorm.replace(_RE_QUADRA_EXT, (_, n) => { if (quadra == null) quadra = normNum(n); });
  _RE_QUADRA_EXT.lastIndex = 0;
  bairroNorm.replace(_RE_LOTE_EXT, (_, n) => { if (lote == null) lote = normNum(n); });
  _RE_LOTE_EXT.lastIndex = 0;
  return { quadra, lote };
}

// Captura {tipo, via, quadra, lote, casa, numero, km} de uma string de endereço livre.
export function extrairEntidades(enderecoCru) {
  // Candeia — o km é marco da rodovia, não número de porta. Sai do texto antes de tudo: a vírgula de
  // "KM 25,5" era lida como a que antecede o número (porta "5"), e a de "BR 364, KM 76, 28271"
  // escondia o número de porta de verdade. `original` fica para as leituras literais ("RODOVIA KM 44").
  const original = String(enderecoCru || "").replace(_RE_KM_CRU, (t, i, d) => (d ? t.slice(0, -d.length - 1) + "." + d : t));
  let km = null;
  const cru = original.replace(_RE_KM_CRU, (_, i, d) => { km = d ? `${i}.${d}` : i; return " "; })
    .replace(/,(?=\s*,)/g, " ");

  // 1) Número da porta — posição canônica: primeiro token após a 1ª vírgula
  let numero = null;
  const idxVirg = cru.indexOf(",");
  if (idxVirg >= 0) {
    const pos = cru.slice(idxVirg + 1).trim().split(/[\s,]+/)[0] || "";
    // Candeia — "125A"/"125-B" valem como 125 (o índice guarda só o número) e o CNEFE tem números
    // de porta com mais de 5 dígitos (medidor, matrícula), que antes eram ignorados.
    const mPos = pos.match(/^(\d{1,9})(?:-?[a-z])?$/i);
    // "MA-020, 01 KM": o que vem antes de "KM" é distância, não porta.
    if (mPos && !/^\s*\d+\s*km\b/i.test(cru.slice(idxVirg + 1))) numero = mPos[1].replace(/^0+/, "") || "0";
  }

  const numeroPos = numero;

  // 2) Base = parte pré-vírgula (ou string inteira se não houver vírgula)
  let base = normalizeBase(idxVirg >= 0 ? cru.slice(0, idxVirg) : cru);
  for (const [re, rep] of ABREV) base = base.replace(re, rep);
  const inteira = normalizarPrefixoRodovia(base);
  base = separarComplemento(inteira);
  // #16 — Guarda o bloco do cruzamento (ao invés de só descartar) para servir
  // de via alternativa em geocodificar() quando a via principal não bate em
  // nada no índice — ver extração de viaCruzamento mais abaixo. "c/" não
  // exige espaço depois (é comum "C/RUA X" colado, sem
  // espaço após a barra) — "esq"/"esquina" continuam exigindo os dois
  // lados por extenso, pra não colidir com outra palavra no meio do nome.
  let partesCruzamento = base.split(/\s+(?:c\/\s*|esq\s+|esquina\s+)/);
  // Candeia — "Estrada Esquina Borges" (RS): "esquina" logo depois do tipo é parte do nome
  // (localidade), não marcador de cruzamento. Sem via antes do marcador, não há cruzamento.
  const antes = partesCruzamento[0].trim().split(/\s+/).filter(Boolean);
  if (partesCruzamento.length > 1 && antes.length <= 1 && (!antes.length || TIPOS_VIA.has(antes[0]))) {
    partesCruzamento = [base];
  }
  base = partesCruzamento[0];
  let blocoCruzamento = partesCruzamento[1] || null;

  // "com" bruto, sem "esq"/"esquina"/"c/" — só entra se o lado direito
  // começar com um tipo de via reconhecido (ver _RE_COM_CRUZAMENTO acima).
  if (!blocoCruzamento) {
    const mCom = base.match(_RE_COM_CRUZAMENTO);
    if (mCom) {
      base = mCom[1];
      blocoCruzamento = mCom[2];
    }
  }

  if (blocoCruzamento) {
    // Sobra de "esquina COM rua X" / "esq C rua X" (duplo marcador) — sem
    // isso "com"/"c" ficava na frente do bloco e o tipo da via ("rua"/
    // "avenida"...) nunca era reconhecido por só olhar o 1º token, vazando
    // pro nome extraído (ex.: viaCruzamento="rua 07" em vez de "07", que
    // não bate com a chave limpa do CNEFE).
    const RUIDO_CRUZAMENTO = new Set(["com", "c/", "c", "esq", "esquina"]);
    let tokensCruz = blocoCruzamento.split(/\s+/).filter(Boolean);
    while (tokensCruz.length > 1 && RUIDO_CRUZAMENTO.has(tokensCruz[0])) {
      tokensCruz = tokensCruz.slice(1);
    }
    blocoCruzamento = tokensCruz.join(" ");
  }

  // 3) Quadra e lote — de qualquer ponto da string
  let full = normalizeBase(cru);
  for (const [re, rep] of ABREV) full = full.replace(re, rep);
  full = separarComplemento(normalizarPrefixoRodovia(full));

  let quadra = null;
  full.replace(_RE_QUADRA_EXT, (_, n) => { if (quadra == null) quadra = normNum(n); });
  _RE_QUADRA_EXT.lastIndex = 0;
  let lote = null;
  full.replace(_RE_LOTE_EXT, (_, n) => { if (lote == null) lote = normNum(n); });
  _RE_LOTE_EXT.lastIndex = 0;

  // #8 — Fallback: "N°10", "N 10", "Nº 10" sem vírgula (forma explícita de número)
  if (numero == null) {
    const mN = full.match(/\bn[°o.]?\s*(\d{1,5})\b/);
    if (mN) {
      numero = mN[1].replace(/^0+/, "") || "0";
      // Candeia — tira o "nº 500" do nome da via ("Av. Getulio Vargas nº 500" → via "getulio vargas").
      // Só com o símbolo º/° escrito: "Avenida N2", "Rua N 113" e "Rua No 7" são nomes de via reais.
      if (/\bn\s*[º°]\s*\d/i.test(cru)) {
        const semN = base.replace(/\s+n\s*\d{1,5}\b.*$/, "");
        const resto = semN.trim().split(/\s+/).filter((t) => !TIPOS_VIA.has(t));
        if (semN !== base && resto.length) base = semN;
      }
    }
  }

  // 4) Extrai tokens da via a partir da base pré-vírgula
  let { tipo, tokens } = _extrairViaDeBloco(base);

  // #15 — Fallback: endereço com Q/L antes da vírgula ("QUADRA 5 LOTE 3, RUA 8").
  // Se a base ficou vazia após limpeza, tenta a parte pós-vírgula como via.
  if (!tokens.length && idxVirg >= 0) {
    let altBase = normalizeBase(cru.slice(idxVirg + 1));
    for (const [re, rep] of ABREV) altBase = altBase.replace(re, rep);
    altBase = normalizarPrefixoRodovia(altBase);
    const alt = _extrairViaDeBloco(altBase);
    if (alt.tokens.length) { tipo = alt.tipo; tokens = alt.tokens; }
  }

  // Candeia — "esquina" logo depois do tipo é localidade ("Estrada Esquina Borges"), não ruído.
  const nomeComEsquina = tipo != null && tokens[0] === "esquina";
  const via0 = removerComplemento(tokens)
    .filter((tok) => (nomeComEsquina && tok === "esquina") || (!RUIDO_COMPLEMENTO.has(tok) && !RE_COMPL_GLUED.test(tok)))
    .join(" ")
    .trim();
  const via = extensoParaNumeral(via0);

  // Candeia — leitura sem cortar o complemento. Em Palmas e no DF a quadra e o bloco fazem parte do
  // nome gravado ("26 QD 133", "LO 21 C 28 QUADRA T33"); com erro de digitação a leitura literal não
  // casa e o corte acima jogaria fora a parte que distingue a via. geocodificar() decide.
  let viaInteira = null;
  if (!blocoCruzamento) {
    viaInteira = extensoParaNumeral(_extrairViaDeBloco(inteira).tokens.join(" ").trim());
    if (!viaInteira || viaInteira === via) viaInteira = null;
  }

  // Candeia — "BR 060" sem "Rodovia" na frente: a sigla sai como tipo e sobra "060", que casaria com a
  // Rua 60. O CNEFE grava o código inteiro no nome da via ("br 060").
  const viaRodovia = TIPOS_RODOVIA.has(tipo) && via ? `${tipo} ${via}` : null;

  // #16 — Via do cruzamento ("Rua X esq Rua Y" → viaCruzamento = "rua y"),
  // mesmo tratamento (tipo fora, ruído fora, extenso→numeral) da via
  // principal. null quando o endereço não menciona cruzamento.
  let viaCruzamento = null;
  if (blocoCruzamento) {
    const alt = _extrairViaDeBloco(blocoCruzamento);
    const viaCruzamento0 = removerComplemento(alt.tokens)
      .filter((tok) => !RUIDO_COMPLEMENTO.has(tok) && !RE_COMPL_GLUED.test(tok))
      .join(" ")
      .trim();
    if (viaCruzamento0) viaCruzamento = extensoParaNumeral(viaCruzamento0);
  }

  // Candeia — número de porta sem vírgula ("Rua Goias 125"). Ambíguo com via que termina em
  // número ("Avenida T 63", "Rua 15"), então aqui só se propõe a alternativa; geocodificar()
  // fica com ela apenas se a via sem o número casar melhor no índice.
  let viaSemNumero = null, numeroSemVirgula = null;
  if (numero == null && km == null) {
    const tv = via.split(" ");
    if (tv.length >= 2 && /^\d{1,5}[a-z]?$/.test(tv[tv.length - 1])) {
      viaSemNumero = tv.slice(0, -1).join(" ");
      numeroSemVirgula = normNum(tv[tv.length - 1]);
    }
  }

  // Candeia — via "estruturada" (DF, condomínios, conjuntos habitacionais): o CNEFE grava a
  // quadra/conjunto/bloco no próprio nome do logradouro ("QNN 25 CONJUNTO B", "SQS 308 BLOCO C",
  // "QUADRA 37"), que a extração acima desmonta (quadra vira campo, bloco vira ruído). Aqui se
  // propõe a via com essas peças preservadas; geocodificar() só a usa se ela casar exato.
  const viaEstruturada = _viaEstruturada(base);
  // "casa N" sai à parte: só é lote em endereço de quadra do DF, e isso só se sabe depois de
  // achar a via no índice (geocodificar.js).
  const mCasa = full.match(_RE_CASA);
  const casa = mCasa ? normNum(mCasa[1]) : null;

  return { tipo, via, viaCruzamento, quadra, lote, casa, numero, km, viaSemNumero, numeroSemVirgula, viaInteira,
    viaRodovia, viaRodoviaSemNumero: viaRodovia && viaSemNumero ? `${tipo} ${viaSemNumero}` : null,
    viaEstruturada: viaEstruturada && viaEstruturada !== via ? viaEstruturada : null,
    literais: _literais(original, original.indexOf(",")), _pos: _depoisDaVirgula(cru, idxVirg, numeroPos) };
}

// Candeia — leituras LITERAIS do trecho antes da vírgula, para quando a limpeza acima desmonta um
// nome de via que é exatamente o que está escrito. No CNEFE há logradouros chamados "L 08",
// "QUADRA 35", "28 QD 36", "KM 44", "BR156" e "SITIO PANTANO" (tipo SITIO), que a extração lia como
// lote, quadra, km, rodovia ou palavra repetida; e tipos fora de TIPOS_VIA ("RIO", "VILA",
// "AGROVILA", "LUGAREJO", "1A TRAVESSA DA RUA") ficavam colados no nome. Cada leitura separa os k
// primeiros tokens como tipo (k = 0: sem tipo) e deixa o resto intacto. geocodificar() só usa uma
// leitura quando o resto é uma chave do índice (e, com tipo, quando a via tem pontos desse tipo).
export const LITERAL_MAX_TIPO = 4;
export function _literais(cru, idxVirg) {
  // Duas grafias: com as abreviações expandidas e como veio (o CNEFE também grava "CEL", "DR").
  const cruNorm = normalizeBase(idxVirg >= 0 ? cru.slice(0, idxVirg) : cru);
  let expandido = cruNorm;
  for (const [re, rep] of ABREV) expandido = expandido.replace(re, rep);
  const out = [], visto = new Set();
  // A terceira separa rótulo colado: "26QD 133" → "26 qd 133".
  const textos = [expandido, cruNorm, separarComplemento(expandido)];
  // "QUADRA C Casa 2" sem vírgula: a leitura literal também é tentada sem a casa. Marcada, porque o texto
  // inteiro ganha quando é nome de via ("Rua Alto da Casa 20").
  const inteiros = new Set(textos);
  for (const texto of new Set([...textos, ...textos.map(_semCasa)])) {
    const t = texto.replace(/\s+(?:s\s*\/\s*n|sn|sem numero)$/, "").split(" ").filter(Boolean);
    for (let k = Math.min(LITERAL_MAX_TIPO, t.length - 1); k >= 0; k--) {
      const via = extensoParaNumeral(t.slice(k).join(" "));
      const tp = k ? t.slice(0, k).join(" ") : null;
      if (!via || visto.has(tp + "|" + via)) continue;
      visto.add(tp + "|" + via);
      out.push(inteiros.has(texto) ? { k, tp, via } : { k, tp, via, semCasa: true });
    }
  }
  return out;
}

// Quadra, lote e número lidos só do trecho depois da vírgula: é o que sobra de complemento quando o
// trecho antes da vírgula inteiro é nome de via (leitura literal).
function _depoisDaVirgula(cru, idxVirg, numeroPos) {
  const pos = { quadra: null, lote: null, numero: numeroPos };
  if (idxVirg < 0) return pos;
  const resto = normalizeBase(cru.slice(idxVirg + 1));
  resto.replace(_RE_QUADRA_EXT, (_, n) => { if (pos.quadra == null) pos.quadra = normNum(n); });
  _RE_QUADRA_EXT.lastIndex = 0;
  resto.replace(_RE_LOTE_EXT, (_, n) => { if (pos.lote == null) pos.lote = normNum(n); });
  _RE_LOTE_EXT.lastIndex = 0;
  if (pos.numero == null) {
    const mN = resto.match(/\bn[o]?\s*(\d{1,9})\b/);
    if (mN) pos.numero = mN[1].replace(/^0+/, "") || "0";
  }
  return pos;
}

// "casa 47", "cs 3", "casa n 20", "casa 20-a". "Rua Casa 20" também passa aqui, mas isso não muda nada
// fora dos endereços de quadra.
const _RE_CASA = /\b(?:casa|cs)\s*(?:n\s*)?0*([0-9]+(?:-?[a-z])?)\b/;
const _RE_CASA_CLEAN = new RegExp(_RE_CASA, "g");

// Tira da casa em diante, se antes dela sobrar tipo e nome.
function _semCasa(texto) {
  const i = texto.search(_RE_CASA);
  return i > 0 && texto.slice(0, i).trim().includes(" ") ? texto.slice(0, i).trim() : texto;
}

const _ABREV_ESTRUTURA = [
  [/\b(?:conj|cj)\b/g, "conjunto"],
  [/\b(?:bl|blc)\b/g, "bloco"],
  [/\b(?:qd|qda)\b/g, "quadra"],
  [/\b(?:chac|ch)\b/g, "chacara"],
  [/\bae\b/g, "area especial"],
  [/\bcond\b/g, "condominio"],
];
// Complementos que não fazem parte do logradouro: unidade dentro do lote ou do prédio.
const _RE_UNIDADE = /\b(?:ap|apto|apartamento|sala|sl|loja|lj|andar|cobertura|kitnet|box)\s*[0-9]+[a-z]?\b/g;
// Tipos que fazem parte da chave estruturada ("quadra 37", "conjunto 5"); os outros saem do início.
const _TIPO_ESTRUTURA = new Set(["conjunto", "quadra", "chacara", "setor", "area", "modulo"]);
// Só propõe a via estruturada quando ela tem peça de estrutura seguida de identificador.
export const _RE_ESTRUTURA = /\b(?:quadra|conjunto|bloco|chacara|area especial|q[a-z]{1,3})\s+[0-9a-z]+\b/;

export function _viaEstruturada(base) {
  let b = base;
  for (const [re, rep] of _ABREV_ESTRUTURA) b = b.replace(re, rep);
  b = b
    .replace(_RE_CASA_CLEAN, " ")
    .replace(_RE_UNIDADE, " ")
    .replace(_RE_LOTE_CLEAN, " ")
    .replace(_RE_KM_CLEAN, " ")
    .replace(/\bs\s*\/?\s*n\b/g, " ")
    .replace(/\bsem numero\b/g, " ");
  _RE_LOTE_CLEAN.lastIndex = 0;
  _RE_KM_CLEAN.lastIndex = 0;
  let tokens = b.split(/\s+/).filter(Boolean);
  // "EDF" (tipo dos logradouros do DF no CNEFE) e tipos genéricos no início não entram na chave.
  while (tokens.length > 1 && (tokens[0] === "edf" || (TIPOS_VIA.has(tokens[0]) && !_TIPO_ESTRUTURA.has(tokens[0])))) {
    tokens = tokens.slice(1);
  }
  const v = extensoParaNumeral(tokens.join(" ").trim());
  return _RE_ESTRUTURA.test(v) ? v : null;
}
