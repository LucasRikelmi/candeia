// Portado do geo_core.js V2.2 do NEXO; mudanças do Candeia marcadas com "Candeia".
import { normalizeBase, ABREV, TIPOS_VIA, TIPOS_RODOVIA, ehCodigoRodovia, ler, UF_POR_PREFIXO } from "./normalizar.js";
import { extrairEntidades, _RE_ESTRUTURA, _RE_QUADRA_EXT, _RE_LOTE_EXT, _extrairQLDeBairro } from "./extrair.js";
import { viaSimilarity, bairroSimilarity } from "./similaridade.js";
import { geomedoidComRaio, raioIncerteza, interpolarNumero, posicaoPorVizinhos, _haversine } from "./posicionar.js";
import { confiancaDe } from "./calibracao.js";
import { situacao, raioCalibrado } from "./incerteza.js";
import { chaveGrafia, rotulosDeComplemento } from "./grafia.js";

export const GATE_EXATO = 0.92; // via = "a mesma rua"
export const GATE_FORTE = 0.85; // rua encontrada → amarelo
export const GATE_FUZZY = 0.7;  // suspeita fraca → laranja; abaixo → vermelho
export const LOTE_ADJ   = 2;    // |diff| de lote para "ao lado"
// Candeia — com raio calibrado (ver incerteza.js) acima disto a resposta não é amarela.
export const RAIO_AMARELO_MAX = 500;
const COD_DF = "5300108";
// Candeia — via achada por semelhança usa o ponto do número de porta, se ele existir nela: com nota
// >= GATE_FORTE sempre; entre GATE_FUZZY e GATE_FORTE só se bairro ou CEP também conferem.
// Candeia — verde exige que o número (ou quadra+lote) não se repita longe na mesma via.
// Candeia — via cujo nome é uma quadra, conjunto ou área rural ("qnn 10 conjunto e", "chacara cascalheira",
// "gleba 2"): ali o número é lote ou chácara, não distância. Os vizinhos em numeração não dizem a posição.
const _RE_SEM_METRICA = /\b(?:quadra|qd|conjunto|cj|bloco|chacaras?|nucleo|gleba|incra)\b/;
// Candeia — vizinhos em numeração espalhados além disto se contradizem (núcleo rural, chácaras, ruas
// homônimas): a posição estimada por eles é descartada e vale o eixo da rua.
export const RAIO_VIZINHOS_MAX = 1000;
export const RAIO_VERDE_MAX = 100;
export const RAIO_VERDE_LARANJA = 1000;

// #3 — Teto de cor por NV_GEO_COORD:
//   g=3 (estimada)    → no máximo azul  (coordenada não é a porta real)
//   g=4 (face quadra) → no máximo amarelo (precisão ~dezenas de metros)
export const G_COLOR_CAP    = { 3: "azul", 4: "amarelo" };
export const _COLOR_ORDER   = ["verde", "azul", "amarelo", "laranja", "vermelho"];

// #16 — Resolução de via extraída de geocodificar() pra ser reutilizável:
// precisamos rodar o MESMO algoritmo (exato → blocking fuzzy → varredura
// completa, com cache) tanto pra via principal quanto, em caso de falha,
// pra via de cruzamento de um endereço de esquina (ver chamada em
// geocodificar). Comportamento idêntico ao bloco original, só parametrizado.
// Candeia — grafia canônica do nome da via para letra+número: "c2", "c 2" e "c-2" são a mesma via,
// e "09" é "9". O índice guarda a chave como o CNEFE grava (e ele grava a mesma rua de mais de um
// jeito), então a forma canônica só é usada na busca, quando a chave exata não existe. A fronteira entre
// letras e dígitos é tratada como espaço opcional, só para 1–2 letras, para não juntar palavras
// ("rua do 12" fica como está).
const _ROMANOS = ["", "i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii", "xiii", "xiv",
  "xv", "xvi", "xvii", "xviii", "xix", "xx", "xxi", "xxii", "xxiii", "xxiv", "xxv", "xxvi", "xxvii", "xxviii", "xxix", "xxx"];
const _ROMANO_N = new Map(_ROMANOS.map((r, i) => [r, i]).filter(([r]) => r.length >= 2)); // "i", "v", "x" podem ser letra
export function _romanoTrocado(via) {
  const t = via.split(" ");
  if (t.length < 2) return null;
  const u = t[t.length - 1];
  if (/^\d+$/.test(u) && +u >= 2 && +u <= 30) return [...t.slice(0, -1), _ROMANOS[+u]].join(" ");
  if (_ROMANO_N.has(u)) return [...t.slice(0, -1), String(_ROMANO_N.get(u))].join(" ");
  return null;
}
export function _canonVia(via) {
  return via
    .replace(/\b0+(\d)/g, "$1")
    .replace(/\b([a-z]{1,2})[ -](\d+)\b/g, "$1$2")
    .replace(/\b(\d+)[ -]([a-z])\b/g, "$1$2");
}
// Quantos pontos cada via tem, para o índice fatiado: lá a via ainda não baixada é uma lista vazia, e
// desempatar por `length` escolheria outra via que não a escolhida com o dicionário inteiro.
const _contagens = new WeakMap(); // ruas → (chave → nº de entradas)
export function registrarContagem(ruas, contar) { _contagens.set(ruas, contar); }
function _contador(ruas) { return _contagens.get(ruas) || ((k) => ruas[k].length); }

