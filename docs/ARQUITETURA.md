# Arquitetura e plano

Documento vivo. Registra o estado do código, o diagnóstico que motivou cada decisão e o que ainda está em aberto.

## Estado atual (fase 0)

`src/` é um porte **fiel** do `geo_core.js` V2.2 do NEXO (demo pública em `lucasrikelmi.dev/demo/nexo`), dividido em módulos ESM sem mudar a lógica. Mudanças em relação ao original:

- "GeoBase" virou "CNEFE" nos nomes: `parseCnefeLonLat`, `extrairCompCnefe`, `entradaDeLinhaCnefe`, `construirIndiceCnefe`.
- Saíram o `adaptarParaKML`, o `SCORE_MAP` e o `QUAL_MAP`, que são acoplados à UI do NEXO. O `SCORE_MAP` atribuía uma "confiança" fixa por cor, e isso não deve sobreviver até existir calibração.

| Módulo | Conteúdo |
|---|---|
| `normalizar.js` | extenso→numeral, `normalizeBase`, tipos de via, abreviações, rodovias |
| `extrair.js` | parser do endereço digitado (via, número, quadra, lote, km, cruzamento) |
| `cnefe.js` | linha do CNEFE → entrada de índice (quadra/lote do complemento, NV_GEO_COORD) |
| `grafia.js` | grafias equivalentes do nome da via e corte de complemento grudado |
| `linha.js` | endereço inteiro numa linha só: separa os campos e chama o motor pela API pública |
| `similaridade.js` | Jaro-Winkler, Jaccard, guarda de número terminal, similaridade de bairro |
| `indices.js` | blocking por token, CEP, CEP→bairro, nome→código de município |
| `posicionar.js` | haversine, centróide, geomedoid |
| `geocodificar.js` | resolução da via, desempate, cor/status, fallbacks |

Os testes em `test/` travam o comportamento atual: 31 casos, incluindo os exemplos do playground do site sobre a cidade sintética (`test/fixtures/geo-town.js`). As limitações conhecidas estão como testes `todo`: rodam, mas não quebram a suíte. Cada uma vira teste normal quando for corrigida.

## Diagnóstico do motor herdado

O que se mantém: quadra e lote lidos do complemento (`NUM_QUADRA` do CNEFE é censitária), descarte de NV_GEO_COORD 5/6 com teto de qualidade para 3/4, geomedoid, cruzamento, fallback por CEP com guarda de CEP genérico, núcleo do nome do bairro.

O que impede a generalização para o país:

1. **Número de porta frágil.** Só é lido logo após a primeira vírgula e se for só dígitos. "Rua X 125" e "Rua X, 125A" perdem o número; no primeiro caso o número vaza para o nome da via. (`todo` nos testes)
2. **Abreviações e títulos ajustados para GO.** Não há "Dr.", "Prof.", "Cel.", "Al.", "Est.". O ETL concatena `NOM_TITULO_SEGLOGR` ao nome, então "Av. Dr. X" nunca é exato. (`todo`) Rodovias já generalizadas para BR + 27 UFs.
3. **Número só casa exato.** Sem vizinho mais próximo nem interpolação, cai no eixo da rua. (`todo`)
4. **DF sem suporte.** SQS/QNM/conjunto/bloco não são reconhecidos.
5. **Confiança por tabela fixa**, não calibrada.
6. **Tudo em memória.** Índice do município inteiro como objeto JS; índices auxiliares montados no cliente varrendo tudo.
7. **Município por nome** só funciona porque o NEXO restringe à jurisdição. Nacionalmente, a UF ou o código IBGE precisa ser obrigatório.

## Dados: o que já se sabe

- 27 zips por UF, cerca de 3,6 GB compactados. A descompactação dá cerca de 9x (RR: 4,5 MB → 42 MB), o que estima uns 33 GB de CSV no país.
- CSV `;`, CRLF, sem acentos, 34 colunas.
- Amostra RR (260 mil linhas): 94% NV_GEO_COORD=1; 33% sem número; 32 mil das 121 mil chaves município+rua+número têm mais de uma coordenada.

## Medições do pipeline (2026-11-13, CNEFE 2022, 27 UFs)

Conversão sem perda (todas as colunas como texto + `lat`/`lon`), zstd, particionado por município, rodada num i3-6100U com HDD, DuckDB 2.0.0, 3 GB de memória, 2 threads:

- 111.102.875 linhas, 5.570 municípios. CSV 18,18 GB → Parquet 3,21 GB (5,7x). Todas as linhas com `lat`/`lon` numéricos (falta conferir sentinelas como 0).
- Tempo: 27 UFs em ~81 min somados; SP sozinha levou ~55 min (spill em disco com 645 partições abertas), as outras 26 juntas ~26 min.
- Maiores municípios em Parquet sem perda: São Paulo 193 MB, Rio de Janeiro 102 MB, Salvador 48 MB, Belo Horizonte 38 MB, Fortaleza 33 MB, Curitiba 28 MB, Brasília 25 MB, Goiânia 22 MB, Porto Alegre 21 MB, Recife 20 MB.
- DF: 236 MB de CSV → 25 MB de Parquet sem perda. O "3,5 MB" citado no README só é alcançável descartando colunas e/ou agregando pontos; o número do README precisa dizer o quê.
- Sem número de porta (`NUM_ENDERECO` 0/vazio ou modificador SN): 23,8% no país, 97% no DF, 65% em GO.

## Medições do índice enxuto (2026-11-13)

`pipeline/medir_indice_enxuto.py` reproduz o dicionário do motor (`{via: [entradas]}`, entradas deduplicadas por tp/n/q/l/b/c/la/lo/g com contagem k, sem NV_GEO_COORD ≥ 5) a partir do Parquet. Fase 1 mediu os 5.570 municípios por SQL; fase 2 gerou o JSON e o gzip reais para 25 municípios (os 11 maiores e 14 espalhados no ranking); o gzip dos demais é estimado com a razão mediana da amostra (0,0926; min 0,0787, max 0,1059; o estimador de JSON errou 0,4%).

- 111,1 M de linhas viram 91,2 M de entradas (−17,9%).
- Brasil inteiro: JSON ~10,9 GB, **gzip estimado ~1,01 GB** (faixa de incerteza da razão: ~0,86 a ~1,16 GB). Compressão medida só com gzip nível 6; outros compressores não foram testados.
- Por município (gzip estimado): mediana 68 KB, p90 327 KB, p99 1,9 MB. 334 municípios passam de 0,5 MB, 144 de 1 MB, 11 de 5 MB e 2 de 20 MB.
- Maiores (gzip, medido na amostra): São Paulo 39,8 MB (3,6 M entradas, 48 mil vias), Rio de Janeiro 20,4 MB, Salvador 10,4 MB, Brasília 9,0 MB, Fortaleza 9,8 MB, Belo Horizonte 8,4 MB, Manaus 7,8 MB, Goiânia 6,7 MB, Curitiba 6,4 MB, Recife 5,5 MB, Belém 5,4 MB.
- O índice enxuto em gzip é de ~1/5 a ~1/3 do Parquet sem perda nos grandes (SP 39,8 vs 192,8 MB; DF 9,0 vs 25,2 MB). Em Boa Vista a razão foi 0,43, então a razão varia com o município e não deve ser extrapolada de uma cidade pequena.
- O DF, mesmo enxuto e comprimido, tem 9,0 MB, não os 3,5 MB do README. Esse número só se obtém com mais agregação do que a feita aqui (por exemplo, colapsar pontos por face de quadra ou codificar coordenadas de forma compacta); isso ainda não foi medido.

