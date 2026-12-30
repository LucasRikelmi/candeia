// node bench/linha_unica/medir.mjs <amostra.json> <municipios-ibge.json> <pasta de cache> <saida.json> [parte] [total]
// amostra.json: [{ id, base, cod, endereco, complemento, bairro, cep, lat, lon }] (não vai para o repositório).
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { criarGeocodificador, separarLinha, geocodificarLinha, prepararMunicipios } from "../../src/index.js";
import { montar, VARIANTES, CIDADE_DADA } from "./variantes.mjs";

const [, , arqAmostra, arqMun, cache, saida, parte = "0", total = "1"] = process.argv;
fs.mkdirSync(cache, { recursive: true });
const BASE = "https://dados.lucasrikelmi.dev/cnefe2022/v1/";
async function buscar(url) {
  const p = path.join(cache, createHash("md5").update(url).digest("hex"));
  for (let t = 0; !fs.existsSync(p); t++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": "candeia-bench/1.0" } });
      if (!r.ok) throw new Error(url + " " + r.status);
      fs.writeFileSync(p + process.pid, Buffer.from(await r.arrayBuffer()));
      fs.renameSync(p + process.pid, p);
    } catch (e) { if (t > 3) throw e; await new Promise((k) => setTimeout(k, 1000 * 2 ** t)); }
  }
  return new Response(fs.readFileSync(p));
}
const amostra = JSON.parse(fs.readFileSync(arqAmostra, "utf8"));
const man = (await (await buscar(BASE + "manifesto.json")).json()).municipios;
const lista = JSON.parse(fs.readFileSync(arqMun, "utf8")).map((m) => ({ cod: String(m["municipio-id"]), nome: m["municipio-nome"],
  uf: m["UF-sigla"], tamanho: man[m["municipio-id"]]?.entradas || 0 }));
const porCod = new Map(lista.map((c) => [c.cod, c]));
const cidades = prepararMunicipios(lista);
const geo = criarGeocodificador({ base: BASE, fetch: buscar, maxMunicipios: 4 });
const cods = [...new Set(amostra.map((x) => x.cod))].sort();

const R = Math.PI / 180;
const dist = (a, x) => a?.lat == null ? null : Math.round(12742000 * Math.asin(Math.sqrt(Math.sin((a.lat - x.lat) * R / 2) ** 2 +
  Math.cos(a.lat * R) * Math.cos(x.lat * R) * Math.sin((a.lon - x.lon) * R / 2) ** 2)));
const res = (r, x) => r ? { d: dist(r.coord, x), m: r.metodo, s: r.status, v: r.viaKey, la: r.coord?.lat, lo: r.coord?.lon } : { d: null, m: "sem_cidade", s: "vermelho", v: null };

const out = [];
for (const cod of cods.filter((_, i) => i % total == parte)) for (const x of amostra.filter((y) => y.cod === cod)) {
  x.lat = +x.lat; x.lon = +x.lon;
  const vs = montar(x, porCod.get(cod));
  for (const v of process.env.SO ? process.env.SO.split(",") : VARIANTES) {
    const { texto, campos } = vs[v], dada = CIDADE_DADA.has(v), op = { municipios: dada ? null : cidades };
    const teto = await geo.geocodificar(campos.endereco, { municipio: cod, bairro: campos.bairro, cep: campos.cep });
    const cru = await geo.geocodificar(texto, { municipio: cod }); // recebe a cidade certa de graça
    const s = separarLinha(texto, op), codR = dada ? cod : s.municipios[0];
    const regras = codR ? await geo.geocodificar(s.endereco || texto, { municipio: codR, bairro: s.bairro, cep: s.cep }) : null;
    const i = await geocodificarLinha(geo, texto, { ...op, municipio: dada ? cod : null, aceitarNaoConfirmado: true });
    out.push({ id: x.id, v, texto, campos, teto: res(teto, x), cru: res(cru, x), regras: { ...res(regras, x), cod: codR, rua: s.rua, num: s.numero, bairro: s.bairro, cep: s.cep },
      indice: { ...res(i.resultado, x), cod: i.municipio, rua: i.rua, num: i.numero, bairro: i.bairro, cep: i.cep } });
  }
}
fs.writeFileSync(saida, JSON.stringify(out));