const _mapasCanon = new WeakMap(); // ruas → Map(canônica → chave com mais entradas)
export function _viaCanonica(ruas, via) {
  if (!via) return null;
  let mapa = _mapasCanon.get(ruas);
  if (!mapa) {
    mapa = new Map();
    const n = _contador(ruas);
    for (const k in ruas) {
      const c = _canonVia(k), a = mapa.get(c);
      if (!a || n(k) > n(a)) mapa.set(c, k);
    }
    _mapasCanon.set(ruas, mapa);
  }
  const hit = mapa.get(_canonVia(via));
  if (hit && !ruas[hit]) { _mapasCanon.delete(ruas); return _viaCanonica(ruas, via); } // índice mudou
  if (hit) return hit;
  // Número romano no fim do nome escrito em algarismo, ou o contrário ("central 2" = "central ii").
  // Só aceita a grafia alternativa se ela existir no índice do município. Validado numa amostra de
  // municípios não usados no ajuste: 13,0 → 66,7% até 100 m nesses endereços (n = 54).
  const alt = _romanoTrocado(via);
  return alt ? mapa.get(_canonVia(alt)) || null : null;
}

// Candeia — mesma via escrita com outra grafia (ver grafia.js). Nota abaixo de 1 de propósito: conta
// como via exata para a cor, mas perde para uma leitura literal que exista no índice.
export const SCORE_GRAFIA = 0.98;
const _mapasGrafia = new WeakMap(); // ruas → Map(chave de grafia → chave com mais entradas)
export function _viaPorGrafia(ruas, via) {
  let mapa = _mapasGrafia.get(ruas);
  if (!mapa) {
    mapa = new Map();
    const n = _contador(ruas);
    for (const k in ruas) {
      const c = _canonVia(chaveGrafia(k)), a = mapa.get(c);
      if (!a || n(k) > n(a)) mapa.set(c, k);
    }
    _mapasGrafia.set(ruas, mapa);
  }
  const hit = mapa.get(_canonVia(chaveGrafia(via)));
  if (hit && !ruas[hit]) { _mapasGrafia.delete(ruas); return _viaPorGrafia(ruas, via); } // índice mudou
  return hit || null;
}

export const _RE_SN_FINAL = /(?:^|[\s,])(?:s\s*\/\s*n[º°o]?|sn|sem\s+n[uú]mero)\s*$/i;

export function _resolverVia(viaAlvo, ruas, codMunicipio, opts) {
  if (!viaAlvo) return { viaKey: null, viaScore: 0 };
  if (ler(ruas, viaAlvo)) return { viaKey: viaAlvo, viaScore: 1 };
  const canonica = _viaCanonica(ruas, viaAlvo);
  if (canonica) return { viaKey: canonica, viaScore: 1 };
  const porGrafia = _viaPorGrafia(ruas, viaAlvo);
  if (porGrafia) return { viaKey: porGrafia, viaScore: SCORE_GRAFIA };

  const cache = opts.cache || null;
  const ck    = String(codMunicipio) + "|" + viaAlvo;
  if (cache && cache.has(ck)) return cache.get(ck);

  let viaKey = null, viaScore = 0;
  // 1) Candidatas via blocking (vias que compartilham >=1 token não-tipo)
  let candidatas = null;
  const bl = opts.blocking ? opts.blocking[String(codMunicipio)] : null;
  if (bl) {
    const set = new Set();
    for (const tok of viaAlvo.split(" ")) {
      // #11 — Consulta usa mesma exclusão de TIPOS_VIA/TIPOS_RODOVIA do índice
      if (!TIPOS_VIA.has(tok) && !TIPOS_RODOVIA.has(tok)) {
        const lst = ler(bl, tok);
        if (lst) for (const v of lst) set.add(v);
      }
    }
    if (set.size) candidatas = [...set];
  }
  // 2) Avalia candidatas do blocking
  if (candidatas) {
    for (const key of candidatas) {
      const s = viaSimilarity(viaAlvo, key);
      if (s > viaScore) { viaScore = s; viaKey = key; }
    }
  }
  // 3) Fallback de segurança: via de 1 token com typo sem token compartilhado
  if (viaScore < GATE_FORTE) {
    for (const key in ruas) {
      const s = viaSimilarity(viaAlvo, key);
      if (s > viaScore) { viaScore = s; viaKey = key; }
    }
  }
  const resultado = { viaKey, viaScore };
  if (cache) cache.set(ck, resultado);
  return resultado;
}

// Chave do índice igual à via, a menos de zero à esquerda, espaço e romano. Sem aproximação.
function _viaExata(ruas, via) { return ler(ruas, via) ? via : _viaCanonica(ruas, via); }
const _numeros = (via) => (via.match(/\d+/g) || []).map(Number).join(" ");

// Candeia — escolhe a leitura literal da consulta (q.literais), se alguma valer mais que a via já
// resolvida. Uma leitura vale quando o nome é chave do índice e, se separou um tipo, a via tem
// pontos desse tipo (tipo de TIPOS_VIA vale mesmo sem ponto: quem digita troca "Rua" por "Avenida").
// Contra uma via já casada exata: se a consulta tinha tipo conhecido, a literal difere porque a
// limpeza tirou algo do nome ("L 08", "28 QD 36") e ganha quando o tipo confere; se não tinha
// ("RIO MADEIRA": via "rio madeira" ou via "madeira" do tipo RIO?), ganha a leitura em que o número
// de porta existe, depois a que tem ponto no CEP informado e, no empate, a que tem mais pontos. Se a
// via casada nem é o texto da consulta (sobra da limpeza), a literal com tipo conferido ganha.
export function _escolherLiteral(q, ruas, viaKey, viaScore, cepNorm) {
  if (!q.literais || !q.literais.length) return null;
  const numero = q._pos.numero;
  const medir = (lista, tp) => {
    let n = 0, id = 0;
    for (const c of lista) {
      if (tp != null && c.tp !== tp) continue;
      n++;
      if (numero != null && c.n === numero) id |= 2;
      if (cepNorm && c.c === cepNorm) id |= 1;
    }
    return { n, id };
  };
  let melhor = null;
  for (const c0 of q.literais) {
    let c = c0, lista = ler(ruas, c.via);
    if (!lista) {
      const h = _viaCanonica(ruas, c.via);
      if (h) { c = { ...c0, via: h }; lista = ruas[h]; }
    }
    if (!lista) continue;
    let m = medir(lista, c.tp);
    const confere = c.tp == null ? false : m.n > 0;
    if (c.tp != null && !m.n) {
      if (c.k !== 1 || !TIPOS_VIA.has(c.tp)) continue;
      m = medir(lista, null);
    }
    const cand = { ...c, ...m, confere };
    if (!melhor || (!cand.semCasa !== !melhor.semCasa ? !cand.semCasa : cand.confere !== melhor.confere ? cand.confere : cand.id !== melhor.id ? cand.id > melhor.id : cand.n > melhor.n)) melhor = cand;
  }
  if (!melhor) return null;
  if (viaScore < 1) return melhor;
  if (melhor.via === viaKey) return null;
  if (!melhor.confere) return null;
  if (q.tipo != null || !q.literais.some((l) => l.k === 0 && l.via === viaKey)) return melhor;
  const atual = medir(ruas[viaKey] || [], null);
  if (melhor.id !== atual.id) return melhor.id > atual.id ? melhor : null;
  return melhor.n > atual.n ? melhor : null;
}