Consequência para o desenho: um arquivo por município fica abaixo de 1 MB (gzip) em mais de 97% dos municípios, mas não nos 144 acima disso, que incluem as capitais e as maiores cidades. Para esses, o desenho precisa fatiar: um índice de vias leve (nomes, tokens, bairro, CEP, caixa envolvente) baixado primeiro, e fatias de pontos por via ou faixa de CEP baixadas sob demanda. O tamanho desse índice de vias ainda não foi medido; ele precisa ser baixado inteiro para a busca fuzzy, então é o novo teto de custo por município (SP tem 48 mil vias).

## Índice de distribuição gerado (2026-11-13)

`pipeline/gerar_indice.py` sobre o Parquet, 27 UFs, 5.570 municípios, 2.470 s no i3-6100U com HDD, sem erros. Formato versão 1, limiar 90.000 entradas por município, 50.000 entradas por fatia, gzip determinístico nível 6.

- **Total:** 996.728.982 bytes (~997 MB) em 6.327 arquivos. Bate com a estimativa da medição (~1,01 GB).
- **Únicos:** 5.425 municípios, 630,7 MB; maior arquivo 960.819 bytes (abaixo de 1 MB).
- **Fatiados:** 145 municípios, 757 fatias; maior fatia do país 614.872 bytes (SP capital), menor 1.219.
- **Custo por consulta nos grandes** (índice + 1 fatia): SP capital 717 KB + ≤615 KB ≈ 1,3 MB, em vez de 40 MB. RJ 303 KB + ≤520 KB. DF 301 KB + ≤483 KB.
- **Palmas e Brasília** têm muitas vias para poucas entradas (quadras numeradas): índice relativamente grande (Palmas 72 KB, DF 301 KB).
- A decisão de fatiar por via (e não por distrito) se mantém: só SP capital tem divisão útil em distritos.

Pendente: medir latência real (HTTP/2, cache) e conferir limites da hospedagem. O índice de vias é o custo fixo por consulta nos grandes e precisa ser baixado inteiro.

## Rodovias no CNEFE (2026-11-13)

`pipeline/medir_rodovias.py`, 148 s, pico de 722 MB.

- 1,79 M linhas do tipo RODOVIA: 30% sem código, BR em 24% (nas 27 UFs), o resto com a sigla da própria UF ou de vizinha. Siglas estaduais próprias (RST, ERS, VRS no RS; LMG, MGT em MG; PRT no PR; ICR em SC) são minoria e ainda não são reconhecidas.
- 8,4 M linhas do tipo ESTRADA, várias com código de rodovia ("RS 647", "BR 364"). Por isso a classe "rodovia" (raio de outlier de 50 km) passou a ser decidida pelo código no nome, não só pelo tipo.
- Nomes "<2-3 letras> <número>" que não são rodovia: quase todos do DF (QR, SQN, QNM, CLN...) e códigos locais (WE em Belém; JC, VC, VF, RC em GO). Nenhum é sigla de UF, exceto DF 205, que é rodovia. O motor reconhece BR + 27 siglas e exige número de 2 a 3 dígitos logo depois, para não confundir "Al. Santos" com rodovia.
- Km: 41% das linhas de rodovia têm número; 8% marcam o número como km no modificador (DSC_MODIFICADOR) e 1,6% têm o km no nome; nenhum no complemento. Nos outros 33% com número não dá para saber se é km ou número de porta.

## Benchmark Candeia × NEXO (2026-11-13, recorte sintético)

`pipeline/amostrar_benchmark.py` + `bench/rodar.mjs`. 132 municípios (capital, 2 grandes e 2 pequenos por UF, mais Aparecida de Goiânia), 19.800 endereços com NV_GEO_COORD 1-2, ~106 mil consultas por motor, 6 min. "NEXO" é o `geo_core.js` V2.2 de que o Candeia foi portado, sem índice de CEP; "Candeia" é `src/`. O gabarito é o próprio CNEFE: os números são otimistas.

Acerto até 100 m (cenário A = endereço no índice; B = ponto retirado):

| Variante | Candeia | NEXO | >1 km Candeia | >1 km NEXO |
|---|---|---|---|---|
| A limpa | 70,5% | 69,5% | 13,6% | 15,0% |
| A abreviada | 53,9% | 51,5% | 10,4% | 15,2% |
| A digitação | 68,7% | 66,8% | 13,2% | 16,1% |
| A sem vírgula | 44,8% | 42,7% | 10,6% | 15,9% |
| A sem bairro/CEP | 65,3% | 65,3% | 19,9% | 20,0% |
| B limpa | 46,9% | 45,8% | 17,7% | 19,2% |

- Pareado (≤100 m, todas as consultas): ambos 61.261; só Candeia 1.935; só NEXO 488; nenhum 43.089.
- Com número de porta (A limpa): verde acerta 95% até 100 m nos dois. Capitais 93,2% (Candeia) e 90,6% (NEXO).
- Sem número de porta (34% da amostra): só 34% até 100 m e 30% acima de 1 km. É o maior buraco, concentrado em vias rurais (LINHA, ESTRADA, RAMAL, VICINAL) e municípios pequenos.
- Cor como confiança: verde é confiável (1,7% acima de 1 km). Amarelo e laranja não separam bem acerto de erro (17% e 38% acima de 1 km no Candeia); o NEXO manda mais casos para vermelho (1.673 contra 356), o que é honesto, mas responde menos.
- Achado: a chave de via não inclui o tipo. "Rua 1", "Avenida 1" e "Travessa 1" caem na mesma chave, e o motor não usa o tipo para filtrar candidatos. Isso afeta 5% a 10% das chaves e 16% a 26% dos pontos (São Paulo, Goiânia, Aparecida, Porto Velho).
- A variante "sem vírgula" confirma o `todo` do número sem vírgula: mediana de 120 m.

### Rodada 2 (mesmo recorte, depois das correções)

Correções: número sem vírgula (só aceita "via sem o último número" se ela casar exato e melhor que a via inteira), abreviações de tipo e título (R., Al., Est., Dr., Prof., Cel., Gov., Pres., Sen., Dep., Eng., Mal., Gal.; "r" e "al" só no início), filtro de candidatos pelo tipo de via, e tipos rurais (linha, ramal, vicinal, beco, acesso, travessão...).

| Variante | Candeia antes | Candeia agora | NEXO | >1 km agora |
|---|---|---|---|---|
| A limpa | 70,5% | 72,3% | 69,5% | 11,2% |
| A abreviada | 53,9% | 78,8% | 51,5% | 6,2% |
| A digitação | 68,7% | 70,0% | 66,8% | 11,6% |
| A sem vírgula | 44,8% | 90,8% | 42,7% | 3,6% |
| A sem bairro/CEP | 65,3% | 67,6% | 65,3% | 17,0% |
| B limpa | 46,9% | 47,8% | 45,8% | 15,8% |

