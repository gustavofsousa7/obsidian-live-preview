# Decisões de projeto

Registro das provas de conceito, das escolhas feitas durante a construção e dos casos difíceis encontrados. As decisões da seção 2 do pedido original foram mantidas.

## Ambiente de referência

- VS Code 1.149.1, Windows 11.
- `@types/vscode` 1.146.0, a versão mais recente publicada no npm. Por isso `engines.vscode` é `^1.146.0`: o `vsce` exige que `engines` não seja menor que os tipos, e a faixa aceita a versão instalada.
- `mathjax-full` 3.2.2, `remark-parse` 11, `micromark` 4 e `hyphen` 1.14.

## Fase 0: provas de conceito

| Prova | Resultado | Como foi verificado |
| --- | --- | --- |
| Painel no mesmo grupo e ao lado, com botão na barra de título, `Ctrl+Alt+V` e botão de volta à edição | Funciona | Teste de integração: alterna, volta à edição e abre ao lado |
| MathJax SVG no host, sem DOM (`liteAdapter`) | Funciona: inline na linha de base (`vertical-align` do próprio SVG) e `align` empilhado centralizado | Testes de unidade de matemática e conferência visual |
| Fontes Latin Modern por `asWebviewUri` | Funciona: o painel informa as faces carregadas (LMRoman10 regular, itálico e negrito, LMRomanCaps10, LMMono10) | Teste de integração (sonda do painel) |
| `hyphens: auto` com `lang="pt-BR"` | **Não funciona** no Chromium do VS Code 1.149.1, que não traz dicionários de hifenização | Teste de integração (sonda do painel): "hifenização nativa pt-BR: indisponível" |
| Atualização ao vivo trocando só os blocos alterados | Funciona: um parágrafo alterado e um bloco novo trocam 2 de 80 blocos, sem recarregar a página | Teste de integração e página de teste do script do painel (`scripts/webview-harness.mjs`) |
| Duplo clique levando o editor à linha | Funciona | Teste de integração e página de teste do script do painel |

**Consequência da hifenização:** o host insere hífens suaves (U+00AD) com o pacote `hyphen`, padrões TeX do português, mínimos de 2 letras antes e 3 depois da quebra, como no `babel-portuguese`. A hifenização fica de fora de código, fórmulas, links e títulos. A sonda continua no painel e registra o resultado na Saída "Obsidian Live", para acompanhar versões futuras do VS Code. Com `obsidianLive.hyphenation.enabled` desligado, a página usa `hyphens: auto`, que vale no HTML exportado aberto num navegador com dicionários.

## Desvios da pilha sugerida

- **`remark-math` foi trocado por uma extensão própria do micromark** (`src/render/syntax/obsidian.ts`). O `remark-math` segue as regras do Pandoc e comporia `custa $5 e $10` como fórmula. A extensão própria segue as regras do Obsidian:
  - nada de espaço logo após o `$` de abertura nem antes do de fechamento;
  - `\$` é texto;
  - `$` dentro de código é ignorado.

  A mesma extensão reconhece `$$` em várias linhas, inclusive dentro de citações e listas, `%%comentários%%` em linha e em bloco, e wikilinks. Como os wikilinks são construções do analisador, `[[` dentro de código fica naturalmente de fora.
- **Os plugins `rehype-*` foram trocados pelas bibliotecas que eles usam por dentro:** `mdast-util-to-hast`, `hast-util-raw`, `hast-util-sanitize`, `hast-util-to-html`, e `lowlight`, que é o `highlight.js` com saída em árvore. Motivo: o pipeline serializa cada bloco de nível superior separadamente (id, linha, hash) e intercala passos próprios entre a conversão e a serialização (fórmulas, embeds, rodapés por seção, hifenização). Os plugins só entregam uma string por documento. O HTML cru continua passando pelo sanitizador com esquema próprio.
- **Troca de tema sem recompor as fórmulas.** O pedido diz que, ao trocar de tema, "tudo é renderizado de novo". Os SVGs do MathJax usam `currentColor`, então a fórmula assume a cor do texto do tema na hora, sem nova composição: o resultado é o mesmo e a troca é instantânea. Mudanças que alteram o conteúdo (numeração, macros, recursos) recompõem tudo.

