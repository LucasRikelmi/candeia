// Candeia — raio calibrado com referência de fora do CNEFE.
//
// O motor mede a dispersão dos pontos do índice em volta da resposta (`bruto`). Sozinha ela não diz o
// erro: vale 0 quando o número existe no índice, não vê a distância da porta até o prédio e ignora se
// o bairro informado confere. Aqui ela vira o raio que cobre cerca de 80% dos erros medidos contra
// postos (ANP), locais de votação (TSE) e o cadastro de Belo Horizonte, as três bases com o mesmo
// peso: raio = a + b × bruto, com a e b por situação. Ajuste em metade da amostra, medição na outra
// (docs/ARQUITETURA.md, "Raio e confiança com referência independente"; bench/calibrar.mjs --ajustar).
export const RAIO_COBERTURA = 0.8;

// situação → [a, b], em metros. Ajuste arredondado. `numero` ficou em 35 e não 30: com 30, postos e locais
// de votação cobriam só 74% e 66%, e Belo Horizonte 95%.
export const RAIO_AJUSTE = {
  numero: [35, 0.25],            // número (ou quadra e lote) no índice, sem repetição a mais de 100 m
  numero_homonimo: [100, 1],     // idem, mas bairro/CEP não conferem e o nome da rua existe em 4+ bairros
  numero_repetido: [150, 0.5],   // o mesmo número aparece a mais de 100 m
  numero_similar: [40, 0.25],    // via achada por semelhança, bairro confere
  numero_similar_sem_bairro: [125, 1],
  vizinhos: [40, 1],             // posição estimada pelos vizinhos, bairro ou CEP confere
  vizinhos_sem_bairro: [60, 1.25], // nem bairro nem CEP informados
  vizinhos_contradiz: [3000, 1], // informados, e nenhum confere
  rua: [250, 0.85],              // ponto da rua, bairro confere, nome em um bairro só
  rua_homonima: [700, 0.85],     // bairro confere, mas o nome existe em mais de um
  rua_sem_bairro: [500, 0.6],    // bairro não informado, nome exato em um bairro só
  rua_sem_bairro_incerta: [2000, 1], // bairro não informado, nome em vários bairros ou só parecido
  rua_contradiz: [4000, 1],      // o bairro informado não confere
  cep: [700, 1.25],
  quadra: [35, 1.15],            // sem amostra independente: margem antiga mais a distância porta-prédio
};
export const HOMONIMO_MIN_BAIRROS = 4;
const RAIO_REPETIDO_M = 100;

// exata: nome da via casou inteiro. bairro/cep: true (confere), false (não confere), null (não informado).
// bairros: em quantos bairros o nome da via existe no município.
export function situacao({ metodo, bruto, exata, bairro, cep, bairros }) {
  const confere = bairro === true || cep === true;
  const contradiz = !confere && (bairro === false || cep === false);
  if (metodo === "numero" || metodo === "quadra_lote" || metodo === "lote") {
    if (!exata) return bairro === true ? "numero_similar" : "numero_similar_sem_bairro";
    if (bruto > RAIO_REPETIDO_M) return "numero_repetido";
    return contradiz && bairros >= HOMONIMO_MIN_BAIRROS ? "numero_homonimo" : "numero";
  }
  if (metodo === "interpolacao") return confere ? "vizinhos" : contradiz ? "vizinhos_contradiz" : "vizinhos_sem_bairro";
  if (metodo === "cep" || metodo === "quadra") return metodo;
  if (bairro === true) return bairros > 1 ? "rua_homonima" : "rua";
  if (bairro === false) return "rua_contradiz";
  return exata && bairros <= 1 ? "rua_sem_bairro" : "rua_sem_bairro_incerta";
}

export function raioCalibrado(sit, bruto) {
  const c = RAIO_AJUSTE[sit];
  return bruto == null || !c ? null : Math.round(c[0] + c[1] * bruto);
}
