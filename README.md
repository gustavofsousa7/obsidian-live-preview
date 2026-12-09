# Obsidian Live Preview

[![CI](https://github.com/gustavofsousa7/obsidian-live-preview/actions/workflows/ci.yml/badge.svg)](https://github.com/gustavofsousa7/obsidian-live-preview/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/gustavofsousa7/obsidian-live-preview)](https://github.com/gustavofsousa7/obsidian-live-preview/releases/latest)
[![Licença: MIT](https://img.shields.io/github/license/gustavofsousa7/obsidian-live-preview)](LICENSE)

Leia suas notas Markdown no VS Code como um texto matemático composto em LaTeX, no espírito do Obsidian, sem sair do editor em que a IA trabalha.

O arquivo continua cru no editor nativo do VS Code (modo de edição). Com um clique, `Ctrl+Alt+V` ou um comando, a mesma nota aparece composta (modo de visualização):

- fonte Latin Modern;
- texto justificado e hifenizado em português;
- equações MathJax numeradas;
- teoremas no estilo `amsthm`;
- tabelas `booktabs`;
- callouts, wikilinks e embeds.

A visualização acompanha cada alteração, inclusive as ainda não salvas e as feitas pela IA.

<p align="center">
  <img src="docs/images/visualizacao.png" width="660" alt="Visualização da nota de exemplo no tema papel: título centralizado, texto justificado em Latin Modern, definição, equação numerada (1), referências cruzadas, teorema em itálico e demonstração com o quadradinho no fim.">
</p>

A extensão **só lê** os arquivos. Ela grava apenas quando você pede: marcar uma tarefa (opcional), criar uma nota a partir de um link ou exportar HTML.

## Recursos

- **Página com cara de LaTeX:**
  - coluna central de largura ajustável (cerca de 89 caracteres por linha no padrão) e fundo cor de papel;
  - recuo de parágrafo e títulos em negrito;
  - bloco de título `\maketitle` a partir do frontmatter;
  - três temas: papel, escuro e o tema do VS Code;
  - três larguras de página: clássica, larga e ajustada à janela;
  - impressão em A4 sem quebrar equações, teoremas e tabelas.
- **Matemática (MathJax 3, SVG):**
  - fórmulas `$…$` e `$$…$$` com as regras do Obsidian (`custa $5 e $10` não vira fórmula);
  - os ambientes do `amsmath` (`align`, `gather`, `multline`, `cases`, matrizes, `array`…) empilhados na altura real;
  - erros em vermelho com a mensagem ao passar o mouse;
  - macros próprias e o LaTeX original copiado com `Ctrl+C`.
- **Numeração e referências:**
  - `\label{eq:…}`, `\eqref`, `\ref`, `\tag`, `\notag`, numeração por linha em `align` e por seção;
  - balão com a equação ao passar o mouse sobre a referência;
  - avisos no painel Problemas para rótulos duplicados ou inexistentes;
  - autocompletar ao digitar `\eqref{`.
- **Teoremas:** `> [!teorema] Nome`, lema, proposição, corolário, conjectura, definição, exemplo, observação, exercício, demonstração (com ∎) e solução, em português ou inglês, com contadores e `\ref`.
- **Callouts do Obsidian:** todos os tipos, dobráveis com `+` e `-`, ícones discretos e cores configuráveis.
- **Wikilinks e embeds:**
  - `[[nota]]`, `[[nota#Seção]]`, `[[nota#^bloco]]`, `[[nota|apelido]]`, `[[#Seção]]`;
  - `![[nota]]`, `![[imagem.png|300]]`, `![[arquivo.pdf]]`;
  - navegação com voltar e avançar dentro da visualização;
  - no editor: `Ctrl+clique` e autocompletar ao digitar `[[`.
- **Mais:** notas de rodapé ao fim da seção, `==destaque==`, `#tags`, `%%comentários%%` ocultos, tarefas ☐/☑, realce de sintaxe nos blocos de código, sumário clicável, exportação para um HTML autossuficiente.

## Instalação

Pelo VS Code: abra o painel de Extensões (`Ctrl+Shift+X`), procure **Obsidian Live Preview** e clique em **Install**. A página da extensão no Marketplace é https://marketplace.visualstudio.com/items?itemName=gustavofsousa7.obsidian-live-preview.

Cada versão também fica nas *releases* do GitHub como arquivo `.vsix`, para instalar pela paleta de comandos com **Extensions: Install from VSIX...**.

### A partir do código-fonte

Na pasta do projeto:

```powershell
npm run install:local
```

O script confere os tipos, roda os testes, gera o `.vsix`, instala no VS Code e confirma a instalação. Depois, no VS Code, execute **Developer: Reload Window**.

Sem o comando `code` no PATH, instale manualmente:

1. Abra a paleta de comandos.
2. Escolha **Extensions: Install from VSIX...**.
3. Selecione o arquivo `obsidian-live-preview-<versão>.vsix` gerado.

## Uso

| Ação | Como |
| --- | --- |
| Alternar edição e visualização | `Ctrl+Alt+V` (macOS: `Cmd+Alt+V`), ícone de livro na barra de título do editor ou **Obsidian Live: Alternar edição e visualização** |
| Visualização ao lado, com rolagem sincronizada | **Obsidian Live: Abrir visualização ao lado** (também no menu da barra de título) |
| Ir ao trecho no editor | duplo clique na visualização |
| Abrir uma nota ligada | clique no wikilink (abre em visualização); `Ctrl+clique` abre no editor |
| Voltar / avançar entre notas | botões da barra do painel ou `Alt+←` / `Alt+→` |
| Sumário, tamanho da fonte, largura da página, tema | botões da barra do painel |
| Copiar fórmulas | `Ctrl+C` copia o LaTeX com `$`; botão direito numa fórmula › **Copiar LaTeX** copia só o TeX |
| Exportar | **Obsidian Live: Exportar HTML** (gera o `.html` ao lado da nota e o abre no navegador, de onde se imprime em PDF) |
| Ver o registro | **Obsidian Live: Mostrar registro** (Saída › Obsidian Live) |
| Recarregar o índice de notas | **Obsidian Live: Reindexar notas e recompor visualizações** |

A barra de status mostra o modo atual; clicar nela alterna o modo.

### Sintaxe em resumo

```markdown
---
title: Notas de Cálculo
author: Gustavo
date: 2026-12-09
---

A função $f(x) = x^2$ é contínua.

$$
\lim_{x \to 0} \frac{\sin x}{x} = 1 \label{eq:limite}
$$

Pela \eqref{eq:limite}, ...

> [!teorema] Pitágoras
> \label{thm:pit}
> Em um triângulo retângulo, $a^2 + b^2 = c^2$.

> [!demonstracao]
> Segue do Teorema \ref{thm:pit}.

> [!tip]- Dica dobrada
> Conteúdo oculto até clicar.

Veja [[Derivadas#Regra da cadeia|a regra da cadeia]] e ![[figura.png|300]].
```

O arquivo `test/fixtures/showcase.md` mostra todos os recursos de uma vez.

## Configurações

Todas ficam em **Configurações › Extensões › Obsidian Live Preview** (prefixo `obsidianLive.`).

| Configuração | Padrão | O que faz |
| --- | --- | --- |
| `view.theme` | `paper` | Tema: `paper`, `dark` ou `vscode` (segue o tema do VS Code) |
| `view.pageWidth` | `wide` | Largura da coluna: `classic` (~73 caracteres por linha), `wide` (~89) ou `full` (ocupa o painel); também pelo botão ↔ do painel |
| `view.fontSize` | `17` | Tamanho do texto em pixels (também pelos botões − e +) |
| `view.paragraphStyle` | `indent` | `indent` (recuo, como no LaTeX) ou `spaced` (espaço entre parágrafos) |
| `view.numberSections` | `false` | Numera os títulos: 1, 1.1, 1.1.1 |
| `view.theoremNumbering` | `shared` | `shared`, `separate` ou `bySection` (3.1, 3.2…) |
| `view.theoremStyle` | `rule` | `plain`, `rule` (filete à esquerda) ou `box` |
| `view.frontmatter` | `card` | `card` (bloco de título e tabela recolhível) ou `hidden` |
| `view.strictLineBreaks` | `false` | Quebra simples vira espaço, como no CommonMark e no LaTeX |
| `view.interactiveTasks` | `false` | Marcar tarefas clicando na visualização (altera o arquivo) |
| `view.syncScroll` | `true` | Rolagem sincronizada com a visualização ao lado |
| `view.updateDelay` | `150` | Espera, em ms, antes de atualizar após uma alteração |
| `view.openByDefault` | `false` | Abrir as notas já em visualização |
| `view.openByDefaultGlobs` | `[]` | Globs que abrem em visualização, como `**/Aulas/**/*.md` |
| `view.replaceEditorTab` | `true` | No modo de mesma aba, a visualização ocupa o lugar da aba de texto (nunca fecha uma aba com alterações não salvas) |
| `math.enabled` | `true` | Compor as fórmulas com MathJax |
| `math.numbering` | `labeled` | Numerar equações com `\label` (`labeled`), todas (`all`) ou nenhuma (`off`) |
| `math.numberBySection` | `false` | Numeração (2.1), (2.2)… pelos títulos de nível 1 e 2 |
| `math.macros` | `{}` | Macros TeX, por exemplo `{ "R": "\\mathbb{R}", "norm": ["\\left\\lVert #1 \\right\\rVert", 1] }` |
| `math.macrosFile` | `macros.tex` | Arquivo com `\newcommand` na raiz do workspace (vazio desativa) |
| `theorems.enabled` | `true` | Ambientes de teorema |
| `callouts.enabled` | `true` | Callouts do Obsidian |
| `callouts.colors` | `{}` | Cores por tipo, como `{ "note": "68, 138, 255", "warning": "#e0a000" }` |
| `wikilinks.enabled` | `true` | Wikilinks na visualização e no editor |
| `embeds.enabled` | `true` | Embeds de nota, imagem e PDF |
| `highlight.enabled` | `true` | `==destaque==` |
| `tags.enabled` | `true` | `#tags` |
| `comments.enabled` | `true` | Ocultar `%%comentários%%` |
| `codeHighlight.enabled` | `true` | Realce de sintaxe no código |
| `hyphenation.enabled` | `true` | Hifenização em português |
| `footnotes.endOfSection` | `true` | Notas de rodapé ao fim da seção (desligado: ao fim do documento) |
| `editor.diagnostics` | `true` | Avisos de rótulos no painel Problemas |
| `editor.completion` | `true` | Autocompletar de `[[` e `\eqref{` |
| `editor.links` | `true` | Wikilinks clicáveis no editor |
| `maxLines` | `20000` | Acima disso, o arquivo é composto por seção, sob demanda |

O tema, a largura e o tamanho da fonte escolhidos pelos botões do painel valem até a configuração correspondente ser alterada.

## Desempenho

Medições neste PC, com uma nota sintética de 2.000 linhas e 100 fórmulas (`npm test`):

- **Primeira abertura:** cerca de 0,7 s.
- **Atualização ao mudar um parágrafo:** cerca de 90 ms. Só os blocos alterados são trocados na página.

Cada composição registra o tempo, o número de blocos e o de fórmulas na Saída › Obsidian Live.

## Solução de problemas

- **A extensão não ativa:**
  - confira se a versão do VS Code atende a `engines.vscode` (1.146 ou mais recente) em **Ajuda › Sobre**;
  - abra **Saída › Obsidian Live** e veja se há erros;
  - confira se o arquivo é reconhecido como Markdown (canto inferior direito).
- **Fórmulas sem cor ou invisíveis:**
  - troque o tema pelo botão do painel (ou em `obsidianLive.view.theme`);
  - execute **Developer: Reload Window**.
- **Uma fórmula aparece em vermelho:** é um erro de LaTeX. A mensagem do MathJax aparece ao passar o mouse; macros ausentes vão em `obsidianLive.math.macros` ou no `macros.tex`.
- **Lentidão:**
  - reduza `obsidianLive.maxLines` para compor arquivos grandes por seção;
  - aumente `obsidianLive.view.updateDelay`;
  - desligue recursos que não usa (`hyphenation.enabled`, `codeHighlight.enabled`…).
- **Conflito com outra extensão de Markdown** que também renderiza no editor ou troca o atalho `Ctrl+Alt+V`: desative uma delas, ou troque o atalho em **Atalhos de Teclado**.
- **Um wikilink aparece tracejado:** a nota não foi encontrada nas pastas abertas. Clique para criá-la, ou execute **Obsidian Live: Reindexar notas e recompor visualizações**.

## Desenvolvimento

| Comando | O que faz |
| --- | --- |
| `npm run build` / `npm run watch` | Gera `dist/extension.js` e `dist/webview.js` com esbuild |
| `npm test` | Testes de unidade (vitest): analisador, matemática, numeração, links, desempenho |
| `npm run test:integration` | Teste de integração no VS Code instalado (`@vscode/test-electron`) |
| `npm run lint` | ESLint e checagem de tipos |
| `npm run install:local` | Testa, empacota e instala |
| F5 | Abre uma janela de desenvolvimento com a extensão e as notas de teste |

As decisões de projeto estão em `docs/decisoes.md`, na pasta do projeto.

## Contribuir

Este é um projeto aberto, em evolução. Relatos de erro, ideias e *pull requests* são bem-vindos: veja `CONTRIBUTING.md` para preparar o ambiente, rodar os testes e conhecer as convenções. Cada versão instalável (`.vsix`) fica nas *releases* do repositório.

## Fontes e licenças

As fontes Latin Modern Roman e Latin Modern Mono, embutidas em `media/fonts/`, são distribuídas sob a **GUST Font License**:

- licença: https://www.gust.org.pl/projects/e-foundry/licenses
- cópia incluída: `media/fonts/GUST-FONT-LICENSE.txt`

As fórmulas são compostas com MathJax (Apache 2.0).

Este é um projeto independente, sem vínculo com o Obsidian nem com a empresa que o desenvolve. "Obsidian" é marca de seus respectivos donos e aparece aqui só para indicar a sintaxe de notas com que a extensão é compatível.

O código da extensão está sob a licença MIT (arquivo `LICENSE`).
