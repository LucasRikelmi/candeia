// Roda o motor sobre a amostra com coordenadas de fora do CNEFE (docs/VALIDACAO.md) e grava uma linha
// por resposta, sem o endereço. A amostra não é pública; o formato é o de pipeline/sortear_validacao.py.
//
// Uso: node bench/independente.mjs --amostra desenvolvimento.csv --saida r.json [--metade A|B]
//        [--cache pasta] [--parte 0 --partes 4] [--motor src/index.js]
//
// Cada endereço é consultado de quatro jeitos: completo, sem bairro, sem CEP e sem os dois.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { haversine, lerCsv } from "./comum.mjs";

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
if (!args.amostra || !args.saida) { console.error("uso: node bench/independente.mjs --amostra CSV --saida JSON [...]"); process.exit(2); }
const { criarGeocodificador } = await import(pathToFileURL(resolve(args.motor || "src/index.js")).href);
const BASE = "https://dados.lucasrikelmi.dev/cnefe2022/v1/";
const UA = { headers: { "User-Agent": "candeia-bench/1.0 (+https://github.com/LucasRikelmi/candeia)" } };

if (args.cache) mkdirSync(args.cache, { recursive: true });
async function buscar(url) {
  const p = args.cache && join(args.cache, createHash("md5").update(url).digest("hex"));
  if (p && existsSync(p)) return new Response(readFileSync(p));
  for (let t = 1; ; t++) {
    const r = await fetch(url, UA).catch((e) => ({ ok: false, status: String(e) }));
    if (r.ok) {
      if (!p) return r;
      const b = Buffer.from(await r.arrayBuffer());
      writeFileSync(p + process.pid, b); renameSync(p + process.pid, p);
      return new Response(b);
    }
    if (t >= 4) throw new Error(`${url}: ${r.status}`);
    await new Promise((ok) => setTimeout(ok, 1000 * t));
  }
}

// Metades fixas: por município na ANP e no TSE; por imóvel na prefeitura, que é uma cidade só.
export const metade = (x) => "AB"[createHash("sha256")
  .update("posicao|" + (x.base === "prefeitura" ? x.id : x.cod)).digest()[0] & 1];

const vistos = new Set();
let linhas = lerCsv(readFileSync(args.amostra, "utf8")).filter((x) => !vistos.has(x.id) && vistos.add(x.id));
if (args.metade) linhas = linhas.filter((x) => metade(x) === args.metade);
const municipios = [...new Set(linhas.map((x) => x.cod))], ordem = new Map(municipios.map((c, i) => [c, i]));
linhas.sort((a, b) => ordem.get(a.cod) - ordem.get(b.cod));
if (args.partes) linhas = linhas.filter((x) => ordem.get(x.cod) % Number(args.partes) === Number(args.parte));

const geo = criarGeocodificador({ base: BASE, fetch: buscar, maxMunicipios: 2 });
const saida = [];
for (const x of linhas) {
  const { bairro, cep } = x;
  for (const [variante, q] of Object.entries({ completo: { bairro, cep }, sem_bairro_cep: {}, sem_bairro: { cep }, sem_cep: { bairro } })) {
    const r = await geo.geocodificar(x.endereco, { municipio: x.cod, ...q });
    const dist = r.coord ? haversine(+x.lat, +x.lon, r.coord.lat, r.coord.lon) : null;
    saida.push({ id: x.id, base: x.base, cod: x.cod, variante, com_numero: r.numero != null && r.numero !== "0",
      status: r.status, metodo: r.metodo, raio: r.raio, confianca: r.confianca,
      situacao: r._incerteza?.situacao ?? null, bruto: r._incerteza?.bruto ?? null,
      dist: dist == null ? null : Math.round(dist * 10) / 10 });
  }
}
writeFileSync(args.saida, JSON.stringify(saida));
console.log(`${linhas.length} endereços, ${saida.length} respostas em ${args.saida}`);
