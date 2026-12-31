# Frase comum e opções de endereço

Dois recursos opcionais, disponíveis a partir da v1.4.0 e medidos em 2026-12-31 sobre a versão 1.3.2. O motor e `geocodificarLinha` não mudaram.

- **`listarOpcoes`** (`src/opcoes.js`, sem modelo): quando o endereço escrito serve para mais de um lugar, devolve os lugares em vez de escolher um.
- **`buscarEndereco`** (`src/interprete.js`, com modelo): lê uma frase comum e entrega as opções.

```js
import { criarGeocodificador, prepararMunicipios } from "candeia";
import { buscarEndereco, carregarModelo } from "candeia/linguagem";

const modelo = carregarModelo(await (await fetch("/modelo/linguagem.json")).json());
const r = await buscarEndereco(geo, "moro na rua 8, lá em Goiânia", { modelo, municipios });
r.perguntar; // true: há mais de um lugar possível
r.falta;     // "bairro": o que resolveria a dúvida
r.opcoes;    // até 6 lugares, cada um com rua, bairros, ponto e raio
r.bairros;   // os bairros de todas as opções empatadas, para quando a lista é longa
r.ignorado;  // ["perto do hospital"]: o que foi escrito e não entrou na busca
r.foraDoIndice; // códigos de cidades lidas que o índice não tem (quase sempre vazio)
```

## Quem faz o quê

O modelo só diz que palavras são rua, número, complemento, bairro, cidade e UF. Rua, bairro e ponto de cada opção saem do índice, então ele não tem como sugerir uma rua que não existe. As regras de `linha.js` e o modelo propõem leituras, e ganha a que o índice mais confirma.

Uma rua vira dois lugares quando há mais de 300 m sem ponto entre os trechos (2 km dentro do mesmo bairro). Rodovia é sempre um lugar só. A dúvida fica entre as opções que conferem com tudo o que a melhor confere: nome, bairro, CEP e número.

**Sobra no nome da rua.** Em "rua 01 residencial aquarelle" nenhuma rua tem esse nome inteiro. Nesse caso a lista pergunta ao motor, que sabe tirar a sobra, e usa a via que ele achar. Ela vale menos que um nome limpo, para a leitura melhor ganhar quando existir.

**Esquina.** "Rua X esquina com rua Y", "esq. c/ Y", "na esquina da X com a Y" e "rua X com rua Y" são lidos como rua X com `cruzamento` Y (`src/esquina.js`). O ponto é onde os pontos das duas ruas no índice mais se aproximam, aceito até 120 m, com `metodo: "cruzamento"` e `cruzamentoConfere: true`. A esquina também resolve qual das ruas de mesmo nome é a certa. Se o número da porta está no índice, vale o ponto do número. Quando as duas ruas se encontram em lugares a mais de 400 m um do outro, cada encontro é uma opção. Sem o modelo, passe `campos.cruzamento` a `listarOpcoes`.

**O que não foi usado.** `ignorado` traz os trechos de referência ("perto do hospital") e a esquina que não se confirmou, para a tela poder avisar. Vazio não garante que tudo foi usado: ele só reconhece as expressões de referência mais comuns.

## O modelo

Perceptron estruturado com média, sobre a palavra, as vizinhas, a pontuação, a forma e uma lista de municípios. Pesos inteiros de 8 bits, leitura por Viterbi, JavaScript puro, sem dependência. São 306 KB (150 KB com gzip) e não precisa de servidor.

Tempo medido no Chromium 159 numa máquina virtual, 151 frases, sem contar rede. As duas últimas colunas são a mesma máquina com a CPU freada pelo navegador, não um celular de verdade:

| | CPU normal | 4x mais lenta | 6x mais lenta |
|---|---|---|---|
| Montar o modelo já baixado | 5 ms | 14 ms | 15 ms |
| Preparar a lista de municípios | 12 ms | 92 ms | 96 ms |
| Ler uma frase, mediana (95% abaixo de) | 5 (34) ms | 21 (150) ms | 29 (162) ms |

Além do modelo, a leitura precisa da lista de municípios e, para achar o ponto, do arquivo da cidade: esse download é o que pesa na primeira busca.

