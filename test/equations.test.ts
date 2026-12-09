import { describe, expect, it } from 'vitest';
import { analyzeDisplay, extractDefinitions, parseMacrosFile, splitRows, substituteRefs } from '../src/render/equations';
import { analyzeMarkdown } from '../src/render/pipeline';
import { DEFAULT_OPTIONS, type PipelineOptions } from '../src/render/types';

function numbering(md: string, patch: Partial<PipelineOptions> = {}) {
  const analysis = analyzeMarkdown(md, { ...DEFAULT_OPTIONS, ...patch });
  const maths: any[] = [];
  const walk = (n: any) => {
    if (n.type === 'math' || (n.type === 'inlineMath' && n.data?.double)) maths.push(n);
    (n.children ?? []).forEach(walk);
  };
  walk(analysis.tree);
  return { analysis, maths, tex: maths.map((m) => m.data.tex as string), labels: analysis.numbering.labels };
}

describe('row splitting', () => {
  it('splits only at the outermost \\\\', () => {
    const body = String.raw` f(x) &= \begin{cases} 1 & x>0 \\ 0 & x\le 0 \end{cases} \\ g &= {a \\ b} \\[2pt] h &= 1`;
    const { rows, separators } = splitRows(body);
    expect(rows).toHaveLength(3);
    expect(separators[1]).toBe(String.raw`\\[2pt]`);
  });

  it('ignores \\\\ inside matrix and aligned', () => {
    const { rows } = splitRows(String.raw`A &= \begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix} \\ B &= \begin{aligned} x \\ y \end{aligned}`);
    expect(rows).toHaveLength(2);
  });
});

describe('display analysis', () => {
  it('detects align rows with labels, notag and user tags', () => {
    const a = analyzeDisplay(String.raw`\begin{align} a &= b \label{eq:a} \\ c &= d \notag \\ e &= f \tag{*} \end{align}`);
    expect(a.multiRow).toBe(true);
    expect(a.rows.map((r) => r.labels)).toEqual([['eq:a'], [], []]);
    expect(a.rows[1].notag).toBe(true);
    expect(a.rows[2].userTag).toBe('*');
  });

  it('treats multline and equation as single-numbered', () => {
    expect(analyzeDisplay(String.raw`\begin{multline} a \\ b \label{x} \end{multline}`).rows).toHaveLength(1);
    expect(analyzeDisplay(String.raw`\begin{equation} a \end{equation}`).rows).toHaveLength(1);
  });
});

describe('equation numbering', () => {
  const doc = [
    '$$ a = 1 \\label{eq:um} $$',
    '',
    '$$ b = 2 $$',
    '',
    '$$\\begin{align}',
    'x &= 1 \\label{eq:x} \\\\',
    'y &= 2 \\notag \\\\',
    'z &= 3 \\label{eq:z}',
    '\\end{align}$$',
    '',
    'Veja \\eqref{eq:um} e \\ref{eq:z} e \\eqref{eq:nada}.'
  ].join('\n');

  it('numbers only labeled equations by default', () => {
    const { tex, labels } = numbering(doc);
    expect(tex[0]).toContain('\\tag{1}');
    expect(tex[1]).not.toContain('\\tag');
    expect(tex[2]).toMatch(/x &= 1\s*\\tag\{2\}/);
    expect(tex[2]).not.toMatch(/y &= 2\s*\\tag/);
    expect(tex[2]).toContain('\\tag{3}');
    expect(labels.get('eq:z')?.number).toBe('3');
    expect(tex.join('')).not.toContain('\\label');
  });

  it('numbers every unstarred equation in "all" mode', () => {
    const { tex } = numbering(doc, { numbering: 'all' });
    expect(tex[0]).toContain('\\tag{1}');
    expect(tex[1]).toContain('\\tag{2}');
    expect(tex[2]).toContain('\\tag{3}');
    expect(tex[2]).toContain('\\tag{4}');
    expect((tex[2].match(/\\tag/g) ?? []).length).toBe(2);
  });

  it('does not number starred environments in "all" mode unless labeled', () => {
    const { tex } = numbering('$$\\begin{align*} a \\\\ b \\label{eq:b} \\end{align*}$$', { numbering: 'all' });
    expect((tex[0].match(/\\tag/g) ?? []).length).toBe(1);
  });

  it('numbers nothing in "off" mode', () => {
    const { tex } = numbering(doc, { numbering: 'off' });
    expect(tex.join('')).not.toContain('\\tag');
  });

  it('renumbers when an equation is inserted in the middle', () => {
    const inserted = doc.replace('$$ b = 2 $$', () => '$$ b = 2 \\label{eq:novo} $$');
    const { labels } = numbering(inserted);
    expect(labels.get('eq:um')?.number).toBe('1');
    expect(labels.get('eq:novo')?.number).toBe('2');
    expect(labels.get('eq:x')?.number).toBe('3');
    expect(labels.get('eq:z')?.number).toBe('4');
  });

  it('respects a manual \\tag without consuming a number', () => {
    const { tex, labels } = numbering('$$ a \\tag{A} \\label{eq:a} $$\n\n$$ b \\label{eq:b} $$');
    expect(labels.get('eq:a')?.number).toBe('A');
    expect(labels.get('eq:b')?.number).toBe('1');
    expect(tex[0]).toContain('\\tag{A}');
  });

  it('does not count \\\\ inside nested cases', () => {
    const md = '$$\\begin{align} f(x) &= \\begin{cases} 1 & x > 0 \\\\ 0 & x \\le 0 \\end{cases} \\label{eq:f} \\end{align}$$';
    const { tex } = numbering(md);
    expect((tex[0].match(/\\tag/g) ?? []).length).toBe(1);
  });

  it('turns text references into links and reports missing labels', () => {
    const { analysis } = numbering(doc);
    const para = (analysis.tree.children as any[]).find((c) => c.type === 'paragraph');
    const refs = para.children.filter((c: any) => c.type === 'ref');
    expect(refs.map((r: any) => r.text)).toEqual(['(1)', '3', '(?)']);
    const d = analysis.numbering.diagnostics.find((x) => x.message.includes('eq:nada'));
    expect(d?.line).toBe(10);
  });

  it('reports duplicated labels on the second occurrence', () => {
    const { analysis } = numbering('$$ a \\label{eq:d} $$\n\n$$ b \\label{eq:d} $$');
    const d = analysis.numbering.diagnostics.find((x) => x.message.includes('duplicado'));
    expect(d?.line).toBe(2);
  });

  it('substitutes references inside formulas', () => {
    const { tex } = numbering('$$ a \\label{eq:a} $$\n\n$$ \\text{por } \\eqref{eq:a} $$');
    expect(tex[1]).toContain('\\text{(1)}');
  });

  it('numbers by section with (s.n)', () => {
    const md = '# Título\n\n## Um\n\n$$ a \\label{eq:a} $$\n\n## Dois\n\n$$ b \\label{eq:b} $$\n\n$$ c \\label{eq:c} $$';
    const { labels } = numbering(md, { numberBySection: true });
    expect(labels.get('eq:a')?.number).toBe('1.1');
    expect(labels.get('eq:b')?.number).toBe('2.1');
    expect(labels.get('eq:c')?.number).toBe('2.2');
  });
});

