import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderDocument } from '../src/render/pipeline';
import { MathEngine } from '../src/render/math';
import { DEFAULT_OPTIONS, type PipelineOptions } from '../src/render/types';
import { folderHost } from './helpers/host';

const vault = path.join(__dirname, 'fixtures', 'vault');

function render(md: string, patch: Partial<PipelineOptions> = {}, docPath = path.join(vault, 'Teste.md')) {
  return renderDocument(md, { ...DEFAULT_OPTIONS, ...patch }, folderHost(vault, docPath));
}

function html(md: string, patch: Partial<PipelineOptions> = {}): string {
  return render(md, patch).blocks.map((b) => b.html).join('\n');
}

describe('MathJax engine', () => {
  const engine = new MathEngine();
  const formulas = [
    String.raw`\int_0^1 x^2\,dx = \frac13`,
    String.raw`\sum_{k=1}^{n} k = \frac{n(n+1)}{2}`,
    String.raw`\begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix}`,
    String.raw`\begin{vmatrix} a & b \\ c & d \end{vmatrix}`,
    String.raw`f(x) = \begin{cases} 1 & \text{se } x > 0 \\ 0 & \text{caso contrário} \end{cases}`,
    String.raw`\begin{align} a &= b \tag{1} \\ c &= d \tag{2} \end{align}`,
    String.raw`\boldsymbol{\alpha} \cancel{x} \xrightarrow{f} \mathbb{R}`,
    String.raw`\lim_{x\to 0}\frac{\sin x}{x} = 1`
  ];

  it.each(formulas)('renders %s as a non-empty SVG', (tex) => {
    const result = engine.render(tex, true);
    expect(result.error).toBeUndefined();
    expect(result.svg.startsWith('<svg')).toBe(true);
    expect(result.svg).toContain('<path');
    expect(result.svg).toContain('role="img"');
    expect(result.svg).toContain('aria-label=');
  });

  it('reports LaTeX errors without throwing', () => {
    expect(() => engine.render(String.raw`\frac{1}{`, true)).not.toThrow();
    expect(engine.render(String.raw`\frac{1}{`, true).error).toBeTruthy();
    expect(engine.render(String.raw`\comandoinexistente x`, false).error).toContain('Undefined control sequence');
  });

  it('caches by tex and display mode', () => {
    const before = engine.stats.cached;
    engine.render('x+y', false);
    engine.render('x+y', false);
    expect(engine.stats.cached).toBe(before + 1);
  });

  it('does not leak \\newcommand between formulas', () => {
    engine.render(String.raw`\newcommand{\QQ}{\mathbb{Q}} \QQ`, false);
    expect(engine.render(String.raw`\QQ + 1`, false).error).toBeTruthy();
  });
});

