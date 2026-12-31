// Opções de endereço: quando o que a pessoa escreveu serve para mais de um lugar, devolve todos eles
// em vez de escolher um. Tudo sai do índice: a rua, o bairro e o ponto de cada opção existem no CNEFE.
//
//   const r = await listarOpcoes(geo, { rua: "Rua 8", numero: "120" }, { municipios: ["5208707"] });
//   r.perguntar  // true: há mais de um lugar possível
//   r.bairros    // bairros de todas as opções empatadas, para perguntar quando a lista é longa
//   r.falta      // o que resolveria a dúvida: "cidade", "bairro", "rua" ou null
//   r.opcoes     // [{ municipio, rua, bairros, numeroConfere, bairroConfere, cepConfere, cruzamentoConfere, coord, raio, ... }]
import { normalizeBase, ABREV, TIPOS_VIA, ehCodigoRodovia, normalizarPrefixoRodovia } from "./normalizar.js";
import { extrairEntidades } from "./extrair.js";
import { viaSimilarity, bairroSimilarity } from "./similaridade.js";
import { chaveGrafia } from "./grafia.js";
import { geocodificar, _canonVia, GATE_EXATO, GATE_FORTE } from "./geocodificar.js";
import { _haversine } from "./posicionar.js";
import { encontros, ESQUINA_M, RAIO_ESQUINA } from "./esquina.js";

export const MAX_OPCOES = 6;
export const MAX_VIAS = 8;          // vias consultadas por município (cada uma pode ser uma fatia baixada)
export const NOTA_PARCIAL = 0.8;    // nome incompleto: "vargas" para "getulio vargas"
export const EMENDA_M = 300;        // pontos da mesma rua a menos disto são o mesmo trecho
export const MESMO_BAIRRO_M = 2000; // no mesmo bairro, a emenda tolera um vazio maior
export const MESMO_LUGAR_M = 150;   // opções mais próximas que isto não valem uma pergunta

const LIGACAO = new Set(["de", "da", "do", "das", "dos", "e"]);
const _mapas = new WeakMap(); // ruas → Map(forma única da grafia → chaves)
const forma = (via) => _canonVia(chaveGrafia(via));

// Chaves do índice que podem ser a rua escrita, da mais parecida para a menos. Nome igual (a menos de
// grafia) exclui os só parecidos; sem nenhum igual, entram os parecidos e os que contêm todas as palavras.
export function viasPossiveis(rua, ruas, blocking, max = MAX_VIAS) {
  const q = extrairEntidades(rua), notas = new Map();
  let mapa = _mapas.get(ruas);
  if (!mapa) {
    mapa = new Map();
    for (const k in ruas) { const f = forma(k); if (!mapa.has(f)) mapa.set(f, []); mapa.get(f).push(k); }
    _mapas.set(ruas, mapa);
  }
  // "BR 060": o código inteiro, se existir; senão "060" acharia a Rua 60.
  const alvos = q.viaRodovia && mapa.has(forma(q.viaRodovia)) ? [q.viaRodovia] : [q.via, q.viaInteira, q.viaEstruturada];
  for (const v of alvos) for (const k of (v && mapa.get(forma(v))) || []) notas.set(k, 1);
  // "Sítio Pantano", "28 QD 36": o texto sem limpeza é o nome da via. Só o que não perdeu palavra de nome.
  if (!notas.size) for (const l of q.literais) for (const k of mapa.get(forma(l.via)) || []) if (l.k <= 1) notas.set(k, 1);
  if (!notas.size && q.via) {
    const palavras = q.via.split(" ").filter((t) => !LIGACAO.has(t));
    const nome = palavras.some((t) => t.length >= 4 && /^[a-z]+$/.test(t));
    for (const k in ruas) {
      const s = viaSimilarity(q.via, k);
      if (s >= GATE_FORTE) notas.set(k, s);
    }
    if (nome) {
      const listas = palavras.map((t) => blocking[t] || []).sort((a, b) => a.length - b.length);
      for (const k of listas[0] || []) {
        const t = new Set(k.split(" "));
        if (!notas.has(k) && palavras.every((p) => t.has(p))) notas.set(k, NOTA_PARCIAL);
      }
    }
  }
  return { tipo: TIPOS_VIA.has(q.tipo) ? q.tipo : null,
    vias: [...notas].map(([via, nota]) => ({ via, nota })).sort((a, b) => b.nota - a.nota || a.via.length - b.via.length).slice(0, max) };
}

