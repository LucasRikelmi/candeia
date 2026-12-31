// Monta frases de treino rotuladas a partir de endereços em campos. Texto sintético: as frases saem de
// uma gramática escrita à mão, não de gente. Formato: "moro na [r rua x] [n 12] em [c cidade]".
export function sorteador(semente) { let a = semente >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; }; }
const ESTADO = { AC: "acre", AL: "alagoas", AM: "amazonas", AP: "amapá", BA: "bahia", CE: "ceará", DF: "distrito federal", ES: "espírito santo", GO: "goiás", MA: "maranhão", MG: "minas gerais", MS: "mato grosso do sul", MT: "mato grosso", PA: "pará", PB: "paraíba", PE: "pernambuco", PI: "piauí", PR: "paraná", RJ: "rio de janeiro", RN: "rio grande do norte", RO: "rondônia", RR: "roraima", RS: "rio grande do sul", SC: "santa catarina", SE: "sergipe", SP: "são paulo", TO: "tocantins" };
const LUGAR = "casa|loja|escola|igreja|padaria|farmácia|clínica|oficina|firma|empresa|sede|obra|chácara|creche|academia|pizzaria|barbearia|imobiliária|delegacia|quadra de esportes|agência|lanchonete|borracharia|república|festa|reunião|consulta|entrevista|aula|mudança|entrega|vaga|kitnet|casa da minha tia|casa do meu irmão|casa da minha sogra|loja do seu $p|salão da $p|consultório da dra $p|escritório do dr $p|sala de aula|antiga prefeitura|autoescola|cafeteria|papelaria|marcenaria|ótica".split("|");
const REF = "do mercado|da igreja matriz|do posto de gasolina|da praça|do hospital|da escola estadual|do supermercado|da padaria do $p|do campo de futebol|do correio|da delegacia|do terminal|da ponte|do cemitério|da prefeitura|do fórum|do banco do brasil|da lotérica|do posto de saúde|da linha do trem|da caixa d'água|do ginásio|da upa|do atacadão".split("|");
const PERTO = "perto|próximo|ao lado|em frente|na frente|atrás|depois|antes|pertinho|do lado|de frente|a duas quadras|logo depois|na esquina|uns 200 metros".split("|");
const ABRE = ["", "", "", "", "", "oi,", "olá", "bom dia,", "boa noite!", "opa,", "então,", "olha,", "moço,", "alô,", "por favor,", "gente,", "ei", "beleza?"];
const VERBO = ["moro", "eu moro", "a gente mora", "minha irmã mora", "o $l é", "a $l é", "a $l fica", "o $l fica", "fica", "é", "estou", "tô", "estamos", "vou estar", "trabalho", "ela trabalha", "nasci", "abriu uma $l", "tem uma $l", "aconteceu um acidente", "caiu um poste", "faltou luz", "preciso de um táxi", "manda o carro", "quero receber", "entregar", "pode entregar", "deixa a encomenda", "retirar o pacote", "buscar a $p", "me pega", "me encontre", "vamos nos ver", "comprei um terreno", "aluguei uma $l", "a nova sede está", "o serviço vai ser", "o evento acontece", "a coleta será", "cadastrar cliente", "parei", "passei", "tem vaga", "vende-se $l", "atendo", "o motoboy está", "a equipe está"];
const PERGUNTA = ["onde fica", "onde é", "como chego", "como chegar", "qual o caminho", "sabe onde fica", "me diz onde é", "procuro", "estou procurando", "quero ir", "preciso ir", "preciso chegar", "localiza", "localizar", "acha pra mim", "me mostra no mapa", "buscar", "traçar rota até", "tem como ir", "qual a coordenada", "quanto dá a corrida", "queria achar", "marca no mapa"];
const ROTULO_END = ["endereço:", "meu endereço é", "o endereço é", "end.", "endereço completo:", "endereço novo:", "o endereço certo é", "anota aí:", "segue o endereço:", "local:", "destino:", "origem:", "obra:", "cliente $p,", "$l:", "$p -", "pedido 4$9:", "nota fiscal 3$9,"];
const FIM = ["", "", "", "", "", "", ", valeu", ", ok?", ". obrigada", ", por gentileza", "?", "?", ", tá bom", ", urgente", ", amanhã às 8h", " às 15h", ", de manhã", ", falar com $p", ", casa azul", ", portão branco", ", tocar a campainha", ", tem cachorro", ", desde 2019", ", é urgente", ", falar com o porteiro", ", prédio novo", ", casa de esquina", ", se der", " ainda hoje", " até as 18h", ", telefone fixo", ", segundo o $p", " que eu lembro", ", acho", ", se não me engano", ", sobe a ladeira", ", não é a outra", ", $l $p", ", $l nova", " depois do almoço", " e depois vamos embora", ", pode subir", " no interior", ", zona norte", " faz tempo", ", $l do $p", ", depois eu explico", " e estava lotado", " mesmo"];
const TIPO = /^(rua|avenida|travessa|alameda|praca|praça|rodovia|estrada)\s+(?=\S)/i;
const ABREV = { rua: ["r", "r.", "rua"], avenida: ["av", "av.", "avenida"], travessa: ["tv", "trav.", "travessa"], alameda: ["al.", "alameda"], praca: ["pça", "praça"], rodovia: ["rod.", "rodovia"], estrada: ["est.", "estrada"] };
const TIT = [["doutor", "dr"], ["professor", "prof"], ["professora", "profa"], ["coronel", "cel"], ["presidente", "pres"], ["marechal", "mal"], ["general", "gal"], ["padre", "pe"], ["governador", "gov"], ["jardim", "jd"], ["vila", "vl"], ["parque", "pq"], ["residencial", "res"], ["santa", "sta"], ["santo", "sto"], ["nossa senhora", "n sra"]];

