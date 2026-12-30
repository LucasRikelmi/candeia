// Monta endereços numa linha só a partir de campos separados. Texto sintético: serve para comparar
// leituras do MESMO endereço, não para estimar o acerto com texto digitado por gente.
//
// Cada variante devolve o texto e os campos com a mesma informação que ficou no texto (mesma
// abreviação, mesmo erro de digitação, sem o CEP se o texto não tem CEP). Os campos são o teto: o que
// o motor faria se a separação fosse perfeita.
import { createHash } from "node:crypto";

export function sorteador(chave) {
  let n = 0;
  return () => createHash("sha256").update(`${chave}|${n++}`).digest().readUInt32BE(0) / 2 ** 32;
}
const espacos = (s) => String(s || "").replace(/\s+/g, " ").trim();
const simples = (s) => espacos(s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/s\s*\/\s*n[ºo°]?/g, "sn").replace(/[^a-z0-9]+/g, " "));
const titulo = (s) => espacos(s).toLowerCase().replace(/(^|[\s(/-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase())
  .replace(/ (D[aeo]s?|E) (?=\p{L})/gu, (t) => t.toLowerCase()).replace(/\bS\/n\b/gi, "s/n");

const ABREVIA = [["Rua", "R."], ["Avenida", "Av."], ["Travessa", "Tv."], ["Alameda", "Al."], ["Rodovia", "Rod."],
  ["Estrada", "Est."], ["Praça", "Pça"], ["Praca", "Pça"], ["Doutor", "Dr."], ["Professor", "Prof."], ["Coronel", "Cel."],
  ["Presidente", "Pres."], ["Governador", "Gov."], ["Marechal", "Mal."], ["General", "Gal."], ["Padre", "Pe."],
  ["Santa", "Sta."], ["Santo", "Sto."], ["Jardim", "Jd."], ["Vila", "Vl."], ["Parque", "Pq."],
  ["Conjunto", "Conj."], ["Residencial", "Res."], ["Nossa Senhora", "N. Sra."]];
const abrevia = (s) => ABREVIA.reduce((t, [a, b]) => t.replace(new RegExp(`(^|\\s)${a}(?=\\s)`, "g"), `$1${b}`), s);

const TECLAS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
function vizinha(c, r) {
  const l = TECLAS.find((t) => t.includes(c));
  if (!l) return c;
  const i = l.indexOf(c);
  return l[i === 0 ? 1 : i === l.length - 1 ? i - 1 : r() < 0.5 ? i - 1 : i + 1];
}
function erra(p, r) {
  const i = 1 + Math.floor(r() * (p.length - 2)), k = r();
  if (k < 0.25) return p.slice(0, i) + p.slice(i + 1);                       // letra a menos
  if (k < 0.5) return p.slice(0, i) + p[i] + p.slice(i);                     // letra repetida
  if (k < 0.75) return p.slice(0, i) + p[i + 1] + p[i] + p.slice(i + 2);     // letras trocadas
  return p.slice(0, i) + vizinha(p[i], r) + p.slice(i + 1);                  // tecla vizinha
}
// `taxa` das palavras de 4 letras ou mais, e pelo menos uma no nome da rua, quando houver.
function digitacao(campos, r, taxa = 0.12) {
  const out = {};
  for (const [k, s] of Object.entries(campos)) {
    const p = s.split(" "), alvo = p.map((t, i) => (/^[a-z]{4,}$/.test(t) ? i : -1)).filter((i) => i >= 0);
    let mudou = false;
    for (const i of alvo) if (r() < taxa) { p[i] = erra(p[i], r); mudou = true; }
    if (k === "rua" && !mudou && alvo.length) { const i = alvo[Math.floor(r() * alvo.length)]; p[i] = erra(p[i], r); }
    out[k] = p.join(" ");
  }
  return out;
}

const TIPO = /^(rua|avenida|travessa|alameda|rodovia|estrada|praca)\s+(?=\S)/;
const junta = (sep, ...p) => p.filter(Boolean).join(sep);

export const VARIANTES = ["completo", "sem_virgula", "cidade_primeiro", "abreviado", "sem_cep_uf", "sem_cidade", "curto", "digitacao", "minimo",
  "conversa", "colado", "sujo"];
// As três últimas são de estresse: frase corrida com ponto de referência, campos sem espaço entre si e
// 25% das palavras erradas em ordem sorteada, sem UF.
export const CIDADE_DADA = new Set(["sem_cidade", "curto"]);

const REFERENCIA = ["perto da igreja", "ao lado do mercado", "em frente a escola", "proximo ao posto de saude", "atras da padaria", "depois da ponte"];
const FRASES = [
  (c, ref) => `moro na ${c.rua}${c.temNum ? " numero " + c.num : ""} no bairro ${c.bairro} em ${c.cidade} ${ref}`,
  (c, ref) => `o endereço é ${c.rua}${c.temNum ? " n " + c.num : ""}, ${ref}, ${c.bairro}, ${c.cidade}`,
  (c, ref) => `${c.rua}${c.temNum ? " nº " + c.num : " sem número"} ${ref} bairro ${c.bairro} cidade ${c.cidade} ${c.uf}`,
  (c, ref) => `fica em ${c.cidade}, ${c.bairro}, na ${c.rua}${c.temNum ? ", " + c.num : ""} ${ref}`,
  (c, ref) => `entregar na ${c.rua}${c.temNum ? " " + c.num : ""} ${c.bairro} ${c.cidade} ${ref}`,
];

export function montar(x, cidade) {
  const e = espacos(x.endereco), v = e.indexOf(",");
  const rua = espacos(v < 0 ? e : e.slice(0, v)), num = espacos(v < 0 ? "" : e.slice(v + 1)).replace(/,/g, " ");
  const t = { rua: titulo(rua), num: titulo(num), compl: titulo(x.complemento).replace(/,/g, " "), bairro: titulo(x.bairro).replace(/,/g, " ") };
  const s = { rua: simples(rua), num: simples(num), compl: simples(x.complemento), bairro: simples(x.bairro), cidade: simples(cidade.nome) };
  const cep = x.cep ? x.cep.slice(0, 5) + "-" + x.cep.slice(5) : "", uf = cidade.uf;
  const campos = (c, comCep) => ({ endereco: junta(", ", c.rua, junta(" ", c.num, c.compl)), bairro: c.bairro || "", cep: comCep ? x.cep : "",
    rua: c.rua, num: c.num });
  const a = { ...t, rua: abrevia(t.rua), bairro: abrevia(t.bairro) };
  const d = digitacao(s, sorteador("digitacao|" + x.id));
  const m = { rua: s.rua.replace(TIPO, ""), num: s.num, compl: "", bairro: "" };
  const r = sorteador("estresse|" + x.id), de = (l) => l[Math.floor(r() * l.length)];
  const temNum = /^\d/.test(s.num), conv = { ...s, num: temNum ? s.num : "sn", compl: "" };
  const frase = de(FRASES), ref = de(REFERENCIA);
  const j = digitacao(s, sorteador("sujo|" + x.id), 0.25), ref2 = r() < 0.5 ? de(REFERENCIA) : "";
  const e1 = r() < 0.7 ? "" : " ", e2 = r() < 0.5 ? "" : " ";
  return {
    conversa: { texto: frase({ ...conv, temNum, uf: uf.toLowerCase() }, ref), campos: campos(conv, false) },
    colado: { texto: junta(" ", (temNum ? s.rua + e1 + s.num + e2 : s.rua + " ") + s.bairro, s.cidade + "-" + uf.toLowerCase()), campos: campos({ ...s, compl: "" }, false) },
    sujo: { texto: r() < 0.3 ? junta(" ", j.bairro, j.rua, j.num, j.compl, ref2, j.cidade) : junta(" ", j.rua, j.num, j.compl, j.bairro, ref2, j.cidade), campos: campos(j, false) },
    completo: { texto: junta(", ", junta(" - ", junta(", ", t.rua, t.num, t.compl), t.bairro), `${cidade.nome} - ${uf}`, cep), campos: campos(t, true) },
    sem_virgula: { texto: junta(" ", s.rua, s.num, s.compl, s.bairro, s.cidade, uf.toLowerCase(), x.cep), campos: campos(s, true) },
    cidade_primeiro: { texto: junta(", ", `${cidade.nome} ${uf}`, t.bairro, t.rua, t.num, t.compl), campos: campos(t, false) },
    abreviado: { texto: junta(", ", a.rua, a.num, a.compl, a.bairro, `${cidade.nome}/${uf}`), campos: campos(a, false) },
    sem_cep_uf: { texto: junta(", ", junta(" ", t.rua, t.num, t.compl), t.bairro, cidade.nome), campos: campos(t, false) },
    sem_cidade: { texto: junta(", ", t.rua, t.num, t.compl, t.bairro, cep), campos: campos(t, true) },
    curto: { texto: junta(" ", s.rua, s.num, s.bairro), campos: campos({ ...s, compl: "" }, false) },
    digitacao: { texto: junta(" ", d.rua, d.num, d.compl, d.bairro, d.cidade, uf.toLowerCase()), campos: campos(d, false) },
    minimo: { texto: junta(" ", m.rua, m.num, s.cidade), campos: campos(m, false) },
  };
}
