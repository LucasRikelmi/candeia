# Endereço digitado numa linha só

Pergunta: vale treinar um modelo que separe rua, número, bairro, cidade, UF e CEP de um texto livre? Medido em 2026-12-30 com a versão 1.3.1 e, depois, com endereços do CNPJ. **Resposta: ainda não.** Um separador por regras chega ao mesmo acerto da separação perfeita nas formas comuns de escrever.

## Como foi medido

- Endereços da amostra de desenvolvimento de [VALIDACAO.md](VALIDACAO.md) (referência independente do CNEFE). O holdout não foi usado.
- A amostra foi dividida por município (por rua em Belo Horizonte): 2.011 endereços para escrever as regras e 1.983 só para medir. Os números abaixo são da segunda metade, medida uma vez com as regras congeladas.
- Cada endereço foi escrito de 12 formas: 9 comuns (completo, sem vírgula, cidade primeiro, abreviado, sem CEP e UF, sem cidade, curto, com erro de digitação, mínimo) e 3 de estresse (frase com ponto de referência, campos colados, 25% das palavras erradas em ordem sorteada).
- **Separação perfeita**: os campos certos com a mesma informação do texto (mesmos erros, mesmas abreviações, sem o que o texto não tem).
- **Candeia sozinho**: o texto inteiro passado como endereço, com o município certo dado de graça. Sem isso o motor nem roda.
- **Regras**: `separarLinha`, em `src/linha.js`, sem dependência. Acha também a cidade.
- **Regras + índice**: `geocodificarLinha`. Gera alguns cortes possíveis entre rua, número e bairro e fica com o que o motor confirma no índice.

## Resultado

Até 100 m / acima de 1 km da referência, em %:

| Formas | Candeia sozinho | Regras | Regras + índice | Separação perfeita |
|---|---|---|---|---|
| 4 com vírgulas, rua primeiro | 50,1 / 26,3 | 53,6 / 21,2 | 54,0 / 20,7 | 53,5 / 20,7 |
| 4 sem vírgulas | 22,0 / 37,5 | 51,2 / 25,9 | 51,9 / 24,3 | 51,3 / 24,3 |
| Cidade primeiro | 0,3 / 91,6 | 53,1 / 24,6 | 53,3 / 23,9 | 53,0 / 22,5 |
| **As 9 comuns** | **32,1 / 38,5** | **52,5 / 23,7** | **53,0 / 22,6** | **52,5 / 22,5** |
| 3 de estresse | 11,8 / 66,0 | 48,7 / 28,7 | 49,8 / 26,4 | 50,7 / 25,5 |

- "Separação perfeita" não é um limite rígido: testar mais de um corte às vezes acerta um endereço cujo campo original já vinha mal preenchido.
- Nas formas comuns, a separação perfeita acerta e regras + índice erram em 0,4% dos textos (80 de 17.847). Nas de estresse, em 2,4% (143 de 5.949). É o máximo bruto que um modelo de separação recuperaria.
- Pior caso para as regras + índice: a frase com ponto de referência, 1,7 ponto abaixo da separação perfeita (IC 95%: 0,8 a 2,7).
- Municípios de índice fatiado (ANP e TSE, 12 formas): 20,5% sozinho, 44,9% regras, 45,4% regras + índice, 45,4% separação perfeita.
- A cidade foi achada em 97,9% a 100% dos textos que a traziam. Homônimo sem UF é resolvido pelo maior município; regras + índice testa até três.
- Quase metade dos endereços fica a mais de 100 m mesmo com separação perfeita. Esse erro não é de leitura do texto.

## Texto sem cidade

Quando o texto não traz cidade, as regras sozinhas inventam uma em metade dos casos, porque muito bairro tem nome de município ("São Francisco"). Isso não aparece na tabela acima, em que a cidade está no texto ou é informada. Por isso `geocodificarLinha` só aceita uma cidade lida sem a UF se a rua existir nela. A regra foi escolhida em 503 endereços da metade de ajuste e conferida em 661 da outra:

| Texto | Cidade errada aceita, sem a regra | Com a regra | Cidade certa recusada pela regra |
|---|---|---|---|
| sem cidade | 49,8% | 3,3% | 0,3% |
| cidade sem UF, com vírgulas | 0,3% | 0,0% | 15,1% |
| frase com ponto de referência | 1,2% | 0,0% | 14,5% |
| 25% das palavras erradas, sem UF | 2,0% | 0,2% | 34,6% |

Recusar significa devolver os palpites para quem chama perguntar a cidade, sem coordenada. A tabela de resultado acima foi medida com `aceitarNaoConfirmado: true`. Interface que já sabe a cidade deve passar `municipio`.

## Teste com endereços do CNPJ

