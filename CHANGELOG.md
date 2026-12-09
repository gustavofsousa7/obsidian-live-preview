# Registro de mudanças

## 0.2.1 — 2026-12-09

- Primeira versão publicada no Marketplace do VS Code, com o ID `gustavofsousa7.obsidian-live-preview`. Quem instalou a 0.1.0 ou a 0.2.0 pelo `.vsix` (ID `gustavo-local.obsidian-live-preview`) deve desinstalar essa versão antes de instalar a do Marketplace, para não ficar com duas cópias.
- Aviso no README e na descrição de que o projeto é independente do Obsidian.
- Categorias do Marketplace: Visualização, Educação e Linguagens de programação.

## 0.2.0 — 2026-12-09

- **Largura da página configurável:** nova configuração `obsidianLive.view.pageWidth` (`classic`, `wide` ou `full`) e botão ↔ na barra do painel para alternar. O padrão passa a ser `wide` (40em, cerca de 89 caracteres por linha); a coluna anterior continua disponível como `classic`.

## 0.1.0 — 2026-12-09

Primeira versão.

- **Dois modos:** edição no editor nativo, sem decorações, e visualização somente leitura num painel. A visualização abre na mesma aba ou ao lado, com rolagem sincronizada nos dois sentidos. Alterna por `Ctrl+Alt+V`, pelo botão da barra de título ou por comando.
- **Atualização ao vivo** a partir do texto aberto, inclusive não salvo, com troca só dos blocos alterados e rolagem preservada. Duplo clique leva o editor à linha.
- **Tipografia de documento LaTeX:**
  - Latin Modern embutida;
  - texto justificado com hifenização em português;
  - títulos, listas, citações, código com realce, tabelas `booktabs`, notas de rodapé por seção;
  - frontmatter como bloco de título;
  - temas papel, escuro e VS Code;
  - estilo de impressão A4.
- **Matemática com MathJax 3 em SVG:**
  - regras de `$` do Obsidian;
  - ambientes do `amsmath`;
  - macros por configuração e `macros.tex`;
  - erros isolados;
  - cópia do LaTeX original e acessibilidade (`role="img"`).
- **Numeração de equações** (`labeled`, `all`, `off`, por seção), por linha em `align`. Suporte a `\tag`, `\notag`, `\eqref` e `\ref` com balão. No editor, diagnósticos e autocompletar de rótulos.
- **Teoremas** no estilo `amsthm`, com três modos de numeração e três estilos. **Callouts** do Obsidian dobráveis.
- **Wikilinks e embeds:**
  - wikilinks e embeds de nota, seção, imagem e PDF, com profundidade máxima 3 e detecção de ciclo;
  - navegação com histórico dentro da visualização;
  - criação de nota inexistente sob pedido;
  - links clicáveis, definição e autocompletar no editor.
- **Painel e comandos:** barra do painel com voltar, avançar, sumário, tamanho da fonte, tema e volta à edição. Item na barra de status. Exportação para HTML autossuficiente.
- **Desempenho:** cerca de 0,7 s para abrir uma nota de 2.000 linhas com 100 fórmulas e cerca de 90 ms por atualização, com análise incremental e cache de SVG. Arquivos acima de `maxLines` são compostos por seção.
- **Segurança:** CSP com nonce e HTML do conteúdo sanitizado. O arquivo só é alterado por ação explícita (tarefas opcionais, criar nota, exportar).
