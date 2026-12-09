# Como contribuir

Sugestões, relatos de erro e melhorias são bem-vindos. Para relatar um problema, abra uma *issue* com:

- a versão do VS Code (**Ajuda › Sobre**) e do sistema;
- um trecho mínimo de Markdown que mostre o problema;
- o que apareceu e o que você esperava;
- as linhas relevantes de **Saída › Obsidian Live**, se houver.

## Preparar o ambiente

Requisitos: Node.js 20 ou mais recente e VS Code 1.146 ou mais recente.

```powershell
npm ci
npm run build
```

Pressione F5 no VS Code para abrir uma janela de desenvolvimento com a extensão e as notas de `test/fixtures/`.

## Antes de enviar uma mudança

```powershell
npm run lint
npm test
npm run test:integration
```

- `npm test` roda os testes de unidade (vitest).
- `npm run test:integration` abre o VS Code instalado com a extensão e confere alternar, abrir ao lado, atualizar e navegar.
- Toda correção de erro deve vir com um teste que falhava antes dela.

O GitHub Actions roda lint, testes e empacotamento a cada *push* e *pull request*.

## Convenções

- **Idiomas:** código e comentários em inglês; textos da interface, README e mensagens em português do Brasil.
- **Escrita em arquivo:** a extensão só lê arquivos. Qualquer escrita precisa ser uma ação explícita do usuário.
- **Editor nativo:** a extensão não altera o editor nativo; o modo de edição é o editor padrão do VS Code.
- **Decisões de projeto:** decisões que mudam comportamento ou arquitetura vão para `docs/decisoes.md`.
- **Versões:** mudanças visíveis entram no `CHANGELOG.md`.

## Estrutura

| Pasta | Conteúdo |
| --- | --- |
| `src/render/` | Markdown → HTML: analisador, MathJax, numeração, teoremas, hifenização |
| `src/view/` | painel, sincronização de rolagem, script da visualização |
| `src/links/` | índice de notas e resolução de wikilinks |
| `src/editor/` | diagnósticos, autocompletar e links no editor |
| `media/` | CSS, fontes e ícones |
| `test/` | testes, notas de exemplo e ferramentas de desenvolvimento |

## Publicar uma versão

1. Atualize `version` no `package.json` e o `CHANGELOG.md`.
2. Rode `npm run install:local` para testar, empacotar e instalar localmente.
3. Anexe o `.vsix` gerado a uma *release* no GitHub.