A amostra acima vem de poucas bases. Para ver grafia real de cadastro, o teste foi repetido com os [dados abertos do CNPJ](https://dados.gov.br/dados/conjuntos-dados/cadastro-nacional-da-pessoa-juridica---cnpj) (Receita Federal, arquivo de 2026-12, licença Creative Commons Atribuição). Só estabelecimentos ativos, sem MEI, empresário individual e pessoa física, no máximo 10 por município. Nome, telefone e e-mail não foram guardados, e nenhum endereço está neste repositório.

O CNPJ não tem coordenada. O que se mede é o percentual de textos em que regras + índice dão um ponto a mais de 100 m do ponto da separação perfeita. É um teto para a perda: um resultado diferente nem sempre é pior.

As regras foram corrigidas olhando uma primeira amostra (1.439 endereços) e congeladas. Os números são de uma segunda, com 1.500 endereços novos em 793 municípios, medida uma vez:

| Formas | Candeia sozinho | Regras + índice | IC 95% |
|---|---|---|---|
| **As 9 comuns** | 42,1% | **3,1%** | 2,3 a 4,1 |
| pior das comuns (erro de digitação) | 49,5% | 6,3% | 5,0 a 7,6 |
| **3 de estresse** | 70,6% | **10,2%** | 8,9 a 11,6 |
| frase com ponto de referência | 78,5% | 9,3% | 7,7 a 11,3 |
| campos colados | 73,9% | 10,9% | 9,1 a 12,9 |
| 25% das palavras erradas | 59,4% | 10,4% | 8,7 a 12,1 |

- **Efeito da correção**, em 500 desses endereços: de 3,8% para 3,0% nas comuns e de 10,7% para 9,6% nas de estresse. Na metade de medição da amostra anterior (661 endereços), até 100 m da referência: de 53,1% para 54,4% nas comuns e de 49,5% para 51,1% nas de estresse.
- **Separação à mão**: em 200 dos endereços novos, os campos foram revistos à mão antes de rodar as regras (28 corrigidos), um texto por endereço em 10 formas, sem as duas com erro sorteado. Resultado diferente em 10, ou 5,0% (IC 95%: 2,7 a 9,0). Com as regras antigas também eram 10.
- O que sobra: rodovia sem sigla, tipo de via raro ou repetido, bairro e rua sem separação nenhuma, e campo que já vem errado no cadastro.

## Limites

- **O teste do CNPJ não substitui texto de gente.** A grafia é real, mas a ordem e a pontuação da linha continuam montadas por programa.

- **O texto é sintético, montado a partir de campos.** As formas e as regras foram escritas pela mesma pessoa, na mesma tarefa, e as regras viram exemplos das formas de estresse na metade de ajuste. Texto digitado por gente deve ser pior que isto, e não se sabe quanto.
- Não foi achada fonte pública de endereço brasileiro digitado em texto livre, com licença e gabarito:
  - [deepparse](https://github.com/GRAAL-Research/deepparse-address-data) (MIT): inclui o Brasil, mas é gerado com dados do projeto libpostal.
  - Chamados do 156 do [Recife](https://dados.recife.pe.gov.br/) (ODbL): têm coordenada, mas o endereço já vem em campos.
  - CNPJ da Receita: os campos vêm separados. Serve para grafia e abreviação reais (teste acima), não para a ordem de quem digita numa linha.
  - Google Maps: os [termos](https://cloud.google.com/maps-platform/terms/) (3.2.3) proíbem copiar endereços e usar o conteúdo para treinar, testar ou validar modelos.
- CEP não serve para achar a cidade: o índice não tem tabela de CEP para município.

## Quando treinar

Com o CNPJ, as formas comuns ficam abaixo do limite de 5%, e a amostra separada à mão fica em cima dele, sem ultrapassar. Só as formas de estresse passam, e elas foram inventadas para quebrar as regras: não se sabe com que frequência aparecem. Por isso a resposta continua sendo não treinar. O critério segue valendo para texto real:

Se, em cerca de 200 linhas digitadas por gente, `geocodificarLinha` chegar a um resultado diferente do da separação feita à mão em mais de 5% delas. Não precisa de coordenada: `bench/linha_unica/digitados.mjs` compara os dois resultados. Com 200 linhas, a margem é de cerca de 3 pontos para mais ou para menos perto de 5%.

Nesse caso, o ponto de partida seria um rotulador de palavras linear (CRF ou perceptron) sobre pedaços de palavra, forma do token e vizinhança, com pesos inteiros de 8 bits. Tamanho estimado, não medido: 100 a 300 KB. A inferência é soma de tabela mais Viterbi, em JavaScript puro, e por isso serve ao navegador e ao Jint do servidor MCP. Rede neural em ONNX ou WebAssembly fica de fora: traz dependência e megabytes, e não há ganho medido que pague isso. O modelo entraria como mais um gerador de cortes para o índice confirmar, sem prever coordenada.

## Repetir

```
node bench/linha_unica/digitados.mjs digitados.csv municipios-ibge.json
node bench/linha_unica/medir.mjs amostra.json municipios-ibge.json cache/ saida.json [parte] [total]
python3 bench/linha_unica/analisar.py amostra.json manifesto.json saida.json
```

A amostra não está no repositório porque a licença de parte das fontes não está confirmada.