- Pareado ≤100 m: só Candeia 13.355; só NEXO 620; ambos 61.129; nenhum 31.669.
- Com número de porta (A limpa): 91,1% até 100 m. Sem número: 35,5% (continua o maior buraco).
- Regressões conferidas: a maioria é endereço com o mesmo número gravado em pontos diferentes da mesma via (ruído do CNEFE), onde a escolha entre eles é arbitrária.

### Rodada 3: endereço sem número (PR #3)

Diagnóstico antes de mexer no motor (endereços SN sem quadra/lote, 6.038):

- A via inteira é a única informação. A mediana da distância entre o gabarito e os pontos da própria via é 579 m, então o eixo da rua tem um teto baixo de acerto, qualquer que seja o motor.
- Filtrar o eixo pelo CEP informado: +0,7 ponto (SN) e +1,9 ponto (número omitido) em ≤100 m. Adotado.
- Preferir pontos SN quando a consulta não traz número: +3,4 pontos nos SN, mas −8,3 pontos em quem só omitiu o número. Rejeitado: otimiza a população do gabarito, não a do usuário.

Como o acerto não sobe muito, o ganho útil é dizer quando o ponto é incerto. O motor passa a devolver `raio` (metros): quantil 80% da distância do ponto escolhido aos pontos do trecho usado (0 no verde; `null` com menos de 3 pontos). Amarelo com raio > 500 m vira laranja.

| Variante | Candeia ≤100 m | NEXO ≤100 m | Candeia >1 km | erro ≤ raio |
|---|---|---|---|---|
| A limpa | 72,6% | 69,5% | 11,1% | 83,6% |
| A número omitido (nova) | 50,3% | 47,1% | 7,2% | 78,2% |
| A sem vírgula | 90,8% | 42,7% | 3,5% | 89,1% |
| B limpa | 48,4% | 45,8% | 15,7% | 67,5% |

"erro ≤ raio" usa piso de 25 m (precisão do próprio CNEFE).

| Cor (cenário A) | antes: n, >1 km | agora: n, >1 km |
|---|---|---|
| verde | 60.402, 1,4% | 60.415, 1,5% |
| amarelo | 21.996, 27,2% | 22.810, 4,2% |
| laranja | 3.971, 49,6% | 16.214, 48,2% |

- Amarelo passa a ser confiável (4,2% acima de 1 km, contra 27,2%). O preço é mais laranja: 16 mil resultados em vez de 4 mil, com 48% deles acima de 1 km.
- Sem número continua em 36,1% ≤100 m (era 35,5%). A meta de ≥50% do roadmap não é alcançável com via, bairro e CEP; o que resolve é mais informação na entrada (número, quadra/lote, ponto de referência).
- Pareado ≤100 m: só Candeia 14.313; só NEXO 899.

### Rodada 4: calibração de confiança (PR #4)

As coordenadas não mudam; mudam as cores e o resultado ganha `metodo` e `confianca`.

- `metodo`: `numero`, `quadra_lote`, `quadra`, `eixo`, `cep`, `cruzamento` ou `falha`.
- Raio do verde: maior distância entre o ponto escolhido e os outros pontos com o mesmo número (ou quadra+lote) na mesma chave de via. Antes era 0. Verde com raio > 100 m vira amarelo; > 1 km vira laranja (vias homônimas em localidades diferentes, comuns nas linhas rurais de RO).
- Amarelo sem raio (trecho com menos de 3 pontos) vira laranja: errava > 1 km em 30%.
- `confianca = { ate100m, acima1km, amostra }`: frações observadas no benchmark para a cor e a faixa de raio do resultado (`src/calibracao_tabela.js`, gerado por `bench/calibrar.mjs`). Célula com menos de 200 respostas herda a da cor.

| Cor (cenário A) | antes: n, ≤100 m, >1 km | agora: n, ≤100 m, >1 km |
|---|---|---|
| verde | 60.415, 94,4%, 1,5% | 52.811, 99,7%, 0,2% |
| amarelo | 22.810, 53,3%, 4,2% | 25.840, 53,0%, 2,3% |
| laranja | 16.214, 14,4%, 48,2% | 20.788, 24,9%, 43,0% |

Validação fora da amostra (ajuste em metade dos municípios, medida na outra, duas dobras): erro de calibração de ~1,1 ponto em P(≤100 m) e ~0,7 ponto em P(>1 km). Brier de P(≤100 m) cai de 0,117–0,122 (só a cor) para 0,096–0,102 (cor e raio).

Limites: o gabarito é o próprio CNEFE e as variantes têm peso igual. A tabela mede consistência do motor com a base, não acerto em campo; validação com pontos conferidos continua pendente. A tabela precisa ser regerada sempre que uma regra de cor mudar.

### Rodada 5: endereços do DF (PR #5)

No CNEFE do DF a quadra, o conjunto e o bloco fazem parte do nome do logradouro (tipo `EDF`: "QNN 25 CONJUNTO B", "SQS 308 BLOCO C", "QUADRA 37"; 34 mil chaves em Brasília) e o lote fica no complemento (69% dos pontos; quadra em 0,9%). O motor desmontava isso: "bloco" saía como ruído, "quadra 37" virava campo de quadra, e "EDF" ficava no nome. 89% do DF saía laranja.