describe('full rendering', () => {
  it('produces blocks with lines, kinds and stable ids', () => {
    const md = '# Título\n\nParágrafo um.\n\nParágrafo dois.\n\n$$ x^2 $$';
    const r = render(md);
    expect(r.blocks.map((b) => b.kind)).toEqual(['title', 'p', 'p', 'math']);
    expect(r.blocks.map((b) => b.line)).toEqual([0, 2, 4, 6]);
    const again = render(md);
    expect(again.blocks.map((b) => b.id)).toEqual(r.blocks.map((b) => b.id));
  });

  it('keeps unchanged block ids when another block changes', () => {
    const a = render('Um.\n\nDois.\n\nTrês.');
    const b = render('Um.\n\nDois alterado.\n\nTrês.');
    expect(b.blocks[0].id).toBe(a.blocks[0].id);
    expect(b.blocks[2].id).toBe(a.blocks[2].id);
    expect(b.blocks[1].id).not.toBe(a.blocks[1].id);
  });

  it('embeds SVG for inline and display math with data-tex', () => {
    const out = html('Seja $x^2$.\n\n$$\\frac{a}{b}$$');
    expect(out).toContain('class="math-inline"');
    expect(out).toContain('class="math-display"');
    expect(out).toContain('data-tex="x^2"');
    expect((out.match(/<svg/g) ?? []).length).toBe(2);
  });

  it('shows LaTeX errors in red with the message on hover', () => {
    const out = html('$$\\frac{1}{$$');
    expect(out).toMatch(/class="math-display math-error"/);
    expect(out).toContain('$$\\frac{1}{$$');
    expect(out).toContain('title="Missing close brace"');
  });

  it('removes dangerous raw HTML', () => {
    const out = html('<script>alert(1)</script>\n\n<img src="x.png" onerror="alert(1)">\n\n<a href="javascript:alert(1)">x</a> <b onclick="x()">negrito</b>');
    expect(out).not.toContain('<script');
    expect(out).not.toContain('onerror');
    expect(out).not.toContain('javascript:');
    expect(out).not.toContain('onclick');
    expect(out.replace(/­/g, '')).toContain('<b>negrito</b>');
  });

  it('keeps harmless raw HTML', () => {
    const out = html('H<sub>2</sub>O e <span style="color:red">vermelho</span>');
    expect(out).toContain('<sub>2</sub>');
    expect(out).toContain('style="color:red"');
  });

  it('renders theorems in amsthm style with a QED box on proofs', () => {
    const out = html('> [!teorema] Pitágoras\n> Em um triângulo.\n\n> [!demonstração]\n> Óbvio.');
    expect(out).toContain('<strong class="thm-name">Teorema 1</strong>');
    expect(out).toContain('<span class="thm-note">Pitágoras</span>');
    expect(out).toContain('<em class="thm-name">Demonstração.</em>');
    expect(out).toContain('class="qed"');
  });

  it('renders callouts, foldable as details', () => {
    const out = html('> [!tip]- Dica escondida\n> texto');
    expect(out).toContain('<details class="callout" data-callout="tip"');
    expect(out).toContain('<summary class="callout-title">');
    const plain = html('> [!note]\n> corpo');
    expect(plain).toContain('<span class="callout-title-inner">Nota</span>');
  });

  it('renders tasks, highlight, tags and hidden comments', () => {
    const out = html('- [ ] fazer\n- [x] feito\n\n==marca== #tag %%segredo%%');
    expect(out).toContain('class="task-box"');
    expect(out).toContain('task-box is-checked');
    expect(out).toContain('<mark>marca</mark>');
    expect(out).toContain('class="tag"');
    expect(out).not.toContain('segredo');
  });

  it('wraps tables and keeps column alignment', () => {
    const out = html('| a | b |\n|:-:|--:|\n| $x$ | 2 |');
    expect(out).toContain('class="table-wrap"');
    expect(out).toContain('align="center"');
    expect(out).toContain('<svg');
  });

  it('places footnotes at the end of the section where they are cited', () => {
    const md = '# T\n\n## A\n\nTexto[^1].\n\n## B\n\nOutro[^2].\n\n[^1]: Nota um.\n[^2]: Nota dois.';
    const r = render(md);
    const kinds = r.blocks.map((b) => b.kind);
    expect(kinds).toEqual(['title', 'heading', 'p', 'footnotes', 'heading', 'p', 'footnotes']);
    const second = r.blocks[6].html;
    expect(second).toContain('start="2"');
    // ids and hrefs match after sanitizing
    const ref = /href="#(user-content-fn-1)"/.exec(r.blocks[2].html)?.[1];
    expect(r.blocks[3].html).toContain(`id="${ref}"`);
  });

  it('builds a LaTeX-like title block from the frontmatter', () => {
    const r = render('---\ntitle: Cálculo I\nautor: Gustavo\ndata: 2026-12-09\ntags: [aula]\n---\n\nTexto.');
    const first = r.blocks[0].html;
    expect(first).toContain('<h1 class="title">Cálculo I</h1>');
    expect(first).toContain('<p class="author">Gustavo</p>');
    expect(first).toContain('9 de dezembro de 2026');
    expect(first).toContain('<details class="properties">');
    expect(r.title).toBe('Cálculo I');
  });

  it('inserts soft hyphens in long Portuguese words but not in code or math', () => {
    const out = html('A demonstração é consequentemente paralelepípedo. `demonstração` $\\text{demonstração}$');
    expect(out).toContain('de­mons­tra­ção');
    expect(out).toContain('<code>demonstração</code>');
  });

  it('numbers sections when enabled', () => {
    const out = html('# Título\n\n## Introdução\n\n### Parte\n\n## Fim', { numberSections: true });
    expect(out).toContain('<span class="secnum">1</span>');
    expect(out).toContain('<span class="secnum">1.1</span>');
    expect(out).toContain('<span class="secnum">2</span>');
  });

  it('adds nested line offsets for scroll sync', () => {
    const r = render('- a\n- b\n- c');
    expect(r.blocks[0].html).toContain('data-l="2"');
  });
});

describe('wikilinks and embeds', () => {
  const index = path.join(vault, 'Índice.md');

  it('resolves links and marks missing notes', () => {
    const r = renderDocument('[[Pitágoras]] [[Aulas/Derivadas|derivadas]] [[Inexistente]]', DEFAULT_OPTIONS, folderHost(vault, index));
    const out = r.blocks[0].html;
    expect(out).toContain('data-target="Pitágoras"');
    expect(out).toContain('>derivadas</a>');
    expect(out).toContain('is-unresolved');
  });

  it('embeds a note section and images', () => {
    const r = renderDocument('![[Pitágoras#Enunciado]]\n\n![[figura.png|200]]', DEFAULT_OPTIONS, folderHost(vault, index));
    const out = r.blocks.map((b) => b.html).join('');
    expect(out).toContain('class="embed-note"');
    expect(out).toContain('Teorema 1');
    expect(out).not.toContain('Um parágrafo com bloco');
    expect(out).toContain('width="200"');
    expect(out).toContain('https://resource.test/Anexos/figura.png');
    expect(r.dependencies.some((d) => d.endsWith('Pitágoras.md'))).toBe(true);
  });

  it('embeds a single block by ^id', () => {
    const r = renderDocument('![[Pitágoras#^bloco-um]]', DEFAULT_OPTIONS, folderHost(vault, index));
    const out = r.blocks.map((b) => b.html).join('').replace(/­/g, '');
    expect(out).toContain('Um parágrafo com bloco.');
    expect(out).not.toContain('Teorema');
  });

  it('stops embed cycles without hanging', () => {
    const r = renderDocument('![[Ciclo A]]', DEFAULT_OPTIONS, folderHost(vault, index));
    const out = r.blocks.map((b) => b.html).join('');
    expect(out).toContain('Incorporação circular');
  });
});