## Tipografia

- **Largura da coluna: 33em, não 40em.** O pedido traz "cerca de 40 em" e "65 a 75 caracteres por linha", que não são compatíveis com o Latin Modern Roman a 17 px. Medido no painel: 33em dá 561 px de texto e cerca de 73 caracteres por linha; 40em daria 680 px e cerca de 89. Prevaleceu a contagem de caracteres, que é o objetivo tipográfico. A largura é a variável CSS `--measure` em `media/view.css`.
- **Largura configurável (depois da 0.1.0).** No uso real, a coluna de 33em pareceu estreita em painéis largos. Passou a haver a configuração `obsidianLive.view.pageWidth` e um botão no painel: `classic` (33em, ~73 caracteres), `wide` (40em, ~89, o novo padrão, que é o valor do pedido original) e `full` (ocupa o painel, com margens de 5% da janela). A impressão continua sem margens extras.
- **Teoremas:** estilo padrão `rule` (filete fino à esquerda e fundo muito leve); `plain` e `box` estão em `obsidianLive.view.theoremStyle`. Demonstrações e soluções ficam sempre sem moldura, com ∎ à direita.
- **Marcadores de lista:** •, –, ∗ por nível; numeração 1., (a), i.
- **Impressão:** `@media print` com margens A4, sem a barra do painel, evitando quebrar equações, teoremas e tabelas.

## Matemática

- **Numeração:** a extensão conta as equações numa passada global e injeta `\tag{n}` no TeX antes de compor. Em `align`, `gather` e `multline`, injeta um `\tag` por linha no nível mais externo; `\\` dentro de `cases`, `matrix` e `aligned` não conta. A chave do cache é o TeX já com o `\tag`, então inserir uma equação no meio só recompõe as fórmulas cujo número mudou.
- **Copiar:** `Ctrl+C` numa seleção com fórmulas coloca o LaTeX original com `$…$` ou `$$…$$`. O menu de contexto "Copiar LaTeX" copia só o TeX da fórmula, sem delimitadores, pronto para colar dentro de outra fórmula ou num `.tex`.
- **Macros:** vêm de `obsidianLive.math.macros` e de `macros.tex` na raiz do workspace (`\newcommand`, `\renewcommand`, `\def`, `\DeclareMathOperator`, `\newenvironment`). Mudanças em `macros.tex` recompõem as visualizações abertas.
- **Aquecimento:** 1,5 s depois da ativação, se nenhuma visualização estiver aberta, a extensão compõe uma nota mínima. Assim a primeira visualização não paga a inicialização do MathJax, que leva cerca de 100 ms.

## Links, embeds e arquivos

- **Índice:** `workspace.findFiles` para notas, imagens, PDF, áudio e vídeo, atualizado por `FileSystemWatcher`. Em caso de empate de nomes, vence o caminho mais curto, como no Obsidian. Notas fora do workspace (arquivo aberto avulso) são procuradas na pasta do arquivo.
- **PDF:** clique abre no programa padrão; `Ctrl+clique` abre no VS Code.
- **Nota inexistente:** o link aparece atenuado e tracejado. Ao clicar, a extensão oferece "Criar nota" e só cria se o botão for clicado.
- **Escrita em arquivo:** a extensão só grava nestes casos, todos por ação explícita:
  - marcar uma tarefa, com `obsidianLive.view.interactiveTasks` ligado;
  - "Criar nota";
  - "Exportar HTML", que escreve o `.html` ao lado da nota e pergunta antes de substituir um arquivo que não foi gerado por ela.

  O teste de integração confere que o arquivo não muda em todas as outras operações.

## Desempenho

Medido neste PC (`npm test`, `test/perf.test.ts`) com a nota sintética de 2.000 linhas e 100 fórmulas (`test/dev/bigNote.ts`):