- `extrairEntidades` devolve `viaEstruturada`: a via com quadra, conjunto, bloco, chácara e área especial preservados, abreviações expandidas (cj/conj, bl, qd, ch/chac, ae, cond), unidade removida (ap, sala, loja) e "casa N" como lote (restrito depois: ver [Casa não é lote](#casa-não-é-lote-2026-12-31)). O motor só a usa quando a via extraída não é chave do índice e a estruturada é.
- "EDF" entrou em `TIPOS_VIA`.
- Lote sem quadra identifica o imóvel (`metodo: "lote"`) quando o candidato não tem quadra; lote repetido longe na via é rebaixado pelo raio do verde.

| | antes | agora | NEXO |
|---|---|---|---|
| DF ≤100 m (A limpa, 150 endereços) | 74,7% | 84,0% | 35,3% |
| DF >1 km | 10,7% | 4,7% | |
| verde ≤100 m (todas as UFs) | 99,7% | 99,7% | |

GO, RJ e TO também sobem (0,7 a 2,4 pontos) pelo lote sem quadra. A amostra do DF é um município com 150 endereços, e as consultas do benchmark vêm do próprio nome do CNEFE; as abreviações reais (cj, bl, cs) só estão cobertas por testes unitários. A tabela de calibração foi regerada.

### Rodada 6: interpolação de número (PR #6)

Quando o número pedido não está no índice, o motor caía no eixo da rua (8.101 das 13.115 consultas com número no cenário B). Agora interpola entre o maior número menor e o menor número maior do mesmo lado da via (paridade), na proporção do número: a numeração brasileira costuma ser métrica.

- Só com a via casada exata. Em via achada por semelhança, a interpolação dava um ponto preciso na rua errada (71% acima de 1 km em 455 casos).
- Não interpola com vizinho de um lado só nem com vizinhos a mais de 1 km entre si, nem em rodovia (o km já tem tratamento).
- `metodo: "interpolacao"`, cor amarela (não é a porta medida), raio = metade do segmento entre os vizinhos.

| | antes | agora | NEXO |
|---|---|---|---|
| B limpa ≤100 m (endereço fora do índice) | 48,5% | 59,9% | 45,8% |
| B limpa >1 km | 15,6% | 15,2% | 19,2% |
| interpolações no B: ≤100 m, >1 km, mediana | | 87,5%, 0,8%, 11 m | |

O cenário A não muda (≤0,2 ponto). Sobram 102 interpolações no A em via exata mas homônima, com 61% acima de 1 km; amarelo >1 km vai de 2,3% para 2,4%. Calibração regerada.

### Rodada 10: diagnóstico por causa, leitura literal e ponto do eixo

Ponto de partida (cenário A, consulta limpa, 19.800 endereços): 74,5% até 100 m e 9,1% acima de 1 km. Cada uma das 5.047 respostas a mais de 100 m foi classificada pela causa, comparando a via escolhida com a via do gabarito e contando, na via certa, os pontos que a consulta não consegue distinguir do gabarito (mesmo tipo, número, quadra, lote, bairro e CEP):

| causa | respostas | % do total | acima de 1 km |
|---|---|---|---|
| sem número de porta: eixo da via, e o trecho tem pontos indistinguíveis a mais de 100 m | 3.767 | 19,0% | 1.270 |
| número (ou quadra e lote) repetido em pontos distantes da mesma via | 674 | 3,4% | 127 |
| via não casou e a resposta veio do CEP | 256 | 1,3% | 164 |
| via errada (outra chave do índice) | 228 | 1,2% | 169 |
| número de porta com mais de 5 dígitos, ignorado | 79 | 0,4% | 31 |
| vermelho (via não extraída) | 43 | 0,2% | 40 |

Leitura: 88% do erro é falta de informação na consulta (não há número, ou o mesmo número existe em mais de um ponto com os mesmos atributos) e não some com mudança no motor. Os 12% restantes eram defeito de leitura da consulta, com peso desproporcional no erro acima de 1 km (404 de 1.801).

Defeito de leitura. O CNEFE tem logradouros cujo nome parece complemento ("L 08", "QUADRA 35", "28 QD 36", "KM 44", "BR156", tipo SITIO com nome "SITIO PANTANO") e tipos fora da lista do motor ("RIO", "VILA", "AGROVILA", "LUGAREJO", "1A TRAVESSA DA RUA"). A extração lia lote, quadra, km ou rodovia onde havia nome, ou deixava o tipo colado no nome. Adotado: a extração devolve também as leituras literais do trecho antes da vírgula (os k primeiros tokens como tipo, k de 0 a 4, o resto intacto) e o motor usa uma delas só quando o resto é chave exata do índice e, se separou um tipo, a via tem pontos desse tipo. Entre "rio madeira" (rua) e "madeira" (tipo RIO), decide o número de porta, depois o CEP, depois a quantidade de pontos. Número de porta aceita letra colada ("125A") e até 9 dígitos.

Ponto do eixo. Sem número, o motor devolvia o medoide do trecho (ponto real mais próximo do centroide). Testado: trocar pelo ponto com mais endereços num raio R, na via inteira ou só no miolo (os pontos mais próximos do medoide). Variante com número omitido, respostas pelo eixo:

| ponto devolvido | até 100 m | até 200 m | acima de 1 km | mediana | erro médio (teto 5 km) |
|---|---|---|---|---|---|
| medoide | 51,7% | 71,7% | 5,4% | 94 m | 294 m |
| mais denso em 100 m, via inteira | 59,1% | 71,6% | 6,6% | 80 m | 310 m |
| mais denso em 200 m, via inteira | 52,5% | 75,9% | 6,3% | 93 m | 303 m |
| mais denso em 100 m, miolo de 75% | 59,1% | 71,6% | 6,5% | 80 m | 310 m |
| mais denso em 100 m, miolo de 50% | 58,8% | 72,2% | 6,2% | 80 m | 302 m |
| mais denso em 100 m, miolo de 30% | 57,5% | 72,4% | 5,8% | 83 m | 295 m |

A densidade na via inteira ganha mais no limiar de 100 m, mas é ganho de limiar: até 200 m fica igual, o erro médio e o acima de 1 km pioram, e o raio de 200 m troca o ganho de lugar. Adotado o miolo de 30% (`MIOLO_QUANTIL`), que mantém o erro médio e limita a piora acima de 1 km a 0,4 ponto nessa variante. O gabarito é sorteado do próprio CNEFE, então "onde há mais endereços" coincide com "onde há mais gabaritos": fora da amostra o ganho vale na medida em que as consultas reais se distribuem como os endereços.

Resultado no recorte inteiro (antes → depois), com a tabela de confiança regerada:

| grupo | até 100 m | acima de 1 km | erro médio (teto 5 km) |
|---|---|---|---|
| A limpa | 74,5 → 77,7% | 9,1 → 8,1% | 358 → 302 m |
| A limpa, com número | 92,9 → 94,9% | 2,1 → 1,1% | |
| A limpa, sem número | 38,4 → 43,9% | 22,9 → 21,8% | |
| A número omitido | 50,9 → 57,4% | 6,1 → 5,8% | 321 → 295 m |
| A sem bairro e CEP | 69,6 → 73,3% | 14,5 → 12,8% | 591 → 505 m |
| A abreviada | 79,3 → 81,5% | 5,9 → 5,4% | 230 → 205 m |
| A digitação | 73,7 → 75,6% | 8,7 → 8,8% | 352 → 346 m |
| A sem vírgula | 92,1 → 92,3% | 2,4 → 2,4% | 100 → 101 m |
| B limpa (ponto fora do índice) | 60,8 → 62,5% | 13,5 → 12,9% | 539 → 501 m |

Pareado, até 100 m: só depois 4.610, só antes 1.304. Rua inexistente (cenário N): vermelho em 14.306 de 17.333 antes e depois. Respostas vermelhas no cenário A: 482 → 22.

O que continua em aberto: endereço sem número (43,9%) depende de informação que o índice v1 não guarda. O CNEFE traz complemento e nome de estabelecimento ("SITIO BOA VISTA", "FAZENDA X"), que é como o endereço rural é dito; indexar isso exige um índice v2 e um benchmark com consultas que usem o complemento.

### Rodada 11: grafia canônica de letra+número e "S/N" escrito

**Índice v2 medido e descartado.** Em AC, SE, PI e SC (só leitura no Parquet), sem número é 21–43% dos endereços, e só 18–21% deles têm algum nome; 12% têm um nome que distingue o ponto no município. O nome vem quase todo de `DSC_ESTABELECIMENTO` e descreve atividade ("FABRICA DE TIJOLOS"); "SITIO X" no complemento é menos de 1%. O índice cresceria ~2%, mas a consulta sem número do benchmark não traz nome, então nada mudaria nela, e o campo traz nomes de pessoas.

**Ponto só pelos S/N, sem sinal na consulta: descartado.** Usar só as entradas sem número da via quando a consulta não tem número leva o sem número de 43,9 para 46,8% até 100 m, mas o número omitido cai de 57,4 para 46,5% (a margem declarada, de 79 para 61%). A consulta sem número não diz qual dos dois é.

**"S/N" escrito.** Quando a consulta termina em "S/N", "SN" ou "sem número", o ponto sai só das entradas S/N da via. Variante nova no benchmark (`sn_explicito`, endereços S/N sem quadra/lote, n = 6.038): 38,5 → 41,6% até 100 m, acima de 1 km 24,0 → 23,0%, mediana 215 → 187 m. Sem o "S/N", nada muda.

**Grafia canônica.** A chave de via guarda o nome como o CNEFE grava, então "c2", "c 2" e "c-2" eram vias diferentes (e o próprio CNEFE grava a mesma rua de dois jeitos em 0,6% das vias, 2% das entradas). Quando a chave exata não existe, a busca tenta a forma canônica: fronteira entre 1–2 letras e dígitos sem espaço nem hífen, e sem zero à esquerda. A fronteira letra/dígito é tratada como espaço opcional (normalizadores de endereço como o libpostal, MIT, têm opção equivalente), implementada aqui do zero, aplicada ao nome da via e só na busca, sem regerar o índice. Em 345 endereços da amostra com esse padrão (fora rodovias), até 100 m:

| como a consulta escreve | antes | depois |
|---|---|---|
| igual ao CNEFE | 84,6% | 84,6% |
| espaço trocado ("T28" ↔ "T 28") | 68,4% | 82,3% |
| com hífen ("T-28") | 49,3% | 82,6% |

No benchmark completo e no do CI, todas as variantes ficaram iguais à rodada 10 (as consultas do benchmark usam a grafia do CNEFE).

### Rodada 12: margem do ponto da rua, romano ↔ número e validação fora da amostra

Ajustes feitos na amostra do benchmark (132 municípios) e validados numa amostra nova: 104 municípios nunca usados, 4 por UF sorteados por hash com semente fixa (DF fica de fora: só tem Brasília), 150 endereços por município com o mesmo filtro, 14.314 endereços depois de tirar códigos repetidos. O critério foi registrado antes de rodar qualquer motor.

(Fator substituído depois: ver "Raio e confiança com referência independente".) **Raio do ponto da rua.** O raio do eixo (quantil 0,8 das distâncias no trecho) cobria só ~75% dos erros desse método. `FATOR_RAIO_EIXO = 1,15` (alvo: 85% no eixo, ajustado na amostra antiga) é aplicado depois da cor, que continua decidida pelo raio do trecho. Erro dentro do raio, consulta limpa: 91,1 → 94,3% (ajuste) e 89,7 → 93,5% (validação). Nenhum acerto muda. A tabela de confiança foi regerada.

**Romano ↔ número no fim do nome.** "Rua Central 2" acha "central ii" (e o contrário), só se a grafia alternativa existir no município; "i", "v" e "x" ficam de fora porque podem ser letra. Endereços com romano no fim do nome, escritos em algarismo: 13,0 → 66,7% até 100 m na validação (n = 54) e 23,0 → 69,7% no ajuste (n = 66).

**Hipóteses medidas e descartadas.** Desempate por CEP e bairro no número repetido: 449 de 675 erros desse tipo têm todas as cópias com o mesmo CEP e bairro, ganho possível ≈0,1 ponto. Rua errada com nome parecido: 1.591 de 1.595 erros acima de 1 km na consulta limpa estão na rua certa (rua longa), então uma checagem de CEP não teria o que corrigir.

**Validação fora da amostra (consulta limpa, até 100 m).** O Candeia cai de 77,7% (amostra de ajuste) para 74,3%; nas variantes padrão, o resultado é idêntico ao da versão anterior à rodada 11, porque as mudanças só agem em grafia diferente do CNEFE e em "S/N" escrito.

**Motor híbrido.** As rodadas 11 e 12 juntas formam o que o README chama de motor híbrido: a busca da via tenta a chave exata, depois a chave canônica, depois a grafia candidata (romano ↔ número) aceita só se existir no índice, mais o "S/N" escrito e o raio maior do ponto da rua. Uma versão de teste com mais grafias candidatas (separar letra e número sem limite de letras, "cond12" → "cond 12") não ganhou nada nas duas amostras e ficou de fora.

**Comparação com o geocodebr na amostra nova** (até 100 m, geocodebr / Candeia normal = v1.1.1 / Candeia híbrido): limpa 66,9 / 74,3 / 74,3; "S/N" escrito 29,1 / 39,8 / 43,0; letra+número com espaço trocado 24,6 / 51,5 / 60,8 e com hífen 38,0 / 18,7 / 60,2 (n = 171); romano em algarismo 48,1 / 13,0 / 66,7 (n = 54); erro dentro da margem declarada 92,7 / 89,7 / 93,5. Tabela completa, com intervalos e limites, no README. O script que sorteia a amostra nova ainda não está no repositório.

### Grafia equivalente e complemento grudado (2026-12-30)

`grafia.js` leva o nome da via a uma chave única, calculada dos dois lados e comparada por igualdade: grafia antiga (y/i, ph/f, th/t, w/v), romano, ordinal, extenso e algarismo, e título abreviado. Só entra quando a chave exata e a canônica não existem no município, com nota 0,98 (conta como via exata para a cor, mas perde para uma leitura literal que exista no índice). O índice não muda.

- "I", "V" e "X" sozinhos só valem como número em data ou depois de nome de regente: "Projetada V" pode ser a letra.
- Sala, apto, bloco, quadra, lote, loja e casa seguidos de identificador saem do nome da via. Em "SQS 308 BLOCO C" (DF) o bloco fica, porque faz parte do nome.
- **Limite:** grafia equivalente não garante a mesma rua. Em 150 municípios do CNEFE com arquivo único, cerca de um terço dos pares de vias que as regras igualam tem os trechos a mais de 1 km um do outro (homônimas em outra localidade, sobretudo nomes que são só um número).
- O benchmark do CI fica igual, como esperado: as consultas dele usam a grafia do próprio CNEFE.

No município fatiado, o desempate entre grafias da mesma via agora usa a contagem do índice de vias. Antes usava o tamanho da lista em memória, que é zero para fatia ainda não baixada, e podia escolher outra via.

### Quadra no nome da via e rodovia sem "Rodovia" (2026-12-30, v1.3.1)

**Quadra no nome da via.** A v1.3.0 passou a cortar o complemento do nome ("Rua X Sala 416"). Em Palmas e no DF a quadra ou o bloco faz parte do nome gravado ("26 QD 133"). Escrito certo, a leitura literal salvava. Com uma letra ou um espaço a menos ("26QD 133"), o corte deixava só "26", outra rua. Agora `viaInteira` guarda o nome sem corte e vale quando casa com uma via de mesmos números e mesmos rótulos (quadra, bloco, sala), por semelhança maior ou por ter um número que o corte perdeu.

O benchmark do CI não acusou porque só mede municípios de arquivo único, que quase não têm esse padrão: em 14.347 consultas com erro de digitação em 40 deles, nenhuma mudou de ponto entre a v1.2.0 e a v1.3.0. O grupo novo `complemento_no_nome` usa 200 endereços de Palmas com um caractere a menos: até 100 m, 66% na v1.2.0, 45% na v1.3.0 e 66% agora. A paridade do loader também passou a incluir consultas com erro de digitação.

**Rodovia.** Em "BR 060" a sigla saía como tipo e o "060" casava com a Rua 60. Agora o código inteiro é procurado primeiro. Em 88 municípios, 579 consultas com rodovias do índice escritas sem "Rodovia": via certa em 333 na v1.3.0 e em 579 agora. BR e sigla do próprio estado nunca viram rua de mesmo número; outra sigla ainda pode, porque "AL 12" fora de Alagoas é a Alameda 12.

**Tentado e descartado.** "Pedroso" e "Pedro Ludovico" passam como o mesmo bairro (0,857, limite 0,85). Exigir tamanhos parecidos resolvia esse caso, mas piorava muito as consultas com erro de digitação em Palmas e Goiânia (acima de 1 km, de 10% para 27% em um dos grupos).

### Km de rodovia não é número de porta (2026-12-30)

O km virava número de porta quando faltava número. Como o CNEFE grava ora km, ora porta nesse campo, a igualdade não prova nada: a resposta saía verde, com raio 0, a até 81 km do lugar. Havia ainda dois erros de leitura: em "KM 25,5" a vírgula decimal era tomada como a que antecede a porta (número 5), e em "BR 364, KM 76, 28271" o número de verdade era ignorado.

- O km sai do texto antes da leitura e só volta em `km`. `numero` traz só número de porta.
- Em rodovia sem número de porta, o km ainda escolhe o trecho mais próximo, mas não confirma o endereço, e o raio passa a ser o da via toda (dentro do CEP informado, quando há pontos nele).
- Vírgula repetida ("Rua Tal,, 1265") não esconde mais o número.

Medido em 117 endereços com km e coordenada que não vem do CNEFE (amostra de desenvolvimento): verdes 13 → 1, verdes com erro acima de 1 km 9 → 1, e o raio, quando existe, cobre o erro em 57 de 78 respostas (eram 10 de 36). O ponto em si quase não melhora: 3,4% até 100 m antes e depois. O índice não guarda se o número gravado é km ou porta, então localizar pelo km exige regerar o índice. O benchmark do CI não tem consulta com km e fica igual.

### Comparação com o geocodebr na amostra de ajuste

Substituída no README pela comparação numa amostra nova (rodada 12). Fica aqui como registro.

Comparação nas mesmas 66 mil consultas (≤100 m: fração de respostas a até 100 m do ponto certo; >1 km: fração que errou por mais de 1 km) do benchmark (geocodebr 0.7.0, entrada em campos separados; scripts em `bench/geocodebr/`). Os dois usam o CNEFE 2022 e o gabarito também vem dele, então mede o que cada motor faz com a mesma entrada, não a acurácia no mundo real.

| grupo | ≤100 m Candeia (maior é melhor) | ≤100 m geocodebr (maior é melhor) | >1 km Candeia (menor é melhor) | >1 km geocodebr (menor é melhor) |
|---|---|---|---|---|
| endereço limpo | 79,0% | 73,1% | 7,0% | 8,1% |
| com número de porta | 95,0% | 92,5% | 1,0% | 1,8% |
| quadra e lote | 94,9% | 58,1% | 0,5% | 2,4% |
| sem número | 40,2% | 30,1% | 21,6% | 23,4% |
| sem bairro e CEP | 74,6% | 67,8% | 11,6% | 16,2% |
| erro de digitação no nome | 76,8% | 74,1% | 7,7% | 7,2% |
| erro dentro da margem declarada, ou até 100 m (`raio` × `desvio_metros`, limpo) | 92,9% | 93,7% | — | — |

Pareado (até 100 m em um e não no outro): só Candeia 6.030, só geocodebr 2.383. Coluna do Candeia da rodada 10 (= v1.1.1); a do geocodebr é a mesma execução de antes. Nessas variantes, o motor híbrido (rodadas 11 e 12) dá o mesmo resultado; só muda a margem declarada, pelo raio maior do ponto da rua.

Leitura:

- Com número de porta a diferença passou de 0,7 para 2,5 pontos. Ela vem da leitura literal de nomes de via que parecem complemento ("L 08", "QUADRA 35") e de tipos fora da lista ("RIO", "VILA"), que a rodada 10 corrigiu olhando os erros desta mesma amostra (ver limites).
- A vantagem do Candeia em quadra e lote vem de o geocodebr não ter campo para quadra e lote: ele recebeu só o logradouro. É uma diferença de escopo, não de qualidade do casamento, e são só 627 consultas.
- Sem número, os dois devolvem um ponto da via. O Candeia passou a devolver o ponto mais ocupado do miolo do trecho, e o gabarito é sorteado dos próprios endereços: parte dos 10 pontos de diferença é esse critério casando com o jeito de sortear.
- Sem bairro e CEP o Candeia erra menos acima de 1 km (11,6% contra 16,2%).
- Com erro de digitação o Candeia acerta mais até 100 m (76,8% contra 74,1%), mas o geocodebr ainda erra menos acima de 1 km (7,2% contra 7,7%).
- O geocodebr continua mais honesto sobre a própria margem: o erro fica dentro do `desvio_metros` que ele declara em 93,7% dos casos, contra 92,9% do `raio` do Candeia.

Limites desta comparação:

- O Candeia foi ajustado nesta amostra e o geocodebr não: as correções da rodada 10 saíram da leitura dos erros destes mesmos endereços, e o critério do ponto sem número foi escolhido entre seis variações medidas aqui. A diferença numa amostra nova tende a ser menor.
- O gabarito sai do CNEFE, a mesma base dos dois motores. Isso favorece quem reproduz o CNEFE com fidelidade e não diz nada sobre endereço fora dele.
- As variantes com erro foram geradas pelo benchmark do Candeia, que também escolheu os grupos.
- O geocodebr recebeu os campos já separados. Na prática, quem usa o geocodebr precisa separar o endereço antes, e o Candeia recebe o texto livre: aqui o geocodebr teve essa ajuda.
- Não foram medidos tempo, memória nem tamanho de download.

## Posição do número na rua pelos vizinhos

Na amostra independente (ver [VALIDACAO.md](VALIDACAO.md)), a maior causa de erro acima de 100 m com a rua certa era o número: ausente no índice, ou presente mas repetido ou gravado em outro lugar. Causas em 1.040 postos da ANP com número, antes da mudança:

| Causa | Parcela | Dá para resolver com o índice atual? |
|---|---|---|
| Certo até 100 m | 57,9% | |
| Rua não encontrada, ou a rua escolhida não passa a 150 m da referência | 13,6% | Não por esta regra |
| Rodovia | 3,1% | Não: o índice não diz se o número gravado é km ou porta |
| Número ausente no índice (interpolado errado, fora da faixa ou no eixo) | 20,6% | Em parte |
| Número no índice, mas repetido ou longe da referência | 4,9% | Em parte |

Teto: em 178 dos 265 casos das duas últimas linhas (17,1% dos endereços), os números gravados a até 150 m da referência incluem o pedido ou ficam a até 50 dele. Só esses um método baseado nos vizinhos poderia acertar, então o máximo seria perto de 75%. Nos demais a numeração do CNEFE no local é outra, ou não há número gravado por perto.

O método antigo interpolava entre o vizinho de baixo e o de cima **dentro do CEP e do bairro informados** e só do mesmo lado da rua. Falhava quando o vizinho colado estava gravado no bairro ao lado, quando um número estava no lugar errado e quando o número passava do fim da faixa (caía no meio da rua). `posicaoPorVizinhos` (`src/posicionar.js`) troca isso por votação: cada número próximo vota em volta do próprio ponto, com mais força quanto menor a diferença de número, e fica o ponto com mais votos. Bairro e CEP pesam, e o bairro informado (ou, sem ele na via, o CEP) limita a busca a 800 m dos pontos que conferem. Número repetido longe na mesma via usa a mesma votação para escolher a ocorrência. Se os votos se espalham por mais de 1 km, a estimativa é descartada.

Os parâmetros foram escolhidos em metade da amostra de desenvolvimento e mexer neles muda pouco o resultado. A outra metade (municípios diferentes; em Belo Horizonte, imóveis diferentes) foi medida uma vez, com a regra congelada. Endereços com número, antes → depois:

| Base (metade reservada) | n | Até 100 m | Ganho, IC 95% | Acima de 1 km | Passaram / deixaram de acertar 100 m |
|---|---|---|---|---|---|
| ANP | 522 | 56,3 → 60,3% | +1,7 a +6,4 | 13,8 → 12,1% | 29 / 8 |
| TSE | 293 | 64,5 → 66,9% | −1,2 a +5,8 | 10,2 → 8,9% | 16 / 9 |
| Belo Horizonte | 481 | 95,2 → 96,0% | −0,4 a +2,3 | 1,9 → 1,9% | 7 / 3 |

Só o ganho da ANP é estatisticamente claro.

Via cujo nome é quadra, conjunto, bloco, chácara, núcleo rural ou gleba fica fora da votação e segue o caminho antigo (interpolação ou eixo): ali o número é lote, não distância. O critério olha só o nome e o tipo da via. Ele entrou depois da medição acima, que não foi repetida; na metade usada para criar a regra, não mudou nenhum endereço.

Em 12 cidades grandes, contra o próprio CNEFE e com o número retirado do índice (5.979 endereços): 85,1 → 86,7% até 100 m, 246 passaram a acertar e 152 deixaram; acima de 1 km, 2,0 → 1,8%, 14 saíram e 5 entraram. O DF, que perdia 0,8 ponto sem essa exclusão, fica em 60,3 → 60,5%. O ganho não é uniforme: Maceió cai de 78,6 para 77,2% até 100 m (29 passaram a acertar, 36 deixaram), e Belém sobe de 1,8 para 2,2% acima de 1 km (2 endereços).

## Raio e confiança com referência independente

O `raio` era a dispersão dos pontos do índice em volta da resposta, e a `confianca`, a fração medida contra o próprio CNEFE. As duas falhavam fora dele: na ANP e no TSE o `raio` cobria 44% e 47% dos erros, e o amarelo prometia perto de 70% até 100 m e entregava 44%.

**Desenho.** A metade A da amostra de desenvolvimento ajusta e a B mede, com a mesma divisão usada na posição do número (`metade` em `bench/independente.mjs`). As regras foram gravadas em commit antes de rodar a B. Limite: a B já tinha medido uma vez a regra dos vizinhos. Nenhum parâmetro saiu dela, mas ela não é inédita, e a próxima mudança medida ali vale menos. O holdout cifrado não foi tocado.

**Raio.** `raio = a + b × dispersão`, com `a` e `b` por situação (`src/incerteza.js`), por regressão do quantil 80% em escala log. ANP, TSE e Belo Horizonte têm o mesmo peso. A situação vem do método e de três perguntas que a dispersão não responde:

- O bairro (ou o CEP) informado confere? Na metade A, posição estimada pelos vizinhos erra mais de 1 km em 3% quando algum confere, 8% quando nada foi informado e 26% quando os informados desmentem.
- O nome da rua existe em mais de um bairro? No ponto da rua com bairro conferindo, 8% acima de 1 km com nome único e 26% com nome repetido.
- O nome casou inteiro ou só por semelhança?

Dispersão pequena no ponto da rua não é sinal de precisão: com `raio` antigo de até 50 m, perto de 40% erravam mais de 1 km. Costuma ser uma rua curta de mesmo nome em outro lugar. Daí o `a` alto nessas situações.

**Cor.** O corte do amarelo continua em 500 m, agora sobre o raio calibrado. Verde vira amarelo quando nem bairro nem CEP informados conferem e o nome existe em 4 bairros ou mais (na metade A, 85% até 100 m e 6% acima de 1 km; os outros verdes, 97% e menos de 1%).

**Resultado na metade B** (consulta completa; intervalo de 95% por reamostragem de municípios, ou de imóveis em Belo Horizonte):

| Base | Cobertura antes | Cobertura depois | Raio mediano | `confianca` prevê até 100 m, antes → depois | Observado |
|---|---|---|---|---|---|
| ANP | 43,6% [39,9; 47,4] | 78,3% [74,9; 81,6] | 98 → 297 m | 63,9 → 49,6% | 44,3% |
| TSE | 46,8% [42,9; 50,9] | 79,4% [75,8; 82,8] | 159 → 725 m | 58,5 → 40,5% | 40,2% |
| Belo Horizonte | 35,0% [30,8; 39,6] | 94,4% [92,3; 96,2] | 4 → 36 m | 93,9 → 88,4% | 95,7% |

Sem bairro nem CEP, a cobertura fica em 78,6%, 79,0% e 93,1%. Só com número de porta, 75,7% na ANP e 74,1% no TSE, um pouco abaixo do alvo.

**Porta contra prédio.** Dos erros fora do raio antigo na metade B, estavam a até 50 m: 38% na ANP, 31% no TSE e 92% em Belo Horizonte. Mais de 100 m: 54%, 58% e 4%. O verde, em que o número é o certo em quase todos os casos, dá a escala da diferença entre as fontes: 80% ficam a até 37, 47 e 15 m. É uma estimativa: não separa o deslocamento da referência de um número gravado algumas portas ao lado.

**O que piora.**

- Contra o CNEFE (132 municípios), as respostas amarelas caem de 28.036 para 14.633, e as laranjas sobem de 22.739 para 36.143. O amarelo que virou laranja é quase todo ponto da rua. Contra o CNEFE esses pontos eram melhores (amarelo antigo: 62% até 100 m, 1% acima de 1 km) do que contra ANP e TSE. Parte da diferença é o tipo de lugar: o benchmark sorteia endereços do CNEFE, na maioria moradias, e a amostra independente é de comércio e prédio público. Sem moradia fora de Belo Horizonte, não dá para dizer qual dos dois vale para uma casa sem número.
- Em Belo Horizonte o raio cobre 94%, acima do alvo: 35 m sobram para um cadastro de imóveis.
- Laranja com raio acima de 3 km junta casos bons (vizinhos com bairro que desmente, quase metade até 100 m) e ruins. A `confianca` ali é uma média pouco informativa.

"Rua 003" em Goiânia, quando o certo é "1003", caía a 8,3 km em amarelo com raio de 267 m. Agora é laranja com 897 m, porque o nome "3" existe em vários bairros. O raio ainda não cobre o erro; a cor e a `confianca` avisam.

**Sem amostra independente:** `quadra`, `quadra_lote` e `lote` (9 consultas completas com cor azul em toda a amostra). O raio usa os mesmos 35 m de base e a `confianca` vem do CNEFE, marcada com `fonte: "cnefe"`. Nos 6 azuis da metade B, 3 ficaram a até 100 m, contra os 84% que a tabela do CNEFE prevê: pouco para concluir, mas é o lado a desconfiar.

Para refazer: `bench/independente.mjs` roda o motor sobre a amostra (não publicada) e grava só métricas; `bench/calibrar.mjs` ajusta (`--ajustar 1`), gera a tabela (`--cnefe`) e mede (`--medir 1`).

## Casa não é lote (2026-12-31)

"Rua X Casa 20" era lido como lote 20. A regra nasceu para o DF (rodada 5), mas a extração aplicava em qualquer endereço sem vírgula. Se a rua tivesse um lote 20, a resposta saía verde no lugar errado.

**O que o CNEFE bruto mostra** (18 UFs, 42 milhões de linhas):

- Quando a linha traz casa e lote, os dois números são iguais em 5% dos casos.
- Casa sem número de porta em rua comum: a até 100 m do lote de mesmo número da rua em cerca de 13% dos casos, e da porta de mesmo número em 12%. "Casa 20" não diz onde fica o imóvel.
- DF, com a quadra no nome da via e casa acima de 5: o lote de mesmo número está a até 30 m em 57% dos casos, contra 19% do meio da via. Ali a casa costuma ser o lote.

**Regra.** A extração devolve `casa` em campo próprio, com ou sem vírgula. `geocodificar` só a usa como lote no DF, com a via já achada e a quadra no nome dela, e se o lote estiver no bairro ou no CEP da consulta. Sem essa última exigência, "Quadra 3 Conjunto H" de Sobradinho caía na de outra cidade do DF. Fora do DF, usar a casa como lote mesmo com a quadra no nome piorou mais casos do que melhorou.

**Leitura do nome.** Duas falhas da mesma escrita foram corrigidas: "Rodovia TO 020 Casa 2" virava o número 2 da rodovia, e "Quadra C Casa 2" ou "Núcleo Rural Monjolo Casa 3" perdiam a leitura literal do nome.

**Medição.** 3.647 casas sorteadas do CNEFE bruto, fora das duas amostras usadas no ajuste. O índice não guarda o número da casa. Consulta sem vírgula, com bairro e CEP, antes (v1.3.2) e depois:

| Grupo | n | Até 100 m | Acima de 1 km | Verdes (a mais de 500 m) |
|---|---|---|---|---|
| Fora do DF | 2.364 | 58,2 → 62,8% | 14,4 → 10,8% | 99 (24) → 3 (1) |
| Cidades grandes, em fatias, sem o DF | 314 | 65,9 → 74,8% | 8,3 → 2,5% | 9 (0) → 0 |
| DF | 1.283 | 58,1 → 64,8% | 19,9 → 10,3% | 97 (32) → 66 (4) |

O ganho fora do DF é de 4,6 pontos (intervalo de 95%: 3,0 a 6,3). Escrito com vírgula, nada muda fora do DF. No DF, "QNN 25 Conjunto B, Casa 47" passa a achar o lote: até 30 m sobe, até 100 m fica igual (65,2 → 65,0%), e aparecem 66 verdes, 4 deles a mais de 500 m.

**Limites.** A coordenada da casa vem do CNEFE, como a posição da rua no índice: a tabela compara regras, não mede acerto em campo. Os grupos têm tamanho fixado no sorteio e não representam o país. Na amostra independente (`docs/VALIDACAO.md`, rodada 2) só há um endereço com "casa" e número, e nenhum ponto mudou.

**Continua aberto.** O lote escrito ("Quadra 3 Conjunto H Lote 11") ainda ganha do bairro quando o nome se repete em outra cidade do DF, e "QNN 25, Conjunto B, Casa 47", com vírgula depois da quadra, perde o conjunto.

## Loader do índice publicado (PR #7)

`criarGeocodificador({ base, fetch?, verificarHash?, maxMunicipios? })` lê o manifesto uma vez e carrega cada município sob demanda (LRU de 20 municípios).

- Arquivo único: baixa o dicionário inteiro e monta blocking, índice de CEP e de bairro por CEP uma vez.
- Fatiado: baixa o índice de vias e monta o blocking só com as chaves (as vias não baixadas ficam com lista vazia, que o motor nunca lê). Antes de chamar o motor, resolve as variantes que ele tenta (via, via sem número, via estruturada, cruzamento) com o mesmo `_resolverVia` e baixa só as fatias dessas vias.
- Pontos de CEP fora da via escolhida só são usados pelo motor quando a via não é encontrada (#17) ou no eixo (ou na estimativa por vizinhos) com bairro que não confere (#22). O loader roda sem eles e, só nesses casos, baixa as fatias do CEP e roda de novo. CEP espalhado em mais de 3 fatias não é baixado (`MAX_FATIAS_CEP`): 83% a 99% dos pontos das capitais medidas têm CEP em até 3 fatias.
- sha256 conferido com o manifesto quando chegam os bytes do arquivo. Servidor com `Content-Encoding: gzip` faz o fetch descomprimir antes, e aí o hash não é conferido: publicar como `application/gzip` sem `Content-Encoding`.

Paridade com o motor sobre o dicionário inteiro (`bench/paridade_loader.mjs`, fatias de 50 mil entradas, 150 endereços × 3 formas de consulta):

| Município | fatias | iguais | KB por consulta fria (mediana / máx.) |
|---|---|---|---|
| São Paulo | 73 | 450/450 | 1.329 / 2.357 |
| Fortaleza | 18 | 450/450 | 637 / 1.149 |
| Goiânia | 12 | 450/450 | 672 / 1.204 |
| Brasília | 20 | 448/450 | 749 / 1.247 |

As 2 diferenças do DF são um CEP espalhado em mais de 3 fatias. A paridade com dados reais achou um bug que o teste sintético não pegava (blocking aninhado duas vezes, o que forçava varredura completa e mudava a via escolhida).

## Riscos de arquitetura em aberto

1. **Capitais grandes.** "Um arquivo por município" provavelmente não cabe no navegador para São Paulo e outras capitais (não medido). Desenho candidato: índice leve de logradouros por município, mais shards de pontos por logradouro ou faixa de CEP, baixados sob demanda.
2. **Formato do cliente.** Parquet como artefato canônico do pipeline é bom (auditável, colunar). Para o cliente, ler Parquet exige uma biblioteca e não traz índice de busca. Candidato: formato próprio já indexado, gerado do Parquet, com fatias para os municípios grandes. Falta medir o índice de vias e prototipar.
3. **Redução 236 MB → 3,5 MB no DF.** Medido: sem perda 25 MB, enxuto e comprimido 9,0 MB. O número do README só vale se o método de agregação for descrito.
4. **Benchmark.** O sintético mede robustez a ruído, não calibra confiança. A calibração usa bases de fora do CNEFE, com pouca moradia e quase sem quadra e lote; pontos conferidos em campo ainda não existem.
5. **Hospedagem.** Limites de tamanho de npm, jsDelivr e GitHub Pages precisam ser conferidos antes de escolher a distribuição.
6. **CI.** O benchmark do CI roda sobre um recorte fixo e versionado, nunca sobre o CNEFE inteiro.

## Ordem de execução

1. ~~Esqueleto do repositório e porte com testes de regressão~~
2. ~~Pipeline CNEFE → Parquet por UF, com manifesto e hash~~ (feito)
3. Análise exploratória por UF
4. ~~Medir tamanho por município~~, ~~medir o índice de vias e decidir o formato~~ (feito; índice gerado para os 5.570 municípios)
5. Generalização do motor: número sem vírgula, abreviações e títulos, vizinho mais próximo, parser do DF
6. Benchmark e calibração por UF (benchmark sintético feito; calibração pendente)
