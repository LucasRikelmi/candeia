// Candeia — `confianca`: fração de respostas com a mesma cor e faixa de raio que ficaram até 100 m e
// acima de 1 km do ponto certo (tabela gerada por bench/calibrar.mjs).
//
// fonte "independente": medida contra coordenadas de fora do CNEFE (ANP, TSE e prefeitura de Belo
// Horizonte). fonte "cnefe": quadra e lote quase não aparecem nessas bases; o número vem do benchmark
// sobre o próprio CNEFE e é otimista.
import { CALIBRACAO, CALIBRACAO_CNEFE } from "./calibracao_tabela.js";

export const FAIXAS_RAIO = [50, 100, 250, 500, 1000, 3000];
const METODOS_CNEFE = new Set(["quadra_lote", "lote", "quadra"]);

export function faixaRaio(raio) {
  if (raio == null) return "?";
  for (const t of FAIXAS_RAIO) if (raio <= t) return `<=${t}`;
  return `>${FAIXAS_RAIO[FAIXAS_RAIO.length - 1]}`;
}

// { ate100m, acima1km, amostra, fonte } ou null quando a cor não tem célula medida.
export function confiancaDe(status, raio, metodo) {
  const cnefe = METODOS_CNEFE.has(metodo) || (status === "azul" && metodo == null);
  const t = cnefe ? CALIBRACAO_CNEFE : CALIBRACAO;
  const c = t[`${status}|${faixaRaio(raio)}`] || t[status];
  return c ? { ate100m: c[0], acima1km: c[1], amostra: c[2], fonte: cnefe ? "cnefe" : "independente" } : null;
}
