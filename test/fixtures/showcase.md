---
title: Notas de Cálculo — uma vitrine do Obsidian Live Preview
author: Gustavo
date: 2026-12-09
disciplina: Cálculo Diferencial e Integral I
tags: [calculo, limites, demonstracao]
---

Este arquivo exibe, de uma só vez, todos os recursos da visualização. O texto corrido é composto em Latin Modern, justificado e hifenizado em português, com recuo de primeira linha nos parágrafos consecutivos, como em um artigo escrito em LaTeX. A matemática inline, como $f(x) = x^2 + 2x + 1$ ou $\int_0^1 x\,dx = \tfrac{1}{2}$, fica na linha de base do texto e no mesmo corpo da fonte.

Um segundo parágrafo serve para conferir o recuo e a hifenização de palavras compridas: a inconstitucionalidade das demonstrações apressadas, a extraordinariamente cuidadosa verificação das hipóteses e a responsabilidade de quem escreve matemática para estudantes iniciantes. Quem lê agradece cada passagem bem explicada e cada hipótese enunciada com clareza.

# Limites e continuidade

## Definição de limite

> [!definicao] Limite
> \label{def:limite}
> Sejam $f\colon I \to \mathbb{R}$ e $a$ um ponto de acumulação de $I$. Dizemos que $\lim_{x \to a} f(x) = L$ quando, para todo $\varepsilon > 0$, existe $\delta > 0$ tal que $0 < |x - a| < \delta$ implica $|f(x) - L| < \varepsilon$.

O limite fundamental trigonométrico é

$$
\lim_{x \to 0} \frac{\sin x}{x} = 1. \label{eq:limite-fundamental}
$$

A Definição \ref{def:limite} e a igualdade \eqref{eq:limite-fundamental} serão usadas a seguir. Uma referência a um rótulo inexistente aparece assim: \eqref{eq:nao-existe}.

> [!teorema] Teorema do Confronto
> \label{thm:confronto}
> Sejam $f$, $g$ e $h$ funções definidas em um intervalo aberto contendo $a$, exceto possivelmente em $a$, com $f(x) \le g(x) \le h(x)$. Se
> $$\lim_{x\to a} f(x) = \lim_{x \to a} h(x) = L,$$
> então $\lim_{x\to a} g(x) = L$.

> [!demonstracao]
> Dado $\varepsilon > 0$, escolha $\delta > 0$ que sirva simultaneamente para $f$ e para $h$. Então, para $0 < |x - a| < \delta$,
> $$L - \varepsilon < f(x) \le g(x) \le h(x) < L + \varepsilon,$$
> o que conclui o argumento.

> [!lema]
> Se $|g(x)| \le M$ perto de $a$ e $\lim_{x\to a} f(x) = 0$, então $\lim_{x \to a} f(x)\,g(x) = 0$.

> [!proposicao] Unicidade
> O limite, quando existe, é único.

> [!corolario]
> Pelo Teorema \ref{thm:confronto}, $\lim_{x\to 0} x \sin(1/x) = 0$.

> [!conjectura] de Goldbach
> Todo número par maior que $2$ é soma de dois primos.

> [!observacao]
> A condição $0 < |x-a|$ exclui o próprio ponto $a$: o valor $f(a)$ não interfere no limite.

> [!exemplo]
> Para $f(x) = 3x + 1$ e $a = 2$, basta tomar $\delta = \varepsilon/3$.

> [!exercicio] Fixação
> Mostre que $\lim_{x\to 1} (x^2 + 1) = 2$ pela definição.

> [!solucao]
> Para $|x - 1| < 1$ vale $|x + 1| < 3$; tome $\delta = \min\{1, \varepsilon/3\}$.

# Equações empilhadas e numeração

Um `align` com uma linha por número, uma linha sem número (`\notag`) e uma com `\tag` manual:

$$
\begin{align}
(a+b)^2 &= (a+b)(a+b) \label{eq:quadrado} \\
        &= a^2 + ab + ba + b^2 \notag \\
        &= a^2 + 2ab + b^2 \tag{$\ast$}
\end{align}
$$

As linhas \eqref{eq:quadrado} e $(\ast)$ mostram o produto notável. Uma função definida por partes, com `cases` aninhado (as quebras internas não contam como linhas):

$$
|x| = \begin{cases}
  x,  & \text{se } x \ge 0, \\
  -x, & \text{se } x < 0.
\end{cases} \label{eq:modulo}
$$

Matrizes de todos os tipos:

$$
A = \begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix}, \quad
B = \begin{bmatrix} a & b \\ c & d \end{bmatrix}, \quad
\det A = \begin{vmatrix} 1 & 2 \\ 3 & 4 \end{vmatrix} = -2, \quad
\begin{Vmatrix} x \end{Vmatrix}
$$

Integrais e somatórios em estilo de exibição:

$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}, \qquad
\sum_{n=1}^{\infty} \frac{1}{n^2} = \frac{\pi^2}{6}, \qquad
\prod_{k=1}^{n} k = n!
$$

$$
\begin{gather}
\nabla \cdot \mathbf{E} = \frac{\rho}{\varepsilon_0} \label{eq:gauss} \\
\nabla \times \mathbf{B} - \mu_0 \varepsilon_0 \frac{\partial \mathbf{E}}{\partial t} = \mu_0 \mathbf{J}
\end{gather}
$$

$$
\begin{multline}
p(x) = a_0 + a_1 x + a_2 x^2 + a_3 x^3 + a_4 x^4 + a_5 x^5 \\
+ a_6 x^6 + a_7 x^7 + a_8 x^8 + a_9 x^9 + a_{10} x^{10}
\end{multline}
$$

