# Frase comum e opções de endereço

Dois recursos opcionais, medidos em 2026-12-31 sobre a versão 1.3.2. O motor e `geocodificarLinha` não mudaram.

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
```

## Quem faz o quê

O modelo só diz que palavras são rua, número, complemento, bairro, cidade e UF. Rua, bairro e ponto de cada opção saem do índice, então ele não tem como sugerir uma rua que não existe. As regras de `linha.js` e o modelo propõem leituras, e ganha a que o índice mais confirma.

Uma rua vira dois lugares quando há mais de 300 m sem ponto entre os trechos (2 km dentro do mesmo bairro). Rodovia é sempre um lugar só. A dúvida fica entre as opções que conferem com tudo o que a melhor confere: nome, bairro, CEP e número.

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

**Endereço escrito do jeito comum.** 200 endereços de teste nas 12 formas de [LINHA_UNICA.md](LINHA_UNICA.md), em % de textos com ponto diferente da separação perfeita:

| Formas | `geocodificarLinha` | `buscarEndereco` |
|---|---|---|
| 9 comuns | 2,3 | 2,8 |
| 3 de estresse | 7,6 | 8,7 |

A diferença nas comuns são 17 textos piores e 7 melhores em 1.687. Os 17 vêm de só 6 endereços, e em 13 deles a leitura final é igual à das regras: quem falha é `listarOpcoes`, que não acha a rua quando sobra texto no nome dela ("rua 01 residencial aquarelle"), caso em que o motor ainda responde.

O modelo sozinho piorava muito as formas comuns no ajuste (9,0% contra 1,5% das regras). Por isso as regras continuam, e para endereço já bem escrito `geocodificarLinha` segue sendo a melhor escolha.

**Lista de opções.** 1.200 endereços de outra parte da amostra, com os campos perfeitos mas sem bairro e sem CEP. Em 976 a rua e o bairro completos existem no índice, e o ponto do endereço completo é a referência (até 300 m):

- `listarOpcoes` pergunta em 54 (5,5%).
- Nesses 54, o motor sozinho escolhe o lugar certo em 30, e a lista de até 6 o contém em 41. Parte do resto tem mais de 6 lugares, e aí o certo é perguntar o bairro.
- Ela dá uma resposta única a mais de 300 m da referência em 3,2%.

## Limites

- **Não é texto de gente.** As frases de teste e a gramática de treino foram escritas pelo mesmo autor. O acerto com usuários reais deve ser menor, e não se sabe quanto.
- **A referência é a leitura perfeita, não o lugar real.** O CNPJ não tem coordenada. O erro do motor e do CNEFE continua valendo por cima destes números (ver [VALIDACAO.md](VALIDACAO.md)).
- **Ponto de referência é ignorado.** "Perto do hospital" não ajuda, porque o índice não tem estabelecimentos. "Esquina com a rua Y" também não é usada.
- **Sem cidade não há busca.** Se quem chama não passar `municipio`, a resposta é `falta: "cidade"`.
- Cada cidade candidata é um download. `buscarEndereco` consulta até 5 por frase.

## Repetir

```
node bench/linguagem_natural/treinar.mjs treino.json municipios.json modelo/linguagem.json 40000 4 15
```