// Separa os pontos de uma via em lugares distintos: ruas de mesmo nome em pontos diferentes da cidade.
// Grade com célula de EMENDA_M: junta pontos em células vizinhas e, depois, trechos do mesmo bairro.
export function lugaresDaVia(pontos) {
  if (pontos.length < 2) return pontos.length ? [pontos] : [];
  const g = EMENDA_M / 111320, kx = Math.cos((pontos[0].la * Math.PI) / 180) || 1;
  const cel = new Map();
  pontos.forEach((p, i) => {
    const k = Math.floor(p.la / g) + "," + Math.floor((p.lo * kx) / g);
    if (!cel.has(k)) cel.set(k, []);
    cel.get(k).push(i);
  });
  const pai = new Map([...cel.keys()].map((k) => [k, k]));
  const raiz = (k) => { while (pai.get(k) !== k) { pai.set(k, pai.get(pai.get(k))); k = pai.get(k); } return k; };
  for (const k of cel.keys()) {
    const [a, b] = k.split(",").map(Number);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const v = a + i + "," + (b + j); if (cel.has(v)) pai.set(raiz(v), raiz(k)); }
  }
  const grupos = new Map();
  for (const [k, l] of cel) { const r = raiz(k); if (!grupos.has(r)) grupos.set(r, []); for (const i of l) grupos.get(r).push(pontos[i]); }
  let lista = [...grupos.values()].map((p) => ({ p, b: new Set(p.map((x) => x.b).filter(Boolean)) }));
  for (let mudou = lista.length > 1; mudou;) {
    mudou = false;
    fora: for (let i = 0; i < lista.length; i++) for (let j = i + 1; j < lista.length; j++) {
      if (![...lista[i].b].some((b) => lista[j].b.has(b)) || distanciaMinima(lista[i].p, lista[j].p) > MESMO_BAIRRO_M) continue;
      lista[i] = { p: lista[i].p.concat(lista[j].p), b: new Set([...lista[i].b, ...lista[j].b]) };
      lista.splice(j, 1); mudou = true; break fora;
    }
  }
  return lista.map((x) => x.p).sort((a, b) => b.length - a.length);
}
function distanciaMinima(a, b) {
  const passo = (l) => l.filter((_, i) => i % Math.ceil(l.length / 60) === 0);
  let m = Infinity;
  for (const x of passo(a)) for (const y of passo(b)) m = Math.min(m, _haversine(x.la, x.lo, y.la, y.lo));
  return m;
}

function maisComuns(pontos, campo, n = 3) {
  const c = new Map();
  for (const p of pontos) if (p[campo]) c.set(p[campo], (c.get(p[campo]) || 0) + 1);
  return [...c].sort((a, b) => b[1] - a[1]).slice(0, n).map((x) => x[0]);
}

// Pontos da segunda rua de uma esquina. O texto pode trazer sobra depois do nome ("botafogo posto
// shell"), então vale o começo mais longo que existe na cidade. Devolve listas em ordem de confiança: o
// nome igual e, só para o texto inteiro, os parecidos e incompletos ("Bahia" para "Rua da Bahia").
async function pontosDaOutraRua(geo, texto, municipio) {
  const t = String(texto).trim().split(/\s+/).slice(0, 8);
  for (let k = t.length; k > 0; k--) {
    if (k === 1 && TIPOS_VIA.has(normalizeBase(t[0]))) break;
    const { tipo, vias } = await geo.viasPossiveis(t.slice(0, k).join(" "), { municipio, max: k === t.length ? MAX_VIAS : 3 });
    const iguais = vias.filter((v) => v.nota >= GATE_EXATO);
    if (k === t.length && !tipo) for (const d of ["da", "do", "de", "dos", "das"]) { // "com a Bahia": a via é "da bahia"
      iguais.push(...(await geo.viasPossiveis(`Rua ${d} ${t.join(" ")}`, { municipio, max: 1 })).vias.filter((v) => v.nota === 1 && !iguais.some((x) => x.via === v.via)));
    }
    if (!iguais.length && k < t.length) continue;
    const listas = [iguais, k === t.length ? vias.filter((v) => v.nota < GATE_EXATO) : []].filter((l) => l.length).map((l) => {
      const pontos = l.flatMap((v) => v.pontos), doTipo = tipo ? pontos.filter((p) => p.tp === tipo) : [];
      return doTipo.length ? doTipo : pontos;
    });
    if (listas.length) return listas;
  }
  return [];
}

