// Endereços digitados por gente: as regras chegam ao mesmo resultado que a separação feita à mão?
//
//   node bench/linha_unica/digitados.mjs <digitados.csv> <municipios-ibge.json>
//
// CSV com vírgula e aspas, cabeçalho: texto,rua,numero,complemento,bairro,cidade,uf,cep
// `texto` é o que a pessoa digitou, sem correção. As outras colunas são preenchidas à mão, com a grafia
// do texto, e vazias quando o texto não traz o dado (cidade e uf são sempre preenchidas).
// Não precisa de coordenada: compara o ponto das regras com o da separação à mão. Não vai para o repositório.
import fs from "node:fs";
import { criarGeocodificador, geocodificarLinha, prepararMunicipios, normalizeBase, _haversine } from "../../src/index.js";

const LIMITE_M = 100; // pontos a até 100 m contam como o mesmo resultado
export function lerCsv(t) {
  const linhas = [[""]]; let aspas = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i], l = linhas.at(-1);
    if (aspas) { if (c !== '"') l[l.length - 1] += c; else if (t[i + 1] === '"') { l[l.length - 1] += c; i++; } else aspas = false; }
    else if (c === '"') aspas = true;
    else if (c === ",") l.push("");
    else if (c === "\n") linhas.push([""]);
    else if (c !== "\r") l[l.length - 1] += c;
  }
  const [cab, ...resto] = linhas.filter((l) => l.some((x) => x.trim()));
  return resto.map((l) => Object.fromEntries(cab.map((k, i) => [k.trim().replace(/^\uFEFF/, ""), (l[i] || "").trim()])));
}

const [, , arq, arqMun] = process.argv;
const lista = JSON.parse(fs.readFileSync(arqMun, "utf8")).map((m) => ({ cod: String(m["municipio-id"]), nome: m["municipio-nome"], uf: m["UF-sigla"] }));
const municipios = prepararMunicipios(lista);
const codDe = new Map(lista.map((c) => [normalizeBase(c.nome) + "|" + c.uf, c.cod]));
const geo = criarGeocodificador({ base: "https://dados.lucasrikelmi.dev/cnefe2022/v1/",
  fetch: (u) => fetch(u, { headers: { "User-Agent": "candeia-bench/1.0" } }) });

let n = 0, igual = 0, perguntou = 0;
const diferentes = [];
for (const x of lerCsv(fs.readFileSync(arq, "utf8"))) {
  const cod = codDe.get(normalizeBase(x.cidade) + "|" + x.uf.toUpperCase());
  if (!cod) { console.log(`ignorado, cidade não encontrada: ${x.cidade}/${x.uf}`); continue; }
  n++;
  const mao = await geo.geocodificar([x.rua, [x.numero, x.complemento].filter(Boolean).join(" ")].filter(Boolean).join(", "),
    { municipio: cod, bairro: x.bairro, cep: x.cep });
  let r = await geocodificarLinha(geo, x.texto, { municipios });
  if (!r.resultado) { perguntou++; r = await geocodificarLinha(geo, x.texto, { municipios, municipio: cod }); }
  const a = mao.coord, b = r.resultado?.coord;
  const d = a && b ? _haversine(a.lat, a.lon, b.lat, b.lon) : null;
  if (r.municipio === cod && d != null && d <= LIMITE_M) igual++;
  else diferentes.push({ texto: x.texto, rua: r.rua, numero: r.numero, bairro: r.bairro, municipio: r.municipio, metros: d == null ? null : Math.round(d) });
}
const p = igual / n, e = 1.96, den = 1 + e * e / n, meio = (p + e * e / (2 * n)) / den, m = e * Math.sqrt(p * (1 - p) / n + e * e / (4 * n * n)) / den;
console.log(`${n} endereços; mesmo resultado da separação à mão: ${igual} (${(100 * p).toFixed(1)}%, IC 95% ${(100 * (meio - m)).toFixed(1)} a ${(100 * (meio + m)).toFixed(1)})`);
console.log(`cidade perguntada (texto sem cidade ou não confirmada): ${perguntou}`);
for (const d of diferentes) console.log(JSON.stringify(d));
