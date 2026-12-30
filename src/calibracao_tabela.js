// GERADO por bench/calibrar.mjs — não editar à mão.
// chave "cor|faixa de raio" (ou só "cor") → [P(erro <= 100 m), P(erro > 1 km), endereços]
// CALIBRACAO: coordenadas de fora do CNEFE (ANP, TSE, prefeitura de BH), 1999 endereços.
export const CALIBRACAO = { "amarelo": [ 0.67, 0.047, 552 ], "amarelo|<=100": [ 0.806, 0.022, 209 ], "amarelo|<=250": [ 0.704, 0.067, 299 ], "amarelo|<=500": [ 0.375, 0.044, 162 ], "laranja": [ 0.18, 0.448, 913 ], "laranja|<=1000": [ 0.362, 0.09, 308 ], "laranja|<=3000": [ 0.075, 0.423, 357 ], "laranja|>3000": [ 0.136, 0.616, 595 ], "laranja|?": [ 0.175, 0.423, 77 ], "verde": [ 0.953, 0.005, 786 ], "verde|<=50": [ 0.954, 0.005, 772 ], "vermelho": [ 0, 0.981, 174 ], "vermelho|?": [ 0, 0.981, 174 ] };
// CALIBRACAO_CNEFE: só quadra e lote, no benchmark sobre o próprio CNEFE (2676 respostas).
export const CALIBRACAO_CNEFE = { "amarelo": [ 0.698, 0.02, 149 ], "azul": [ 0.842, 0.026, 507 ], "laranja": [ 0.807, 0.143, 119 ], "verde": [ 0.995, 0.001, 1901 ], "verde|<=50": [ 0.995, 0.001, 1852 ] };