$$
\begin{equation}
\begin{split}
f(x) &= (x - 1)^3 \\
     &= x^3 - 3x^2 + 3x - 1
\end{split}
\label{eq:split}
\end{equation}
$$

Macros definidas no próprio arquivo valem para as fórmulas seguintes: $\newcommand{\R}{\mathbb{R}}$ assim $f\colon \R \to \R$ e $\lVert v \rVert$.

Fórmula larga, que ganha rolagem horizontal própria:

$$
\sum_{k=0}^{n} \binom{n}{k} x^k y^{n-k} = (x+y)^n = x^n + n x^{n-1} y + \binom{n}{2} x^{n-2} y^2 + \binom{n}{3} x^{n-3} y^3 + \cdots + n x y^{n-1} + y^n
$$

Um erro proposital de LaTeX não quebra a página: $\frac{1}{$ e também

$$
\begin{align} x &= \undefinedcommand{y} \end{align}
$$

Referências em texto corrido: \eqref{eq:gauss}, \eqref{eq:modulo}, \ref{eq:split} e o rótulo da definição, \ref{def:limite}.

# Listas e tarefas

- Primeiro nível, com marcador •
  - Segundo nível, com travessão
    - Terceiro nível, com asterisco
      - Quarto nível
- Outro item do primeiro nível, com $x \in \mathbb{R}$

1. Primeiro passo
2. Segundo passo
   1. Subitem (a)
   2. Subitem (b)
      1. Subsubitem i
      2. Subsubitem ii
3. Terceiro passo

- [ ] Preparar a lista de exercícios
- [x] Revisar a demonstração do confronto
- [ ] Corrigir as provas da turma B

# Código

Código inline como `f = lambda x: x**2` e `$não é fórmula$` aparece em Latin Modern Mono.

```python
def media(valores: list[float]) -> float:
    """Calcula a média; o $ aqui não é matemática."""
    total = sum(valores)  # soma de todos
    return total / len(valores) if valores else 0.0
```

```ts
const preco = `custa $${valor}`; // [[não é wikilink]]
```

# Tabelas

| Função | Derivada | Domínio |
| :--- | :---: | ---: |
| $x^n$ | $n x^{n-1}$ | $\mathbb{R}$ |
| $\sin x$ | $\cos x$ | $\mathbb{R}$ |
| $\ln x$ | $\dfrac{1}{x}$ | $(0, \infty)$ |
| $e^x$ | $e^x$ | $\mathbb{R}$ |

# Callouts

> [!note]
> Uma nota simples, sem título: aparece o nome do tipo em português.

> [!abstract] Resumo da aula
> Limites, continuidade e o teorema do confronto.

> [!info]
> Informação complementar.

> [!todo] Pendências
> Escrever a seção de derivadas.

> [!tip] Dica
> Desenhe o gráfico antes de calcular.

> [!success]
> Tudo certo com a demonstração.

> [!question]+ Pergunta dobrável (aberta)
> O limite de $\sin(1/x)$ em $0$ existe?

> [!warning]- Atenção (dobrável, fechado)
> Não divida por zero.

> [!failure]
> Esta tentativa falhou.

> [!danger]
> Perigo: hipótese faltando.

> [!bug]
> Erro de sinal na linha 3.

> [!quote] Euclides
> Não há estrada real para a geometria.

> [!desconhecido] Tipo desconhecido
> Usa o estilo de `note`.

# Links e incorporações

Links para outras notas: [[Pitágoras]], [[Pitágoras#Enunciado|o enunciado]], [[Pitágoras#^bloco-um]], [[Aulas/Derivadas|aula de derivadas]], uma seção desta nota: [[#Tabelas]], e uma nota que ainda não existe: [[Nota a criar]]. Link externo: [MathJax](https://www.mathjax.org).

Incorporação de uma seção de outra nota:

![[Pitágoras#Enunciado]]

Incorporação com ciclo proposital (A embute B, que embute A):

![[Ciclo A]]

Imagem com largura indicada e PDF:

![[figura.png|160]]

![[exemplo.pdf]]

Imagem em Markdown comum, com caminho relativo: ![Figura de teste](vault/Anexos/figura.png)

# Outros recursos

Texto com ==destaque amarelo==, uma #tag discreta, um comentário oculto %%que não aparece%% e uma nota de rodapé[^1]. Outra nota de rodapé[^obs] fica no fim desta seção.
Esta linha vem depois de uma quebra simples, que vira quebra de linha como no Obsidian.

> Uma citação em bloco, recuada, com um filete fino à esquerda.
> — Autor desconhecido

---

HTML simples é aceito, como <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>V</kbd> e H<sub>2</sub>O, mas o perigoso é removido: <script>alert('x')</script><img src="x" onerror="alert(1)">.

[^1]: As notas de rodapé são compostas ao fim da seção, em corpo menor, com retorno clicável.
[^obs]: Segunda nota, com fórmula: $e^{i\pi} + 1 = 0$.

# Casos de borda

- Dinheiro não vira fórmula: custa $5 e $10 no total.
- O cifrão escapado \$ fica como texto, e `$x$` em código também.
- Um wikilink dentro de código: `[[não é link]]`.
- Callout dentro de lista:
  > [!tip] Dentro da lista
  > Funciona normalmente.
- Teorema dentro de lista:
  > [!teorema] Aninhado
  > Se $n$ é par, então $n^2$ é par.
- Fórmula de exibição dentro do parágrafo: $$\sum_{i=1}^n i = \frac{n(n+1)}{2}$$ e o texto continua.