- **Primeira abertura:** cerca de 0,7 s, dos quais cerca de 0,45 s são do MathJax.
- **Atualização após mudar um parágrafo:** mediana de cerca de 90 ms. As 100 fórmulas vêm do cache.

Como se chegou lá:

- **Análise incremental** (`src/render/incremental.ts`). O micromark sozinho levava cerca de 230 ms por análise completa. O texto é dividido em linhas em branco que não podem estar dentro de um bloco:
  - cerca, HTML, `$$` ou `%%` aberto;
  - linha seguinte recuada, com marcador de lista ou `---`/`+++`.

  Cada pedaço é analisado e guardado em cache (LRU, 6.000 pedaços), e as posições são deslocadas. A análise é refeita inteira quando:
  - o documento tem definições de link ou de nota de rodapé;
  - o frontmatter não fecha;
  - um pedaço termina com um bloco aberto;
  - um `$$`/`%%` não reconhecido tem fechamento num pedaço seguinte.

  A equivalência com a análise inteira, posições incluídas, é testada por casos fixos e por 24.000 documentos aleatórios (6 sementes × 4.000).
- **Atraso adaptativo:** a espera é `max(updateDelay, min(1000, 1,5 × duração da última composição))`, para que notas enormes não travem a digitação.
- **Arquivos grandes:** acima de `obsidianLive.maxLines`, a barra avisa e o arquivo é composto por seção. As duas primeiras seções vêm prontas; as demais são compostas ao entrar na tela ou pelo botão "Mostrar esta seção".

## Casos difíceis do analisador

- **`$$` ou `%%` sem fechamento.** Uma construção de bloco do micromark que atravessa uma quebra de linha e depois desiste deixa o rastreamento de citações e listas fora de sincronia: as listas e citações seguintes viravam parágrafos. Solução: a construção decide na linha de abertura, olhando o próprio texto, se existe uma linha de fechamento adiante.
  - Sem fechamento, a abertura é texto comum, como no Obsidian.
  - Com fechamento, o bloco se comporta como uma cerca de código: termina no fechamento, no fim do contêiner (citação, item de lista) ou no fim do documento.
- **Frontmatter sem fechamento.** Com um `---` na linha 1 sem fechamento, o `remark-frontmatter` muda a leitura das linhas seguintes. Nesses documentos a análise é sempre inteira, para dar o mesmo resultado do `remark`.
- **Posições depois do HTML cru.** O `hast-util-raw` descarta as posições quando não recebe o arquivo de origem. Em notas com `<kbd>` ou outro HTML, todos os blocos ficavam com linha 0, o que quebrava a rolagem sincronizada e o duplo clique. O pipeline passa o texto num `VFile`; há teste de regressão.

## Segurança

- **CSP:** `default-src 'none'`; scripts só com nonce; imagens e mídia de `cspSource`, `https:` e `data:`; fontes de `cspSource` e `data:`.
- **`localResourceRoots`:** `media/`, a pasta da nota e as pastas do workspace.
- **Conteúdo:** o HTML do conteúdo é sanitizado (sem `<script>`, atributos `on*`, `iframe` e `javascript:`), e `enableCommandUris` fica desligado.
- **Links:** só `http(s):` e `mailto:` abrem fora, no navegador padrão.
- **Imagens inexistentes:** ficam sem endereço, só com o aviso tracejado.

## Fora do escopo ou limitado nesta versão

- **Live Preview dentro do editor:** não foi feito. O analisador e a numeração (`analyzeMarkdown` em `src/render/pipeline.ts`) não dependem do VS Code e podem ser reaproveitados.
- **Recursos do Obsidian não incluídos:** Mermaid, plugins do Obsidian, Canvas, grafo, backlinks e sincronização ficaram de fora, como pedido.
- **Edição na visualização:** a visualização é somente leitura. A única exceção são as tarefas, quando `interactiveTasks` está ligado.
- **Commits:** a pasta não é um repositório git, então não houve commits.