// Candeia — `confianca`: P(erro <= 100 m) e P(erro > 1 km) da cor + faixa de raio deste
// resultado, medidas no benchmark (ver src/calibracao.js).
export function geocodificar(consulta, indiceMunicipios, opts = {}) {
  const r = _geocodificar(consulta, indiceMunicipios, opts);
  r.confianca = confiancaDe(r.status, r.raio, r.metodo);
  return r;
}

// "Quadra 3 Conjunto H" existe em mais de uma cidade do DF. O lote com o número da casa precisa estar no
// bairro ou no CEP da consulta; sem os dois, a via não pode ter pontos em mais de um bairro.
function _casaEhLote(candidatos, casa, bairroNorm, cepNorm) {
  if (!bairroNorm && !cepNorm) return new Set(candidatos.map((c) => c.b)).size === 1;
  return candidatos.some((c) => c.l === casa &&
    ((cepNorm && c.c === cepNorm) || (bairroNorm && c.b && bairroSimilarity(c.b, bairroNorm) >= 0.85)));
}

function _geocodificar(consulta, indiceMunicipios, opts) {
  const { codMunicipio, enderecoCru, bairro, cepConsulta } = consulta;
  const centMun = opts.centroideMunicipio || null;

  const falha = (status, motivo) => ({
    status, viaScore: 0, via: null, viaKey: null,
    quadra: null, lote: null, casa: null, numero: null, km: null, ehRodovia: false,
    coord: centMun, raio: null, metodo: "falha", motivo, bairroMatch: false, cepMatch: false,
    candidatosNaRua: 0, _q: null,
  });

  const ruas = codMunicipio ? ler(indiceMunicipios, String(codMunicipio)) : null;
  if (!ruas) return falha("vermelho", "Município não indexado");

  const q = extrairEntidades(enderecoCru);
  // Candeia — "S/N" escrito na consulta: o endereço não tem número (não é número omitido).
  const snExplicito = _RE_SN_FINAL.test(String(enderecoCru || "").trim());
  const cepNorm  = String(cepConsulta || "").replace(/\D/g, "");

  // --- Resolução da via: O(1) exato → fuzzy com blocking + cache ---
  let { viaKey, viaScore } = _resolverVia(q.via, ruas, codMunicipio, opts);

  // Candeia — "BR 060": procura o código inteiro. Se a rodovia não está no índice, o número sozinho não
  // vale como nome de rua (BR e siglas da própria UF); outra sigla pode ser só abreviação ("AL 12").
  if (q.viaRodovia) {
    let inteira = _viaExata(ruas, q.viaRodovia);
    const semNumero = !inteira && q.viaRodoviaSemNumero ? _viaExata(ruas, q.viaRodoviaSemNumero) : null;
    if (!inteira && !semNumero) { // "br 153 ou bandeirante"
      const { viaKey: k } = _resolverVia(q.viaRodovia, ruas, codMunicipio, opts);
      if (k && _canonVia(k).startsWith(_canonVia(q.viaRodovia) + " ")) inteira = k;
    }
    if (inteira || semNumero) {
      viaKey = inteira || semNumero;
      viaScore = 1;
      q.via = inteira ? q.viaRodovia : q.viaRodoviaSemNumero;
      if (semNumero) q.numero = q.numeroSemVirgula;
      q.viaSemNumero = q.viaEstruturada = q.viaInteira = null;
    } else if (q.tipo === "br" || q.tipo === UF_POR_PREFIXO[String(codMunicipio).slice(0, 2)]?.toLowerCase()) {
      viaKey = null;
      viaScore = 0;
      q.via = q.viaRodovia;
      q.viaSemNumero = q.viaInteira = null;
    }
  }

  // Candeia — o complemento cortado pode ser parte do nome (ver viaInteira em extrair.js). Fica com o
  // nome inteiro quando ele casa com uma via que tem os mesmos números e rótulos, e ou casa melhor ou
  // traz número que a via cortada perdeu.
  if (q.viaInteira) {
    const alt = _resolverVia(q.viaInteira, ruas, codMunicipio, opts);
    const nums = _numeros(q.viaInteira);
    if (alt.viaKey && alt.viaKey !== viaKey && alt.viaScore >= GATE_FORTE && _numeros(alt.viaKey) === nums &&
        rotulosDeComplemento(alt.viaKey) === rotulosDeComplemento(q.viaInteira) &&
        (alt.viaScore > viaScore || (alt.viaScore >= GATE_EXATO && nums !== _numeros(q.via)))) {
      viaKey = alt.viaKey;
      viaScore = alt.viaScore;
      q.via = q.viaInteira;
      q.quadra = q._pos.quadra;
      q.lote = q._pos.lote;
      q.numero = q._pos.numero;
      q.viaSemNumero = null;
    }
  }

  // Candeia — leitura literal (ver _literais em extrair.js). Entra quando a via extraída não casou
  // exato, ou quando casou mas a leitura literal explica o texto inteiro como "tipo + nome" de uma
  // via que existe com esse tipo.
  const lit = _escolherLiteral(q, ruas, viaKey, viaScore, cepNorm);
  if (lit) {
    viaKey = lit.via;
    viaScore = 1;
    q.via = lit.via;
    q.tipo = lit.tp;
    q.quadra = q._pos.quadra;
    q.lote = q._pos.lote;
    q.numero = q._pos.numero;
    if (/\bkm\b/.test(lit.via)) q.km = null; // "RODOVIA KM 44": o km é o nome da via
    q.viaSemNumero = q.viaEstruturada = null;
  }
  if (!q.via) return falha("vermelho", "Via não extraída da consulta");

  // Opção B: raio de outlier maior pra rodovia. `tipo` cobre "BR 153"/
  // "GO-070" (tipo="br"/"go") direto; primeiro token de `via` cobre
  // "Rodovia GO-070" (tipo="rodovia", mas o "go" sobra dentro do nome da via).
  // Candeia: o código no nome também marca rodovia quando o tipo é outro
  // ("Estrada RS 647", "Estrada BR 364": 8,4 M linhas do tipo ESTRADA no CNEFE),
  // e sigla só conta seguida de número ("Al. Santos" não é rodovia).
  const tokensVia = q.via ? q.via.split(" ") : [];
  const ehRodovia =
    TIPOS_RODOVIA.has(q.tipo) || q.tipo === "rodovia" || ehCodigoRodovia(tokensVia, 0);

  // #20 — Mesmo ABREV já usado pra via (jd→jardim, vl→vila, pq→parque...)
  // aplicado ao bairro: bairro informado abreviado ("JD BELA VISTA") nunca batia
  // bem com o nome por extenso do CNEFE ("jardim bela vista") porque o
  // classificador nem virava a mesma palavra — bairroSimilarity só tira o
  // classificador do núcleo quando os dois lados usam a MESMA grafia.
  let bairroNorm = normalizeBase(bairro || "");
  for (const [re, rep] of ABREV) bairroNorm = bairroNorm.replace(re, rep);

  // #19 — Ver _extrairQLDeBairro: campo Bairro preenchido com quadra/lote em
  // vez de nome de bairro. Reaproveita como quadra/lote (só quando o próprio
  // endereço não trouxe esse dado — nunca sobrescreve um valor real) e some
  // como bairro, já que não é um — comparar contra DSC_LOCALIDADE do CNEFE
  // só geraria "sem bom match" por um motivo sem sentido.
  let bairroReaproveitadoQL = false;
  if (bairroNorm) {
    _RE_QUADRA_EXT.lastIndex = 0;
    _RE_LOTE_EXT.lastIndex = 0;
    const pareceQL = _RE_QUADRA_EXT.test(bairroNorm) || _RE_LOTE_EXT.test(bairroNorm);
    _RE_QUADRA_EXT.lastIndex = 0;
    _RE_LOTE_EXT.lastIndex = 0;
    if (pareceQL) {
      const ql = _extrairQLDeBairro(bairroNorm);
      if (q.quadra == null && ql.quadra != null) { q.quadra = ql.quadra; bairroReaproveitadoQL = true; }
      if (q.lote == null && ql.lote != null) { q.lote = ql.lote; bairroReaproveitadoQL = true; }
      bairroNorm = "";
    }
  }

  let cruzamentoUsado = false;

  // Candeia — número sem vírgula: fica com "via sem o último número + número de porta"
  // só quando isso casa melhor que a via inteira ("Rua Goias 125" → "goias", 125;
  // "Avenida T 63" continua "t 63" porque essa via existe).
  if (q.viaSemNumero && viaScore < 1) {
    const alt = _resolverVia(q.viaSemNumero, ruas, codMunicipio, opts);
    if (alt.viaKey && alt.viaScore >= GATE_EXATO && alt.viaScore > viaScore) {
      viaKey = alt.viaKey;
      viaScore = alt.viaScore;
      q.via = q.viaSemNumero;
      q.numero = q.numeroSemVirgula;
    }
  }

  // Candeia — via estruturada (DF, conjuntos): "QNN 25 CJ B CASA 47" → "qnn 25 conjunto b",
  // "SQS 308 BL C" → "sqs 308 bloco c", "QUADRA 37" → "quadra 37". Só quando a via extraída não
  // é uma chave do índice e a estruturada é (o fuzzy acha "sqs 308" para "sqs 308 c 101").
  if (q.viaEstruturada && viaScore < 1 && ler(ruas, q.viaEstruturada)) {
    viaKey = q.viaEstruturada;
    viaScore = 1;
    q.via = q.viaEstruturada;
  }

  // #16 — Endereço de esquina ("Rua X esq. Rua Y" / "Rua X c/ Rua Y"): a via
  // do cruzamento vem à parte em q.viaCruzamento (extrairEntidades corta
  // antes do "esq"/"c/" pro bloco principal, mas guarda o que vem depois).
  // Se a via PRINCIPAL não bate em nada no índice, tenta o cruzamento antes
  // de desistir — um prédio de esquina geralmente tem coordenada indexada
  // por UMA das duas vias que o tocam, e usar a outra como proxy já é bem
  // melhor que cair direto no centróide do município inteiro.
  if ((!viaKey || viaScore < GATE_FUZZY) && q.viaCruzamento) {
    const alt = _resolverVia(q.viaCruzamento, ruas, codMunicipio, opts);
    if (alt.viaKey && alt.viaScore >= GATE_FUZZY) {
      viaKey = alt.viaKey;
      viaScore = alt.viaScore;
      cruzamentoUsado = true;
    }
  }

  // #17 — Nem a via principal nem o cruzamento bateram: antes de desistir
  // pro centróide do município (pino "perdido" a até dezenas de km do
  // endereço real), tenta qualquer ponto do MESMO CEP em QUALQUER via do
  // município. CEP no Brasil costuma ser granular por quadra/logradouro —
  // compartilhar CEP com uma rua vizinha sem nenhuma relação textual com o
  // nome informado (o caso que a similaridade de via não cobre) ainda é um
  // indício real de proximidade geográfica.
  if (!viaKey || viaScore < GATE_FUZZY) {
    if (cepNorm) {
      const porCep = [];
      const idxCep = opts.cepIndex ? opts.cepIndex[String(codMunicipio)] : null;
      if (idxCep && idxCep[cepNorm]) {
        porCep.push(...idxCep[cepNorm]);
      } else if (!opts.cepIndex) {
        // Sem índice pré-construído (uso avulso/testes): varredura completa.
        for (const via in ruas) {
          for (const c of ruas[via]) if (c.c === cepNorm) porCep.push(c);
        }
      }
      if (porCep.length) {
        const { coord: coordCep, raio: raioCep } = geomedoidComRaio(porCep, bairroNorm, q.quadra, false, null);
        if (coordCep) {
          return {
            status: "laranja",
            motivo: `Via não encontrada; ${porCep.length} ponto(s) do mesmo CEP (${cepNorm}) usado(s) como proxy`,
            viaScore: 0, viaKey: null,
            via: q.via, quadra: q.quadra, lote: q.lote, casa: q.casa, numero: q.numero, km: q.km,
            ehRodovia: false,
            coord: coordCep, raio: raioCalibrado("cep", raioCep), metodo: "cep", bairroMatch: false, cepMatch: true,
            bairroIndexado: "", candidatosNaRua: porCep.length, _q: q, _incerteza: { situacao: "cep", bruto: raioCep },
          };
        }
      }
    }
    return falha("vermelho", `Via sem correspondência (max=${viaScore.toFixed(2)})`);
  }

  // Candeia — a chave de via não inclui o tipo: "Rua 1", "Avenida 1" e "Travessa 1" dividem a
  // mesma lista (16% a 26% dos pontos nas capitais medidas). Quando a consulta traz o tipo e ele
  // existe entre os candidatos, restringe a eles.
  let candidatos = ruas[viaKey];
  if (q.tipo && !TIPOS_RODOVIA.has(q.tipo)) {
    const mesmoTipo = candidatos.filter((c) => c.tp === q.tipo);
    if (mesmoTipo.length && mesmoTipo.length < candidatos.length) candidatos = mesmoTipo;
  }

  // Candeia — "casa N" só vale como lote no DF, com a quadra no nome da via achada ("QNN 25 CONJUNTO B").
  // Fora dali a casa e o lote são numerações diferentes: ver docs/ARQUITETURA.md, "Casa não é lote".
  if (q.lote == null && q.casa != null && String(codMunicipio) === COD_DF && _RE_ESTRUTURA.test(viaKey) &&
      _casaEhLote(candidatos, q.casa, bairroNorm, cepNorm)) q.lote = q.casa;

  // --- Pré-filtro por bairro no desempate ---
  // Quando a consulta não tem nenhum sinal numérico (quadra/lote/número)
  // batendo com algum candidato, o nome da via sozinho pode corresponder a
  // trechos em bairros diferentes do mesmo município (rodovias, ruas
  // numeradas repetidas em loteamentos distintos, avenidas que cruzam
  // vários bairros...). Sem este filtro, o desempate abaixo decidia só por
  // densidade de pontos (bônus `k`, até 0.9) + precisão da coordenada
  // (`gBonus`, até 0.2) — juntos (até 1.1) superavam o bônus de bairro (1
  // ponto) e um trecho no bairro ERRADO vencia só por ter mais pontos
  // indexados. Essa é a causa raiz do sintoma "rua bate certo, bairro sai
  // errado". Aceita bairro por similaridade (não só igualdade exata) para
  // tolerar pequenas diferenças de grafia entre o bairro informado e
  // DSC_LOCALIDADE (CNEFE) — ex. abreviações, acentuação residual, etc.
  // #18 — bairroSimilarity em vez de jaroWinkler cru: ver nota na definição
  // da função — jaroWinkler sozinho deixava bairros diferentes com o mesmo
  // classificador genérico ("vila X" / "vila Y") passarem como se fossem o
  // mesmo, pelo bônus de prefixo comum.
  let poolDesempate = candidatos;
  let bairroInferidoPorCep = null;
  if (bairroNorm) {
    const temSinalNumerico = candidatos.some(
      (c) =>
        (q.quadra != null && c.q != null && q.quadra === c.q) ||
        (q.lote != null && c.l != null && q.lote === c.l) ||
        (q.numero != null && c.n != null && q.numero === c.n),
    );
    if (!temSinalNumerico) {
      const porBairro = candidatos.filter(
        (c) => c.b && bairroSimilarity(c.b, bairroNorm) >= 0.85,
      );
      if (porBairro.length) {
        poolDesempate = porBairro;
      } else if (cepNorm && opts.cepBairroIndex) {
        // #21 — Bairro declarado não bateu por texto em nada; antes de
        // abandonar o filtro, testa o bairro majoritário do CEP informado
        // (ver construirIndiceCepBairro) — só usa se esse bairro de fato
        // existir entre os candidatos desta via.
        const idxCB = opts.cepBairroIndex[String(codMunicipio)];
        const inferido = idxCB ? idxCB[cepNorm] : null;
        if (inferido) {
          const porCep = candidatos.filter((c) => c.b === inferido);
          if (porCep.length) { poolDesempate = porCep; bairroInferidoPorCep = inferido; }
        }
      }
    }
  }

  // --- Desempate dentro da rua ---
  let melhor = null, melhorPeso = -1;
  for (const c of poolDesempate) {
    const qMatch = q.quadra != null && c.q != null && q.quadra === c.q;
    const lMatch = q.lote   != null && c.l != null && q.lote   === c.l;
    const nMatch = q.numero != null && c.n != null && q.numero === c.n;
    const bMatch = !!(bairroNorm && c.b && bairroSimilarity(c.b, bairroNorm) >= 0.85);
    const cMatch = !!(cepNorm    && c.c && cepNorm    === c.c);
    let lAdj = false;
    if (!lMatch && q.lote != null && c.l != null) {
      const a = parseInt(q.lote, 10), b = parseInt(c.l, 10);
      if (!isNaN(a) && !isNaN(b)) lAdj = Math.abs(a - b) <= LOTE_ADJ;
    }
    // #3 — Menor g = mais preciso → bônus de desempate antes da densidade
    const gBonus = c.g ? Math.max(0, (5 - c.g) * 0.05) : 0;
    const peso =
      (qMatch ? 4 : 0) + (lMatch ? 4 : 0) + (nMatch ? 5 : 0) +
      (lAdj   ? 2 : 0) + (bMatch ? 1 : 0) + (cMatch ? 1 : 0) +
      gBonus +
      Math.min((c.k || 1) * 0.01, 0.9);
    if (peso > melhorPeso) {
      melhorPeso = peso;
      melhor = { c, qMatch, lMatch, nMatch, bMatch, cMatch, lAdj };
    }
  }

  // --- Decisão de cor ---
  // VERDE : via exata + (Q+L) ou número de porta
  // AZUL  : via exata + quadra confirmada
  // AMARELO: via forte, sem Q
  // LARANJA: via fuzzy >= GATE_FUZZY
  const exata = viaScore >= GATE_EXATO;
  const forte = viaScore >= GATE_FORTE;
  const m = melhor;
  let status, motivo;

  // Candeia — lote sem quadra identifica o imóvel quando a quadra está no próprio nome da via
  // (DF: "QNN 25 CONJUNTO B", lote 47) ou a via não tem quadras. Se o mesmo lote se repete longe na
  // via, o raio do verde (abaixo) rebaixa a cor.
  const loteSoQuadraNaVia = !m.nMatch && m.lMatch && q.quadra == null && m.c.q == null;
  if (exata && ((m.qMatch && m.lMatch) || m.nMatch || loteSoQuadraNaVia)) {
    status = "verde";
    motivo = m.nMatch ? "Via + número exato" : m.qMatch ? "Via + quadra + lote" : "Via + lote";
  } else if (exata && m.qMatch) {
    status = "azul";
    motivo = m.lMatch  ? "Via + quadra + lote parcial"
           : m.lAdj   ? "Via + quadra; lote adjacente"
           : m.cMatch ? "Via + quadra + CEP confirmado"
           :             "Via + quadra";
  } else if (forte) {
    status = "amarelo";
    motivo = "Via confirmada; sem quadra — eixo da rua";
  } else {
    status = "laranja";
    motivo = `Via similar (${viaScore.toFixed(2)}); confiança baixa`;
  }

  // #3 — Clamp de cor por NV_GEO_COORD do melhor candidato.
  // Evita ponto estimado/face de quadra aparecer como 🟢 "porta exata".
  const gBest = m.c.g || 1;
  const gCap  = G_COLOR_CAP[gBest];
  if (gCap) {
    const capIdx = _COLOR_ORDER.indexOf(gCap);
    const curIdx = _COLOR_ORDER.indexOf(status);
    if (curIdx < capIdx) {
      status = gCap;
      motivo += ` [coord ${gBest === 3 ? "estimada" : "face de quadra"}: teto ${gCap}]`;
    }
  }

  // #16 — Teto "laranja" quando a via usada foi o CRUZAMENTO, não a via
  // declarada no endereço: número/quadra/lote batendo contra os pontos da
  // via vizinha é coincidência, não confirmação real — nunca deixa passar
  // como verde/azul/amarelo só por isso.
  if (cruzamentoUsado) {
    const capIdx = _COLOR_ORDER.indexOf("laranja");
    if (_COLOR_ORDER.indexOf(status) < capIdx) status = "laranja";
    motivo = `Via "${q.via}" não encontrada; usando o cruzamento "${q.viaCruzamento}" como proxy — ${motivo}`;
  }

  // #19 — Transparência: quadra/lote confirmados vieram do campo Bairro
  // (que não era um bairro de verdade), não do endereço em si. O match em
  // si é legítimo (mesmo peso que quadra/lote vindos do endereço) — só
  // registra a origem incomum para quem lê o resultado entender a qualidade.
  if (bairroReaproveitadoQL) {
    motivo += " [quadra/lote reaproveitados do campo Bairro]";
  }
  if (bairroInferidoPorCep) {
    motivo += ` [bairro declarado não bateu; "${bairroInferidoPorCep}" inferido pelo CEP ${cepNorm}]`;
  }

  // --- Coordenada ---
  // Candeia — metodo diz de onde veio a coordenada (estável para quem consome; o motivo é texto livre).
  let coord, raio, metodo;
  let semAncora = false; // número estimado sem bairro nem CEP que confira na via
  const _bairroOk = new Map();
  const confere = (c) => {
    let b = false;
    if (bairroNorm && c.b) {
      b = _bairroOk.get(c.b);
      if (b === undefined) _bairroOk.set(c.b, b = bairroSimilarity(c.b, bairroNorm) >= 0.85);
    }
    return { bairro: b, cep: !!(cepNorm && c.c && cepNorm === c.c) };
  };
  if (status === "verde" || status === "azul") {
    // Coordenada direta do melhor candidato
    coord = { lat: m.c.la ?? m.c.lat, lon: m.c.lo ?? m.c.lon };
    if (status === "verde") {
      // Candeia — o mesmo número (ou quadra+lote) pode estar gravado em pontos distantes da mesma
      // chave de via (vias homônimas em localidades diferentes, ruído do CNEFE). O raio do verde é
      // a maior distância entre o ponto escolhido e os outros pontos com a mesma identificação.
      metodo = m.nMatch ? "numero" : m.qMatch ? "quadra_lote" : "lote";
      const iguais = poolDesempate.filter((c) => (m.nMatch
        ? c.n != null && c.n === q.numero
        : m.qMatch ? c.q != null && c.l != null && c.q === q.quadra && c.l === q.lote
        : c.l != null && c.l === q.lote));
      raio = 0;
      const maisLonge = () => Math.round(iguais.reduce((r, c) => Math.max(r, _haversine(coord.lat, coord.lon, c.la ?? c.lat, c.lo ?? c.lon)), 0));
      raio = maisLonge();
      // Candeia — número repetido longe na mesma via: fica a ocorrência cercada pelos números vizinhos.
      if (m.nMatch && raio > RAIO_VERDE_MAX && !ehRodovia) {
        const viz = posicaoPorVizinhos(candidatos, q.numero, confere, true);
        if (viz) { coord = viz.coord; raio = maisLonge(); }
      }
      // Medido no benchmark: verde com raio 0 erra > 1 km em 0,6%; com raio entre 100 m e 1 km
      // só 38% a 62% ficam a <= 100 m; acima de 1 km, 25% erram > 1 km (pior que o amarelo).
      if (raio > RAIO_VERDE_LARANJA) {
        status = "laranja";
        motivo += ` [mesma identificação em pontos a até ${raio} m: via homônima ou ruído do CNEFE]`;
      } else if (raio > RAIO_VERDE_MAX) {
        status = "amarelo";
        motivo += ` [mesma identificação em pontos a até ${raio} m]`;
      }
    } else {
      // azul também sai de verde rebaixado pelo teto de NV_GEO_COORD 3 (coordenada estimada)
      metodo = m.nMatch ? "numero" : m.qMatch && m.lMatch ? "quadra_lote" : "quadra";
      raio = raioIncerteza(coord, candidatos.filter((c) => c.q === q.quadra));
    }
  } else {
    metodo = "eixo";
    // #7 amarelo e #9 laranja: geomedoid para garantir ponto on-street.
    // Candeia — restringe ao CEP informado quando a via tem pontos nele (rua longa costuma
    // trocar de CEP por trecho): +0,7 a +1,9 ponto em <=100 m no benchmark.
    let pool = candidatos;
    if (cepNorm) {
      const mesmoCep = candidatos.filter((c) => c.c === cepNorm);
      if (mesmoCep.length) pool = mesmoCep;
    }
    // Candeia — a via casou só por semelhança (digitação: "Avenida Tpi" → "tupi"), mas o número de
    // porta (ou quadra e lote) existe nela: usa o ponto do número em vez do eixo. A cor continua a
    // da via (amarelo/laranja), porque o número pode coincidir numa rua errada.
    // Medido (rodada 9): digitação 71,4 → 73,7% até 100 m; sem exigir bairro/CEP abaixo de
    // GATE_FORTE, o cenário B piorava 0,1 ponto acima de 1 km.
    let porNumero = false;
    if (!exata && !cruzamentoUsado && (m.nMatch || (m.qMatch && m.lMatch)) &&
        (forte || m.bMatch || m.cMatch)) {
      coord = { lat: m.c.la ?? m.c.lat, lon: m.c.lo ?? m.c.lon };
      const iguais = poolDesempate.filter((c) => (m.nMatch ? c.n != null && c.n === q.numero
        : c.q != null && c.l != null && c.q === q.quadra && c.l === q.lote));
      raio = 0;
      for (const c of iguais) raio = Math.max(raio, _haversine(coord.lat, coord.lon, c.la ?? c.lat, c.lo ?? c.lon));
      raio = Math.round(raio);
      metodo = m.nMatch ? "numero" : "quadra_lote";
      motivo += " [número confere numa via achada por semelhança]";
      porNumero = true;
    }
    // Candeia — número que não está no índice: interpola entre os vizinhos do mesmo lado.
    let interp = null;
    // Só com a via casada exata: em via achada por semelhança (digitação, nome parecido) a
    // interpolação dava um ponto preciso na rua errada (71% acima de 1 km no benchmark).
    if (q.numero != null && !ehRodovia && !m.nMatch && exata && !cruzamentoUsado) {
      const metrica = !_RE_SEM_METRICA.test(viaKey) && !(m.c.tp && _RE_SEM_METRICA.test(m.c.tp));
      const viz = metrica ? posicaoPorVizinhos(candidatos, q.numero, confere) : null;
      if (viz && viz.raio <= RAIO_VIZINHOS_MAX) {
        interp = viz;
        semAncora = !viz.ancorado;
      }
    }
    if (q.numero != null && !ehRodovia && !m.nMatch && exata && !cruzamentoUsado && !interp) {
      let poolInterp = pool;
      if (bairroNorm) {
        const fb = pool.filter((c) => c.b && bairroSimilarity(c.b, bairroNorm) >= 0.85);
        if (fb.length) poolInterp = fb;
      }
      interp = interpolarNumero(poolInterp, q.numero);
    }
    if (porNumero) {
      // coordenada já definida pelo ponto do número
    } else if (interp) {
      ({ coord, raio } = interp);
      metodo = "interpolacao";
      motivo = interp.ponto
        ? `Número não está no índice; posição estimada pelos vizinhos (perto do ${interp.ponto.n})`
        : `Número interpolado entre ${interp.vizinhos[0]} e ${interp.vizinhos[1]}`;
    } else {
      // Candeia — o km só aproxima o ponto do trecho; nunca confirma porta: o número gravado no CNEFE
      // em rodovia ora é km, ora é porta, e não dá para saber qual. Por isso o raio é o da via toda.
      const usaKm = ehRodovia && q.km != null && !Number(q.numero);
      ({ coord, raio } = geomedoidComRaio(pool, bairroNorm, q.quadra, ehRodovia, usaKm ? String(Math.round(q.km)) : q.numero, snExplicito));
      if (usaKm && coord) raio = raioIncerteza(coord, pool);
    }
    if (!coord) { coord = { lat: m.c.la ?? m.c.lat, lon: m.c.lo ?? m.c.lon }; raio = null; }
    if (status === "amarelo" && raio == null) {
      // Candeia — menos de 3 pontos no trecho: a extensão da via é desconhecida (30% acima de 1 km
      // no benchmark, contra 2% a 4% do amarelo com raio conhecido).
      status = "laranja";
      motivo += " [poucos pontos indexados na via: extensão desconhecida]";
    }
  }

  // #22 — Via "passou" no score (amarelo/laranja) mas o bairro não bateu em
  // nada — nem por texto, nem pelo CEP restrito aos candidatos DESTA via
  // (#21 acima só ajuda quando a via certa tem pontos no bairro certo; se a
  // via em si está errada — ex.: uma rua não indexada que caiu em outra
  // só por prefixo comum — não tem ponto nenhum dela no bairro
  // declarado). Antes de aceitar, testa se o CEP informado tem alternativa
  // indexada em QUALQUER via cujo bairro majoritário bate com o declarado.
  // Município pequeno de interior costuma ter 1-2 CEPs cobrindo a cidade
  // inteira — aí "alternativa por CEP" só cairia perto do centro, pior que
  // a rua errada; por isso só usa quando o CEP for uma fração pequena do
  // total de pontos indexados do município (em cidade grande um CEP cobre
  // perto de 1% dos pontos; em cidade pequena de CEP único, quase 100%).
  const LIMIAR_CEP_GENERICO = 0.1;
  let bairroMatchFinal = m.bMatch;
  let bairroIndexadoFinal = m.c?.b || "";
  let candidatosNaRuaFinal = candidatos.length;
  // Candeia: só no eixo da rua; verde rebaixado por número repetido mantém o ponto do número.
  if ((status === "amarelo" || status === "laranja") && (metodo === "eixo" || semAncora) && !m.bMatch &&
      cepNorm && bairroNorm && opts.cepIndex && opts.cepBairroIndex && opts.totalPontosPorMunicipio) {
    const pontosCep = ((opts.cepIndex[String(codMunicipio)] || {})[cepNorm]) || [];
    const totalMun  = opts.totalPontosPorMunicipio[String(codMunicipio)] || 0;
    const fracaoCep = totalMun ? pontosCep.length / totalMun : 1;
    if (pontosCep.length && fracaoCep <= LIMIAR_CEP_GENERICO) {
      const bairroGeralPorCep = ((opts.cepBairroIndex[String(codMunicipio)] || {})[cepNorm]) || null;
      if (bairroGeralPorCep && bairroSimilarity(bairroGeralPorCep, bairroNorm) >= GATE_FORTE) {
        const { coord: coordCep, raio: raioCep } = geomedoidComRaio(pontosCep, bairroNorm, q.quadra, false, null);
        if (coordCep) {
          coord = coordCep;
          raio = raioCep;
          metodo = "cep";
          status = "laranja";
          bairroMatchFinal = true;
          bairroIndexadoFinal = bairroGeralPorCep;
          candidatosNaRuaFinal = pontosCep.length;
          motivo = `Via "${viaKey}" aceita por score mas bairro não confere; ${pontosCep.length} ponto(s) do CEP ${cepNorm} (bairro "${bairroGeralPorCep}") usado(s) como proxy — ${motivo}`;
        }
      }
    }
  }

  // Candeia — `raio` até aqui é só a dispersão dos pontos do índice; vira o raio medido contra
  // coordenadas de fora do CNEFE, conforme o que confere na consulta. A cor acompanha o raio.
  const bruto = raio;
  const sit = situacao({
    metodo, bruto, exata,
    bairro: bairroNorm ? bairroMatchFinal : null,
    cep: cepNorm ? m.cMatch : null,
    bairros: new Set(candidatos.map((c) => c.b).filter(Boolean)).size,
  });
  raio = raioCalibrado(sit, bruto);
  if (status === "verde" && sit === "numero_homonimo") {
    status = "amarelo";
    motivo += " [bairro e CEP não conferem, e o nome da rua se repete em vários bairros]";
  }
  if (status === "amarelo" && raio > RAIO_AMARELO_MAX) {
    status = "laranja";
    motivo += ` [raio de incerteza ~${raio} m]`;
  }

  return {
    status, motivo, viaScore, viaKey,
    via: q.via, quadra: q.quadra, lote: q.lote, casa: q.casa, numero: q.numero, km: q.km,
    ehRodovia,
    coord, raio, metodo: cruzamentoUsado ? "cruzamento" : metodo, bairroMatch: bairroMatchFinal, cepMatch: m.cMatch,
    bairroIndexado: bairroIndexadoFinal,
    candidatosNaRua: candidatosNaRuaFinal, _q: q, _incerteza: { situacao: sit, bruto },
  };
}