// campos: { rua, numero, complemento, bairro, cep, cruzamento }. `cruzamento` é a outra rua da esquina;
// se as duas se encontram no índice, o ponto da opção é o da esquina. municipios: códigos do IBGE, do mais provável ao menos.
export async function listarOpcoes(geo, campos, { municipios = [], max = MAX_OPCOES, maxVias = MAX_VIAS } = {}) {
  if (!municipios.length) return { perguntar: true, falta: "cidade", opcoes: [], total: 0, foraDoIndice: [] };
  if (!campos.rua) return { perguntar: true, falta: "rua", opcoes: [], total: 0, foraDoIndice: [] };
  let bairro = normalizeBase(campos.bairro || "");
  for (const [re, rep] of ABREV) bairro = bairro.replace(re, rep);
  bairro = bairro.replace(/^(?:lot|loteam) /, "loteamento ").replace(/^res /, "residencial ").replace(/^(?:conj|cj) /, "conjunto ");
  const cep = String(campos.cep || "").replace(/\D/g, "");
  const porta = [campos.numero === "sn" ? "S/N" : campos.numero, campos.complemento].filter(Boolean).join(" ");
  const comPorta = (rua) => rua + (porta ? ", " + porta : "");
  const todas = [], foraDoIndice = [];
  for (const [ordem, cod] of municipios.entries()) {
    let achadas;
    try { achadas = await geo.viasPossiveis(campos.rua, { municipio: cod, max: maxVias }); } catch (e) {
      if (e?.codigo !== "municipio_fora_do_indice") throw e;
      foraDoIndice.push(cod); continue;
    }
    const { tipo, vias } = achadas;
    // Sobrou texto no nome da rua ("rua 01 residencial aquarelle"): o motor sabe tirar. A via que ele
    // achar entra na lista. Sem número separado, o endereço vai a ele como foi escrito.
    let doMotor = null;
    if (!vias.some((v) => v.nota >= GATE_EXATO)) {
      const r = await geo.geocodificar(comPorta(campos.rua), { municipio: cod, bairro: campos.bairro, cep });
      if (r.viaKey && r.metodo !== "cep" && !vias.some((v) => v.via === r.viaKey && v.nota >= r.viaScore)) {
        const v = (await geo.viasPossiveis(r.viaKey, { municipio: cod, max: maxVias })).vias.find((x) => x.via === r.viaKey);
        if (v) {
          doMotor = { ...v, nota: Math.min(r.viaScore, GATE_EXATO) }; // sobrou texto: não vale tanto quanto o nome limpo
          const i = vias.findIndex((x) => x.via === v.via);
          if (i >= 0) vias.splice(i, 1);
          vias.unshift(doMotor);
        }
      }
    }
    const outra = campos.cruzamento ? await pontosDaOutraRua(geo, campos.cruzamento, cod) : [];
    for (const v of vias) {
      const { via, nota, pontos: tudo } = v;
      const doTipo = tipo ? tudo.filter((p) => p.tp === tipo) : [];
      const base = doTipo.length ? doTipo : tudo;
      // Rodovia é uma via só, com pontos esparsos: dividir por vazio inventaria "lugares".
      const rodovia = ehCodigoRodovia(normalizarPrefixoRodovia(via).split(" ")) || base.filter((p) => p.tp === "rodovia").length * 2 > base.length;
      for (const pontos of rodovia ? [base] : lugaresDaVia(base)) {
        const tp = maisComuns(pontos, "tp", 1)[0] || "", nome = `${tp} ${via}`.trim();
        const todosB = maisComuns(pontos, "b", Infinity), escrito = bairro ? todosB.filter((b) => bairroSimilarity(b, bairro) >= GATE_FORTE) : [];
        const bairroConfere = escrito.length > 0, bairros = [...new Set([...escrito, ...todosB])].slice(0, 3); // o escrito vem primeiro
        // O motor só vê os pontos deste lugar, então o ponto e o raio valem "se for este".
        const r = geocodificar({ codMunicipio: cod, enderecoCru: comPorta(v === doMotor && !campos.numero ? campos.rua : nome), bairro: bairroConfere ? bairro : "", cepConsulta: cep },
          { [cod]: { [via]: pontos } });
        if (!r.coord || (v === doMotor && r.viaKey !== via)) continue;
        const o = { municipio: cod, rua: nome, bairros, ceps: maisComuns(pontos, "c"),
          viaScore: nota, pontos: pontos.length, coord: r.coord, raio: r.raio, metodo: r.metodo,
          numeroConfere: r.metodo === "numero" || r.metodo === "quadra_lote",
          bairroConfere, cruzamentoConfere: false,
          cepConfere: !!cep && pontos.some((p) => p.c === cep), _ordem: ordem };
        let esquinas = [];
        for (const l of outra) if ((esquinas = encontros(pontos, l, ESQUINA_M)).length) break;
        if (!esquinas.length) { todas.push(o); continue; }
        for (const e of esquinas) {
          const perto = pontos.filter((p) => _haversine(p.la, p.lo, e.coord.lat, e.coord.lon) <= MESMO_LUGAR_M * 2), bs = maisComuns(perto, "b");
          // O número achado no índice é mais exato que a esquina; o resto do motor não é.
          todas.push(o.numeroConfere ? { ...o, cruzamentoConfere: true } : { ...o, bairros: bs.length ? bs : o.bairros, coord: e.coord, raio: RAIO_ESQUINA, metodo: "cruzamento", cruzamentoConfere: true });
          if (o.numeroConfere) break;
        }
      }
    }
  }
  // Rua que não existe no bairro escrito, mas o CEP leva a ele: o motor aponta a região do CEP. Entra
  // como mais uma opção, marcada por `metodo: "cep"`, em vez de sumir.
  if (cep && !todas.some((o) => o.viaScore >= GATE_EXATO && o.bairroConfere)) for (const [ordem, cod] of municipios.entries()) {
    if (foraDoIndice.includes(cod)) continue;
    const r = await geo.geocodificar(comPorta(campos.rua), { municipio: cod, bairro: campos.bairro, cep });
    if (r.metodo === "cep") todas.push({ municipio: cod, rua: null, bairros: [r.bairroIndexado].filter(Boolean), ceps: [cep], viaScore: 0, pontos: r.candidatosNaRua,
      coord: r.coord, raio: r.raio, metodo: "cep", numeroConfere: false, bairroConfere: r.bairroMatch, cruzamentoConfere: false, cepConfere: true, _ordem: ordem });
  }
  const nota = (o) => (o.viaScore >= GATE_EXATO ? 1 : o.viaScore - 0.3) + (o.bairroConfere ? 0.5 : 0) + (o.cepConfere ? 0.35 : 0) + (o.cruzamentoConfere ? 0.6 : 0) +
    (o.numeroConfere ? 0.4 : o.metodo === "interpolacao" ? 0.2 : 0) + Math.log10(1 + o.pontos) * 0.05 - o._ordem * 0.02;
  todas.sort((a, b) => nota(b) - nota(a));
  // Duas opções no mesmo lugar (a mesma rua gravada de dois jeitos) viram uma.
  const unicas = [];
  for (const o of todas) if (!unicas.some((u) => _haversine(u.coord.lat, u.coord.lon, o.coord.lat, o.coord.lon) <= MESMO_LUGAR_M)) unicas.push(o);
  // Fica em dúvida só entre as que conferem com tudo o que a melhor confere.
  const m = unicas[0];
  const empata = (o) => (o.viaScore >= GATE_EXATO) === (m.viaScore >= GATE_EXATO) && o.bairroConfere === m.bairroConfere &&
    o.cepConfere === m.cepConfere && o.cruzamentoConfere === m.cruzamentoConfere && (o.numeroConfere || !m.numeroConfere);
  const duvida = unicas.filter(empata), perguntar = duvida.length > 1;
  const falta = !m ? (foraDoIndice.length === municipios.length ? "cidade" : "rua") : !perguntar ? null : new Set(duvida.map((o) => o.municipio)).size > 1 ? "cidade" :
    new Set(duvida.map((o) => o.rua)).size > 1 && m.viaScore < GATE_EXATO ? "rua" : "bairro";
  const opcoes = [...duvida, ...unicas.filter((o) => !duvida.includes(o))].slice(0, max).map(({ _ordem, ...o }) => ({ ...o, empatada: duvida.length > 1 && duvida.some((d) => d.coord === o.coord) }));
  return { perguntar: !m || perguntar, falta, opcoes, total: unicas.length, empatadas: duvida.length, foraDoIndice,
    bairros: perguntar ? [...new Set(duvida.map((o) => o.bairros[0]).filter(Boolean))] : [] };
}