export function gerar(x, cid, outros, r) {
  const de = (l) => l[Math.floor(r() * l.length)], q = (p) => r() < p;
  const limpa = (s) => s.toLowerCase().replace(/[[\]()]/g, " ").replace(/[:;,]/g, " ").replace(/\s+/g, " ").trim();
  const nome = () => { const o = de(outros); const w = limpa(o.logradouro).split(" ").filter((t) => /^[a-z]{4,}$/.test(t)); return w.length ? de(w) : "ana"; };
  const enche = (s) => s.replace(/\$l/g, () => de(LUGAR)).replace(/\$p/g, () => (q(0.4) ? nome() : de(["joão", "ana", "carlos", "lúcia", "paulo", "rita", "josé", "márcia"]))).replace(/\$9/g, () => Math.floor(r() * 900));
  const abr = (s) => TIT.reduce((t, [a, b]) => (q(0.3) ? t.replace(new RegExp(`(^|\\s)${a}(?=\\s)`), `$1${b}`) : t), s);
  const erra = (s) => s.split(" ").map((w) => { if (!/^[a-z]{5,}$/.test(w) || !q(0.05)) return w; const i = 1 + Math.floor(r() * (w.length - 2)); return q(0.5) ? w.slice(0, i) + w.slice(i + 1) : w.slice(0, i) + w[i] + w.slice(i); }).join(" ");
  let rua = limpa(`${x.tipo} ${x.logradouro}`).replace(/\b(\S+) \1\b/g, "$1").replace(/\b(?:km|quadra|qd|lote) ?\d.*$/, "").trim() || limpa(x.logradouro);
  const m = rua.match(TIPO), tp = m ? m[1].replace("ç", "c") : null;
  let nomeRua = m ? rua.slice(m[0].length) : rua, comTipo = !m || q(0.68);
  if (/^[a-z0-9]{1,3}$/.test(nomeRua)) comTipo = true;
  // tira o começo do nome às vezes: "rua vargas"
  const w = nomeRua.split(" "); if (w.length >= 3 && q(0.08) && !/^d[aeo]s?$/.test(w[1])) nomeRua = w.slice(1).join(" ");
  rua = `[r ${erra(abr((comTipo && tp ? de(ABREV[tp]) + " " : "") + nomeRua))}]`;
  const num = limpa(x.numero), nn = /^\d+$/.test(num) && +num > 0 ? String(+num) : null;
  const N = nn ? (q(0.55) ? "" : de(["número ", "numero ", "é o número ", "n ", "nº ", "n. ", "num ", "no número ", "casa ", "nr "])) + `[n ${nn}]` : q(0.3) ? de(["sem número", "s/n", "não tem número"]).replace("s/n", "[n s/n]") : "";
  const kRot = de(["apto #", "ap #", "apartamento #", "bloco &", "sala #", "casa #", "loja #", "quadra # lote #", "qd # lt #", "bloco & apto #", "fundos", "térreo", "sobrado", "#o andar", "andar #", "box #", "torre &", "km #", "segundo andar", "casa &", "galpão #"]);
  const K = q(0.22) ? `[k ${kRot.replace(/#/g, () => 1 + Math.floor(r() * (q(0.7) ? 40 : 900))).replace(/&/g, () => (q(0.5) ? "abcdef"[Math.floor(r() * 6)] : 1 + Math.floor(r() * 9)))}]` : "";
  const b0 = limpa(x.bairro), temB = b0 && q(0.7);
  const B = temB ? (b0 === "centro" && q(0.4) ? de(["no ", "bem no ", "aqui no ", "lá no "]) : de(["", "", "", "bairro ", "no bairro ", "no ", "na ", "bairro do ", "lá no ", "setor: "])) + `[b ${erra(abr(b0))}]` : "";
  const nomeC = cid.nome.toLowerCase(), uf = de([cid.uf.toLowerCase(), cid.uf.toLowerCase(), ESTADO[cid.uf]]);
  const temC = q(0.88), U = q(0.3) ? de([" ", ", ", "/", " - ", "-", " no "]).replace(" no ", " ") + `[u ${uf}]` : "";
  const C = temC ? (temB && b0 === "centro" && q(0.3) ? "de " : de(["", "", "em ", "em ", "em ", "no ", "na ", "lá na ", "lá no ", "aqui em ", "lá em ", "la em ", "cidade de ", "cidade ", "que fica em ", "é em "])) + `[c ${erra(nomeC)}]${U}` : "";
  const ref = () => `${de(PERTO)} ${de(["", ""])}${enche(de(REF))}`.replace(/ +/g, " ");
  const REFc = q(0.25) ? ref() : "";
  const cep = x.cep && q(0.08) ? (q(0.5) ? "cep " : "") + x.cep.slice(0, 5) + "-" + x.cep.slice(5) : "";
  const s = () => de(seco ? [" "] : [" ", " ", ", ", ", ", " - ", ". "]);
  const junta = (l) => l.filter(Boolean).reduce((a, b) => (a ? a + s() + b : b), "");
  const na = comTipo && tp && !["praca"].includes(tp) || !tp ? de(["na ", "na ", "ali na ", "aqui na ", "lá na ", "na "]) : de(["na ", "na ", "ali na ", "na rua ", "rua ", "na avenida "]);
  const seco = q(0.25), o = r();
  const corpo = o < 0.62 ? junta([rua + (N ? de([" ", ", ", " "]) + N : ""), K, ...(q(0.3) ? [REFc, B] : [B, REFc].slice(0, 2)), C, cep])
    : o < 0.72 ? junta([C, B, rua + (N ? de([" ", ", "]) + N : ""), K, REFc]) : o < 0.8 ? junta([B, C, rua, N, K, REFc]) : o < 0.86 ? junta([rua, B, N, C, REFc])
      : o < 0.9 && nn ? junta([`no [n ${nn}] da ${rua}`, B, C, REFc]) : o < 0.94 ? junta([K, N, rua, B, C]) : junta([rua, C, N, K, B, REFc]);
  const comecaRua = corpo.startsWith(rua), k = r();
  let frase;
  if (k < 0.45) frase = `${de(ABRE)} ${enche(de(VERBO))}${comecaRua ? " " + na : q(0.5) ? " em " : ", "}${corpo}`;
  else if (k < 0.65) frase = `${de(ABRE)} ${enche(de(PERGUNTA))} ${comecaRua ? de(["", "a ", "na ", "até a ", "essa ", "a rua que se chama ", "uma rua chamada ", "a rua ", "aquela "]) : ""}${corpo}`;
  else if (k < 0.8) frase = `${de(ABRE)} ${enche(de(ROTULO_END))} ${corpo}`;
  else frase = corpo;
  return (frase + enche(de(FIM))).replace(/\s+/g, " ").replace(/ ,/g, ",").replace(/em em |em (?=lá|la em|aqui|no |na |cidade|que|é em)/g, "").trim();
}
