// Candeia — equivalência de grafia do nome da via, usada só na busca (o índice não muda).
//
// O CNEFE grava o mesmo nome de mais de um jeito ("Rui"/"Ruy", "Quinze"/"XV", "Maj"/"Major") e quem
// digita também. Cada regra abaixo leva as grafias de uma mesma palavra a uma forma única. A forma é
// calculada dos dois lados e comparada por igualdade: nada aqui aproxima nomes diferentes. Quando a
// grafia digitada existe no índice, ela ganha e estas regras nem rodam.

// --- Regra 1: grafia antiga -------------------------------------------------------------------
// Só em palavras de 3 letras ou mais: "Rua Y" é a rua da letra Y, não a "Rua I".
export function grafiaAntiga(tok) {
  if (tok.length < 3 || /\d/.test(tok)) return tok;
  return tok.replace(/ph/g, "f").replace(/th/g, "t").replace(/y/g, "i").replace(/w/g, "v");
}

// --- Regra 2: romano, ordinal e extenso viram algarismo ----------------------------------------
const _UNIDADES = ["", "i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix"];
const _ROMANO = new Map();
for (let n = 1; n <= 39; n++) _ROMANO.set("x".repeat(Math.floor(n / 10)) + _UNIDADES[n % 10], String(n));

const _ORDINAL = new Map();
["primeir", "segund", "terceir", "quart", "quint", "sext", "setim", "oitav", "non", "decim"]
  .forEach((r, i) => { _ORDINAL.set(r + "o", String(i + 1)); _ORDINAL.set(r + "a", String(i + 1)); });

const _MESES = new Set(["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto",
  "setembro", "outubro", "novembro", "dezembro"]);
// "I", "V" e "X" sozinhos costumam ser letra ("Rua Projetada V"). Só valem como número depois de
// nome de rei ou papa, ou quando são o dia de uma data.
const _REGENTES = new Set(["pedro", "joao", "pio", "jorge", "manuel", "manoel", "henrique", "carlos",
  "afonso", "leopoldo", "paulo", "luis", "luiz"]);

// "Vinte cinco de março", sem o "e", chega aqui como "20 5 de marco".
function _juntarDezena(tokens) {
  const i = tokens.findIndex((t, j) => /^[23]0$/.test(t) && /^[1-9]$/.test(tokens[j + 1] || "") &&
    tokens[j + 2] === "de" && _MESES.has(tokens[j + 3]));
  return i < 0 ? tokens : [...tokens.slice(0, i), String(+tokens[i] + +tokens[i + 1]), ...tokens.slice(i + 2)];
}

export function numeroCanonico(entrada) {
  const tokens = _juntarDezena(entrada);
  return tokens.map((t, i) => {
    if (t === "catorze") return "14"; // extensoParaNumeral só conhece "quatorze"
    if (_ORDINAL.has(t)) return _ORDINAL.get(t);
    const ord = t.match(/^0*(\d+)[oa]$/);
    if (ord && (_MESES.has(tokens[i + 2]) || i === tokens.length - 1 && _REGENTES.has(tokens[i - 1]))) return ord[1];
    if (_ROMANO.has(t)) {
      const data = tokens[i + 1] === "de" && _MESES.has(tokens[i + 2]);
      if (t.length >= 2 || data || (i === tokens.length - 1 && _REGENTES.has(tokens[i - 1]))) return _ROMANO.get(t);
    }
    return t;
  });
}