O treino usa 40 mil frases montadas por `bench/linguagem_natural/gerar.mjs` com 6.259 endereços dos [dados abertos do CNPJ](https://dados.gov.br/dados/conjuntos-dados/cadastro-nacional-da-pessoa-juridica---cnpj) (Receita Federal, arquivo de 2026-12, Creative Commons Atribuição): só estabelecimentos ativos, sem MEI, empresário individual e pessoa física. Leva cerca de 20 segundos. Os endereços não estão no repositório, e os pesos não os guardam em texto.

## Resultado

**Frase comum.** 151 frases escritas uma a uma antes do treino, com endereços do CNPJ de cidades que não entraram no treino. 70 serviram para ajustar e 81 ficaram reservadas, com os erros nunca lidos. Destas, 79 têm ponto na leitura perfeita. "Mesmo ponto" é ficar a até 100 m do ponto da leitura perfeita:

| 79 frases reservadas | Mesmo ponto |
|---|---|
| `geocodificarLinha` | 36,7% (sem resposta em 54,4%) |
| Regras + opções | 43,0% |
| Só o modelo + opções | 73,4% |
| **Regras e modelo, índice escolhe** (`buscarEndereco`) | **89,9%** (IC 95%: 81 a 95) |

As 81 reservadas entraram em duas medições agregadas antes da final, as duas com o modelo ainda sem as regras (79,7% na primeira versão).

**Endereço escrito do jeito comum** (primeira versão, antes das correções abaixo). 200 endereços de teste nas 12 formas de [LINHA_UNICA.md](LINHA_UNICA.md), em % de textos com ponto diferente da separação perfeita:

| Formas | `geocodificarLinha` | `buscarEndereco` |
|---|---|---|
| 9 comuns | 2,3 | 2,8 |
| 3 de estresse | 7,6 | 8,7 |

A diferença nas comuns são 17 textos piores e 7 melhores em 1.687. Os 17 vêm de só 6 endereços, e em 13 deles a leitura final é igual à das regras: quem falha é `listarOpcoes`, que não acha a rua quando sobra texto no nome dela ("rua 01 residencial aquarelle"), caso em que o motor ainda responde.

O modelo sozinho piorava muito as formas comuns no ajuste (9,0% contra 1,5% das regras). Por isso as regras continuam, e para endereço já bem escrito `geocodificarLinha` segue sendo a melhor escolha.

**Esquina, contra coordenada de fora do CNEFE** (2026-12-31). 340 endereços com esquina escrita, da ANP e do TSE, do lado de desenvolvimento da validação. 135 serviram para ajustar e 205, de outros municípios, foram medidos uma vez com o código congelado. O texto leva bairro e cidade:

| 205 esquinas novas | até 100 m | até 200 m | até 500 m | mais de 1 km |
|---|---|---|---|---|
| Ignorando a esquina | 37,6% (IC 95%: 31 a 44) | 58,0% | 75,6% | 17,1% |
| **Usando a esquina** | **64,9%** (58 a 71) | 79,0% | 85,9% | 9,8% |

Passaram a ficar até 100 m 64 endereços e deixaram de ficar 8. A esquina se confirmou no índice em 152 dos 205 (74%); nesses, 78,9% ficam até 100 m. O raio informado para o ponto de esquina é 120 m e cobriu 84% dos casos.

**Esquina sem vírgula antes da cidade** ("avenida paulista esquina com rua augusta são paulo"). O modelo às vezes corta a segunda rua no lugar errado ("rua augusta são"). Agora, se esse corte não acha a esquina, vale o corte pelo nome de município. Nas mesmas 205 esquinas, sem bairro e sem pontuação nenhuma, até 100 m:

| Fim do texto | Antes | Depois | Melhoram / pioram |
|---|---|---|---|
| só a cidade | 51,7% | 59,5% | 17 / 1 |
| cidade e UF | 54,1% | 59,5% | 12 / 1 |
| com vírgula antes da cidade | 59,0% | 59,5% | 1 / 0 |

A correção foi ajustada nas outras 135 esquinas, mas as 205 já tinham sido medidas uma vez: não são amostra nova.

**Sobra no nome da rua, em amostra nova** (2026-12-31). 600 endereços do CNPJ de cidades fora do treino, nas 12 formas (7.200 textos), medidos uma vez com o código congelado. Textos sem nenhuma opção caíram de 502 para 343. Em % de textos com ponto diferente da referência:

| Referência | Formas | Antes | Depois | Melhoram / pioram |
|---|---|---|---|---|
| Lista com os campos perfeitos | 9 comuns | 3,9 | 2,3 | 83 / 0 |
| | 3 de estresse | 8,9 | 6,3 | 44 / 1 |
| Motor com os campos perfeitos | 9 comuns | 8,2 | 6,7 | 72 / 0 |
| | 3 de estresse | 12,9 | 10,5 | 40 / 1 |

Contra a segunda referência, `geocodificarLinha` diverge em 2,8% e 6,0%. A comparação o favorece, porque ele usa o próprio motor de referência e a lista escolhe de outro jeito entre ruas de mesmo nome, mas não há coordenada para dizer quem acerta.

**Rua sem cidade** (v1.4.1, 2026-12-31). "Rua das Flores", sem cidade, era lida como uma rua em Flores/PE e voltava como resposta única. Agora, se tirar a cidade não deixa nome de rua, ela é parte do nome. Se deixa, mas não há número, pontuação nem "em" entre as duas, a cidade só vale quando a rua tem nome quase igual no índice (0,97) ou o bairro, o CEP ou a esquina conferem. Senão as opções ficam na lista e a resposta traz `perguntar: true` e `falta: "cidade"`. Medido uma vez em 600 endereços novos do CNPJ, com o código congelado:

| Texto sem cidade | Resposta única em cidade errada, antes | Depois |
|---|---|---|
| só a rua | 33 de 600 | 5 |
| rua e número | 28 de 600 | 0 |
| "quero ir na" + rua | 34 de 600 | 11 |

O custo é perguntar mais quando a cidade está certa, mas colada na rua, sem vírgula nem UF: 21 de 551 textos com o nome certo e 48 de 511 com uma letra a menos. Com número entre a rua e a cidade, 4 e 7. Em nenhum desses textos, nem nas 12 formas (300 endereços) e nas 340 esquinas, o ponto certo se perdeu.

**Lista de opções.** 1.200 endereços de outra parte da amostra, com os campos perfeitos mas sem bairro e sem CEP. Em 976 a rua e o bairro completos existem no índice, e o ponto do endereço completo é a referência (até 300 m):

- `listarOpcoes` pergunta em 54 (5,5%).
- Nesses 54, o motor sozinho escolhe o lugar certo em 30, e a lista de até 6 o contém em 41. Parte do resto tem mais de 6 lugares, e aí o certo é perguntar o bairro.
- Ela dá uma resposta única a mais de 300 m da referência em 3,2%.

## Limites

- **Não é texto de gente.** As frases de teste e a gramática de treino foram escritas pelo mesmo autor. O acerto com usuários reais deve ser menor, e não se sabe quanto.
- **A referência é a leitura perfeita, não o lugar real.** O CNPJ não tem coordenada. O erro do motor e do CNEFE continua valendo por cima destes números (ver [VALIDACAO.md](VALIDACAO.md)).
- **Ponto de referência não ajuda.** "Perto do hospital" só volta em `ignorado`, porque o índice não tem estabelecimentos.
- **Esquina depende do nome das duas ruas.** Se uma delas não existe no índice com aquele nome (26% da amostra), o ponto sai como se a esquina não tivesse sido escrita. Texto com três ruas usa só as duas primeiras.
- **Sem cidade não há busca.** Se quem chama não passar `municipio`, a resposta é `falta: "cidade"`. Nome de rua que termina em nome de cidade ainda pode enganar sem que ela pergunte (ver "Rua sem cidade" acima). Se a tela já sabe a cidade, passe `municipio`; se não sabe, mostre a cidade lida para a pessoa conferir.
- **Município criado depois de 2022** (Boa Esperança do Norte/MT, 5101837) não está no índice. Lido do texto, volta em `foraDoIndice`, com `falta: "cidade"` e sem opção. Passado em `municipio`, continua dando erro, com `codigo: "municipio_fora_do_indice"`.
- Cada cidade candidata é um download. `buscarEndereco` consulta até 5 por frase.

## Repetir

```
node bench/linguagem_natural/treinar.mjs treino.json municipios.json modelo/linguagem.json 40000 4 15
```
