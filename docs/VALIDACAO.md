# Validação com referência independente

O benchmark do Candeia sorteia endereços do próprio CNEFE, a mesma base do índice, e por isso é otimista. Esta amostra compara o motor com coordenadas que não vêm do CNEFE. As regras abaixo foram escritas antes do sorteio e antes de rodar qualquer motor. O sorteio está em `pipeline/sortear_validacao.py`.

## Bases

| Base | Coordenada de referência | Endereços por parte | Limite de acerto |
|---|---|---|---|
| Postos de combustível, [API da ANP](https://www.gov.br/anp/pt-br/centrais-de-conteudo/paineis-dinamicos-da-anp/paineis-dinamicos-do-abastecimento/api-revendedores-manual-usuario.pdf) | GPS registrado por fiscal (ANP, órgão conveniado ou programa de qualidade), com acurácia declarada de até 20 m | 1.500 | 100 m |
| Locais de votação de 2024, [TSE](https://dadosabertos.tse.jus.br/dataset/eleitorado-2024) (CC BY) | Coordenada do cadastro eleitoral; o TSE não descreve como foi obtida | 1.500 | 500 m |
| Cadastro de endereços de [Belo Horizonte](https://dados.pbh.gov.br/dataset/endereco-cadastro-tecnico-municipal) (CC BY) e de [Contagem](https://github.com/digital-guard/preserv-BR/tree/main/data/MG/Contagem/_pk0009.01) (CC0, pelo AddressForAll) | Ponto do imóvel no cadastro da prefeitura | 1.000 | 100 m |

Coordenadas informadas pelo próprio posto ficam de fora: não têm acurácia declarada. Porto Alegre foi descartada porque os pontos publicados não trazem o nome da rua.

## As bases copiam o CNEFE?

Não há sinal disso. Em 170 municípios, medimos a distância de cada ponto de referência ao ponto do CNEFE mais próximo. O controle é o mesmo ponto deslocado 30 m numa direção sorteada. Uma cópia apareceria como excesso de coincidências abaixo de 1 m em relação ao controle.

| Base | Pontos | Mediana | Até 0,3 m (controle) | Até 1 m (controle) |
|---|---|---|---|---|
| ANP, fiscal | 823 | 13,5 m | 0,12% (0,12%) | 0,12% (0,61%) |
| TSE | 2.503 | 12,4 m | 0,00% (0,04%) | 0,56% (0,44%) |
| Belo Horizonte | 5.000 | 5,2 m | 0,38% (0,12%) | 2,96% (1,14%) |
| Contagem | 3.000 | 5,1 m | 0,20% (0,10%) | 2,73% (0,83%) |

Nas duas cidades o excesso é o esperado de dois levantamentos do mesmo imóvel, e não há acúmulo em zero. O teste não descarta que parte das coordenadas do TSE venha de outro geocodificador.

## Sorteio

1. **Separação por município.** Nenhuma cidade aparece nas duas partes. Os 236 municípios das amostras anteriores só entram no desenvolvimento. Os demais se alternam entre as partes dentro de cada estrato, na ordem de um hash com semente fixa. Belo Horizonte fica no desenvolvimento e Contagem no holdout.
2. **Estratos.** UF × população no Censo 2022: até 20 mil, 20 a 100 mil, 100 a 500 mil e acima de 500 mil. Os estratos se revezam, um endereço por vez. Quem esgota cede a vez aos outros.
3. **Teto de 15 endereços por município** na ANP e no TSE, com até 5 na primeira passada.
4. **Filtros, iguais para todos os motores:** ponto dentro do município (tolerância de cerca de 200 m); coordenada repetida em endereços diferentes sai inteira; no TSE, pelo menos 4 casas decimais; em Belo Horizonte, só número existente no local.
5. **O endereço fica como a fonte escreve**, inclusive sem número, "S/N" e zona rural. Contagem não tem bairro nem CEP.
6. **Pesos** pela população do estrato. O número sem peso também é publicado.

## Holdout

O holdout é sorteado com um segredo fora do repositório e gravado só cifrado. Ele abre uma vez, com o commit das regras anotado antes, e depois passa a ser amostra de desenvolvimento. O registro de cada sorteio fica em `docs/validacao_resumo.json`: totais e sha256 do segredo, das fontes e dos arquivos. Os endereços não são publicados.

## O que será medido

- Fração até 100 m, até 500 m e acima de 1 km (sem resposta conta como acima de 1 km), por base. Não há média única entre as bases.
- Fração dos erros dentro do `raio` declarado.
- Regra nova é comparada em pares, no mesmo endereço antes e depois.
- Intervalo de 95% por reamostragem de municípios. Belo Horizonte e Contagem são uma cidade cada: o intervalo ali vale só para a cidade.

## Limites

- Posto fica em avenida, rodovia e esquina; local de votação costuma ser escola. Moradia só aparece em Belo Horizonte e Contagem. O resultado não é "a acurácia no Brasil".
- As cidades acima de 500 mil habitantes são poucas no holdout, porque quase todas as capitais já foram usadas.
- O DF tem um só município, já usado, e fica só no desenvolvimento.
- Em Belo Horizonte, a fonte repete o identificador de alguns imóveis com pontos diferentes, e o sorteio não junta as repetições: as 1.000 linhas do desenvolvimento são 994 imóveis. As medições contam cada um uma vez.
- A referência também erra. Antes de publicar, 100 pontos por base são conferidos em imagem de satélite.
- O portal da ANP não informa a licença do dado; por isso, só saem totais e métricas.