// --- Regra 3: abreviação de título --------------------------------------------------------------
// "d" (dom/dona) e "s" (são/santo/santa) ficam de fora: são ambíguas.
export const TITULOS = {
  maj: "major", cel: "coronel", cap: "capitao", ten: "tenente", tte: "tenente", sgt: "sargento", sarg: "sargento",
  sd: "soldado", gal: "general", gen: "general", mal: "marechal", alm: "almirante", brig: "brigadeiro",
  cmte: "comandante", cte: "comandante",
  dr: "doutor", dra: "doutora", prof: "professor", profa: "professora", eng: "engenheiro",
  pe: "padre", sta: "santa", sto: "santo", mons: "monsenhor", con: "conego", cgo: "conego", fr: "frei",
  gov: "governador", pres: "presidente", sen: "senador", dep: "deputado", pref: "prefeito",
  ver: "vereador", min: "ministro", minist: "ministro", des: "desembargador", emb: "embaixador",
  cons: "conselheiro", cde: "conde", cdor: "comendador", vol: "voluntario",
  visc: "visconde", exp: "expedicionario", jorn: "jornalista",
};
export function expandirTitulos(tokens) {
  return tokens.map((t, i) => {
    if (!Object.hasOwn(TITULOS, t) || i === tokens.length - 1) return t; // título vem antes do nome
    if (/^\d/.test(tokens[i + 1])) return t;                             // "PE 15" é rodovia
    if (t === "sen" && tokens[i + 1] === "denominacao") return t;        // "sem denominação" no CNEFE
    return TITULOS[t];
  });
}

export function chaveGrafia(via) {
  return numeroCanonico(expandirTitulos(via.split(" ").filter(Boolean))).map(grafiaAntiga).join(" ");
}

// --- Regra 4: complemento grudado no nome da via ------------------------------------------------
// Separa rótulo e número colados ("QD10LT5", "QD-10", "APTO302") e unifica "QDA" → "QD".
const _ROTULO = "quadra|qda|qd|lote|lt|bloco|bl|sala|sl|apartamento|apto|apt|ap|loja|lj";
const _RE_COLADO_ANTES = new RegExp(`(\\d)(${_ROTULO})(?=[\\s-]*\\d)`, "g");
const _RE_COLADO_DEPOIS = new RegExp(`\\b(${_ROTULO})[\\s-]*(?=\\d)`, "g");
export function separarComplemento(base) {
  return base.replace(_RE_COLADO_ANTES, "$1 $2")
    .replace(_RE_COLADO_DEPOIS, (_, r) => (r === "qda" ? "qd" : r) + " ");
}

const _UNIDADE = new Set(["sala", "salas", "sl", "apartamento", "apto", "apt", "ap", "bloco", "bl",
  "quadra", "qda", "qd", "lote", "lt", "loja", "lj", "casa", "cs"]);
const _ROTULO_CANONICO = { sala: "sl", salas: "sl", apartamento: "ap", apto: "ap", apt: "ap", bloco: "bl",
  quadra: "qd", qda: "qd", lote: "lt", loja: "lj", casa: "cs" };
// Rótulos de complemento presentes no nome ("26 qd 133" → "qd"): "26 sala 133" não é "26 qd 133".
export function rotulosDeComplemento(via) {
  return via.split(" ").filter((t) => _UNIDADE.has(t)).map((t) => _ROTULO_CANONICO[t] || t).join(" ");
}
const _LIGACAO = new Set(["de", "da", "do", "das", "dos", "e"]);
// Corta do primeiro "rótulo + identificador" em diante ("getulio vargas sala 416" → "getulio
// vargas"). Precisa sobrar nome antes do corte: em "Rua Bloco 5" o rótulo É o nome.
// Em endereço de quadra ("SQS 308 BLOCO C", DF) o bloco também faz parte do nome: não corta.
export function removerComplemento(tokens) {
  // A casa não faz: sem o corte, "TO 020 Casa 2" virava o número 2 da rodovia.
  if (/^[a-z]{2,4}$/.test(tokens[0] || "") && /^\d+$/.test(tokens[1] || "")) {
    const i = tokens.findIndex((t, j) => (t === "casa" || t === "cs") && /^\d/.test(tokens[j + 1] || ""));
    return i > 0 ? tokens.slice(0, i) : tokens;
  }
  for (let i = 1; i < tokens.length - 1; i++) {
    if (!_UNIDADE.has(tokens[i])) continue;
    const id = tokens[i + 1];
    const ehId = /^\d+-?[a-z]?$/.test(id) || /^[a-z]\d+$/.test(id) || (/^[a-z]$/.test(id) && (id !== "e" || i + 2 === tokens.length));
    if (ehId && tokens.slice(0, i).some((t) => !_LIGACAO.has(t))) return tokens.slice(0, i);
  }
  return tokens;
}