describe('theorem numbering', () => {
  const md = [
    '## Seção A',
    '> [!teorema] Pitágoras',
    '> Corpo \\label{thm:pit}',
    '',
    '> [!lema]',
    '> L',
    '',
    '> [!definição]',
    '> D',
    '',
    '## Seção B',
    '> [!corolario]',
    '> C',
    '',
    '> [!demonstracao]',
    '> P',
    '',
    'Pelo Teorema \\ref{thm:pit}.'
  ].join('\n');

  const numbers = (patch: Partial<PipelineOptions>) => {
    const tree = analyzeMarkdown(md, { ...DEFAULT_OPTIONS, ...patch }).tree.children as any[];
    return tree.filter((c) => c.type === 'theorem').map((t) => t.data.number ?? null);
  };

  it('shares a counter between theorem, lemma and corollary', () => {
    expect(numbers({ theoremNumbering: 'shared' })).toEqual(['1', '2', '1', '3', null]);
  });

  it('uses separate counters', () => {
    expect(numbers({ theoremNumbering: 'separate' })).toEqual(['1', '1', '1', '1', null]);
  });

  it('numbers by section', () => {
    expect(numbers({ theoremNumbering: 'bySection' })).toEqual(['1.1', '1.2', '1.1', '2.1', null]);
  });

  it('resolves \\ref to a theorem', () => {
    const analysis = analyzeMarkdown(md, DEFAULT_OPTIONS);
    expect(analysis.numbering.labels.get('thm:pit')?.number).toBe('1');
    const last = (analysis.tree.children as any[]).at(-1);
    expect(last.children.find((c: any) => c.type === 'ref')?.text).toBe('1');
  });
});

describe('macros', () => {
  it('extracts document definitions and keeps the rest', () => {
    const r = extractDefinitions(String.raw`\newcommand{\R}{\mathbb{R}} \DeclareMathOperator{\sen}{sen} x \in \R`);
    expect(r.definitions).toHaveLength(2);
    expect(r.definitions[1]).toBe(String.raw`\newcommand{\sen}{\operatorname{sen}}`);
    expect(r.rest.trim()).toBe(String.raw`x \in \R`);
  });

  it('parses macros.tex', () => {
    const parsed = parseMacrosFile(String.raw`
% comentário
\newcommand{\R}{\mathbb{R}}
\newcommand{\norm}[1]{\left\lVert #1 \right\rVert}
\newcommand\abs[2][x]{|#2|_{#1}}
\DeclareMathOperator*{\argmax}{arg\,max}
\def\eps{\varepsilon}`);
    expect(parsed.macros.R).toBe(String.raw`\mathbb{R}`);
    expect(parsed.macros.norm).toEqual([String.raw`\left\lVert #1 \right\rVert`, 1]);
    expect(parsed.macros.abs).toEqual(['|#2|_{#1}', 2, 'x']);
    expect(parsed.macros.argmax).toBe(String.raw`\operatorname*{arg\,max}`);
    expect(parsed.macros.eps).toBe(String.raw`\varepsilon`);
  });

  it('substituteRefs marks missing labels in red', () => {
    const r = substituteRefs(String.raw`\eqref{a} \ref{b}`, (l) => (l === 'a' ? { number: '4' } : undefined));
    expect(r.tex).toContain('\\text{(4)}');
    expect(r.missing).toEqual(['b']);
  });
});
