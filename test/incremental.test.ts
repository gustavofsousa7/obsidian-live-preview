import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { clearParseCache, lastParseStats, splitForParsing } from '../src/render/incremental';
import { parseMarkdown, parseMarkdownWhole } from '../src/render/pipeline';
import { DEFAULT_FEATURES, DEFAULT_OPTIONS } from '../src/render/types';
import { bigNote } from './dev/bigNote';

const fixtures = path.join(__dirname, 'fixtures');

function markdownFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...markdownFiles(full));
    else if (/\.(md|markdown)$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** Documents whose blank lines must NOT become cuts (or must be cut correctly). */
const TRICKY: Record<string, string> = {
  looseList: '- um\n\n- dois\n\n  continuação\n\nDepois.',
  orderedList: '1. a\n\n2. b\n\n10. c\n\nFim.',
  nestedList: '- a\n  - b\n\n    parágrafo de b\n\n- c\n\nTexto.',
  indentedCode: 'Texto.\n\n    código\n\n    mais código\n\nFim.',
  fence: '```js\nconst a = 1;\n\n\nconst b = 2;\n```\n\nDepois.',
  tildeFence: '~~~~\n```\n\nnão fecha\n~~~~\n\nFim.',
  inlineBackticks: '```não é cerca``` texto\n\nOutro.',
  mathBlock: '$$\n\\begin{aligned}\na &= b\n\n\\\\ c &= d\n\\end{aligned}\n$$\n\nFim.',
  mathOneLine: '$$ x^2 $$\n\nTexto $$a$$ meio.\n\n$$a$$ texto\n\nFim.',
  mathContentOnOpening: '$$\\begin{cases} a \\\\\n\nb \\end{cases}$$\n\nFim.',
  comment: '%%\ncomentário\n\nainda comentário\n%%\n\nVisível.',
  htmlComment: '<!--\nnota\n\nainda\n-->\n\nTexto.',
  htmlPre: '<pre>\nlinha\n\nlinha\n</pre>\n\nTexto.',
  setext: 'Título\n======\n\nTexto\n\n---\n\nmais\n---\n\nfim',
  frontmatter: '---\ntitle: X\n\nauthor: Y\n---\n\n# Corpo\n\nTexto.',
  noFrontmatterRule: 'Texto.\n\n---\ntitle: não é frontmatter\n---\n\nFim.',
  blockquote: '> a\n\n> b\n>\n> c\n\nFim.',
  callout: '> [!note] Título\n> texto\n>\n> mais\n\n> [!teorema]\n> enunciado\n\nFim.',
  table: '| a | b |\n|---|---|\n| 1 | 2 |\n\nDepois.',
  lazy: '> citação\ncontinuação preguiçosa\n\nNovo.',
  crlf: '# Título\r\n\r\nParágrafo um.\r\n\r\n$$\r\nx\r\n\r\ny\r\n$$\r\n\r\n- a\r\n\r\n- b\r\n\r\nFim.\r\n',
  trailingBlanks: 'Um.\n\n\n\nDois.\n\n\n',
  tabs: 'Texto.\n\n\tcódigo com tab\n\nFim.',
  footnotes: 'Texto[^1].\n\nMais.\n\n[^1]: Nota.',
  references: 'Veja [link][r].\n\nMais.\n\n[r]: https://example.com',
  embedsAndLinks: '![[Pitágoras#Enunciado]]\n\n[[Nota]] e ==marca== #tag\n\n^bloco',
  html: '<div>\n\n**dentro**\n\n</div>\n\nFim.'
};

function expectSameTree(text: string): void {
  clearParseCache();
  const whole = parseMarkdownWhole(text, DEFAULT_OPTIONS);
  const chunked = parseMarkdown(text, DEFAULT_OPTIONS);
  expect(chunked.children).toEqual(whole.children);
  // Twice: the second run comes from the cache and must be identical too.
  expect(parseMarkdown(text, DEFAULT_OPTIONS).children).toEqual(whole.children);
}

describe('incremental parsing', () => {
  it('parses the fixtures exactly as a whole-document parse', () => {
    for (const file of markdownFiles(fixtures)) expectSameTree(fs.readFileSync(file, 'utf8'));
  });

  it('parses the big note exactly as a whole-document parse', () => {
    expectSameTree(bigNote());
  });

  for (const [name, text] of Object.entries(TRICKY)) {
    it(`handles ${name}`, () => expectSameTree(text));
  }

  it('keeps the trees equal after edits anywhere in the document', () => {
    const showcase = fs.readFileSync(path.join(fixtures, 'showcase.md'), 'utf8');
    const lines = showcase.split('\n');
    for (let at = 0; at < lines.length; at += 7) {
      const edited = [...lines.slice(0, at), lines[at] + ' editado', ...lines.slice(at + 1)].join('\n');
      const inserted = [...lines.slice(0, at), '', ...lines.slice(at)].join('\n');
      for (const text of [edited, inserted]) {
        expect(parseMarkdown(text, DEFAULT_OPTIONS).children).toEqual(parseMarkdownWhole(text, DEFAULT_OPTIONS).children);
      }
    }
  });

  it('matches a whole parse on random mixes of tricky fragments', () => {
    const pieces = [
      ...Object.values(TRICKY).filter((t) => !t.startsWith('---')),
      '- item',
      '  recuado',
      '    muito recuado',
      '$$',
      '%%',
      '```',
      '<!--',
      '-->',
      '> citação',
      '---',
      'Texto simples com $x$ e **negrito**.',
      '1) item',
      '<div>',
      '</div>',
      '\t'
    ];
    let seed = Number(process.env.FUZZ_SEED ?? 12345);
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const runs = Number(process.env.FUZZ_RUNS ?? 300);
    for (let n = 0; n < runs; n++) {
      const parts: string[] = [];
      const count = 3 + Math.floor(random() * 10);
      for (let k = 0; k < count; k++) {
        parts.push(pieces[Math.floor(random() * pieces.length)]);
        parts.push(random() < 0.7 ? '\n\n' : '\n');
      }
      const text = parts.join('');
      expect(parseMarkdown(text, DEFAULT_OPTIONS).children, JSON.stringify(text)).toEqual(parseMarkdownWhole(text, DEFAULT_OPTIONS).children);
    }
  });

  it('reparses only the pieces that changed', () => {
    clearParseCache();
    const text = bigNote();
    parseMarkdown(text, DEFAULT_OPTIONS);
    expect(lastParseStats.chunks).toBeGreaterThan(100);
    parseMarkdown(text.replace('Este é um parágrafo comum', 'Este é um parágrafo ALTERADO'), DEFAULT_OPTIONS);
    expect(lastParseStats.parsed).toBe(1);
  });

  it('never mixes pieces parsed with other options', () => {
    clearParseCache();
    const text = 'Um %%oculto%% texto.\n\nDois [[nota]].';
    const withAll = parseMarkdown(text, DEFAULT_OPTIONS);
    const plain = { ...DEFAULT_OPTIONS, features: { ...DEFAULT_FEATURES, comments: false, wikilinks: false } };
    expect(parseMarkdown(text, plain).children).toEqual(parseMarkdownWhole(text, plain).children);
    expect(parseMarkdown(text, plain).children).not.toEqual(withAll.children);
  });

  it('falls back to a whole parse when the document has definitions', () => {
    expect(splitForParsing('a\n\n[x]: https://e.com')).toBeNull();
    expect(splitForParsing('a\n\n> - [^n]: nota')).toBeNull();
    expect(splitForParsing('a\n\nb')?.map((c) => c.line)).toEqual([0, 2]);
  });
});
