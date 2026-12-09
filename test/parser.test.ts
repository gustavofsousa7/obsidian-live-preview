import { describe, expect, it } from 'vitest';
import { parseMarkdown, analyzeMarkdown } from '../src/render/pipeline';
import { DEFAULT_OPTIONS } from '../src/render/types';

function nodes(md: string): any[] {
  return parseMarkdown(md, DEFAULT_OPTIONS).children as any[];
}

function inlineTypes(md: string): string[] {
  const para = nodes(md)[0];
  return para.children.map((c: any) => c.type);
}

describe('inline math detection (Obsidian rules)', () => {
  it('parses $x$ as inline math', () => {
    const para = nodes('seja $x^2$ fim')[0];
    expect(para.children[1]).toMatchObject({ type: 'inlineMath', value: 'x^2' });
  });

  it('does not treat currency as math: "custa $5 e $10"', () => {
    expect(inlineTypes('custa $5 e $10 hoje')).toEqual(['text']);
  });

  it('does not open math after letters: R$10,00 and US$20', () => {
    expect(inlineTypes('R$10,00 e US$20 e o valor $x$ aqui')).toEqual(['text', 'inlineMath', 'text']);
  });

  it('requires no space after the opening and before the closing $', () => {
    expect(inlineTypes('a $ x $ b')).toEqual(['text']);
    expect(inlineTypes('a $x $ b')).toEqual(['text']);
  });

  it('treats \\$ as a literal dollar', () => {
    const para = nodes(String.raw`preço \$3 e \$4`)[0];
    expect(para.children.every((c: any) => c.type === 'text')).toBe(true);
  });

  it('keeps \\$ inside math', () => {
    const para = nodes(String.raw`$a \$ b$`)[0];
    expect(para.children[0]).toMatchObject({ type: 'inlineMath', value: String.raw`a \$ b` });
  });

  it('ignores $ inside inline code and code blocks', () => {
    expect(inlineTypes('use `$x$` aqui')).toEqual(['text', 'inlineCode', 'text']);
    expect(nodes('```\n$x$ e $$y$$\n```')[0]).toMatchObject({ type: 'code', value: '$x$ e $$y$$' });
  });

  it('does not let Markdown emphasis break formulas', () => {
    const para = nodes('$a_1 * b_2 * c$ e $\\{x\\}$')[0];
    expect(para.children[0]).toMatchObject({ type: 'inlineMath', value: 'a_1 * b_2 * c' });
    expect(para.children[2]).toMatchObject({ type: 'inlineMath', value: String.raw`\{x\}` });
  });

  it('marks inline $$...$$ as display', () => {
    const para = nodes('texto $$x+1$$ texto')[0];
    expect(para.children[1]).toMatchObject({ type: 'inlineMath', value: 'x+1', data: { double: true } });
  });
});

describe('display math blocks', () => {
  it('parses $$ on its own lines', () => {
    expect(nodes('$$\na = b\n$$')[0]).toMatchObject({ type: 'math', value: 'a = b' });
  });

  it('accepts content on the fence lines (Obsidian)', () => {
    const md = '$$\\begin{aligned}\na &= b\\\\\nc &= d\n\\end{aligned}$$';
    expect(nodes(md)[0]).toMatchObject({ type: 'math', value: '\\begin{aligned}\na &= b\\\\\nc &= d\n\\end{aligned}' });
  });

  it('accepts single-line $$ x $$ blocks', () => {
    expect(nodes('$$ E = mc^2 $$')[0]).toMatchObject({ type: 'math' });
  });

  it('interrupts a paragraph', () => {
    const n = nodes('texto\n$$\nx\n$$\nmais');
    expect(n.map((c) => c.type)).toEqual(['paragraph', 'math', 'paragraph']);
  });

  it('works inside callouts and lists', () => {
    const q = nodes('> [!teorema]\n> $$\n> a^2+b^2=c^2\n> $$')[0];
    expect(q.children[1]).toMatchObject({ type: 'math', value: 'a^2+b^2=c^2' });
    const list = nodes('- item\n  $$\n  x\n  $$')[0];
    expect(list.children[0].children[1]).toMatchObject({ type: 'math', value: 'x' });
  });

  it('leaves an unclosed $$ as text', () => {
    expect(nodes('$$\nnão fechado')[0].type).toBe('paragraph');
  });

  it('does not disturb quotes and lists after an unclosed $$ or %%', () => {
    expect(nodes('%%\n\n> a').map((n) => n.type)).toEqual(['paragraph', 'blockquote']);
    expect(nodes('$$\nx\n\n- a\n- b').map((n) => n.type)).toEqual(['paragraph', 'list']);
    // Without a closing line, `%%` does not interrupt the paragraph either.
    expect(nodes('P\n%%\n\n> a').map((n) => [n.type, n.position.start.line])).toEqual([
      ['paragraph', 1],
      ['blockquote', 4]
    ]);
  });

  it('keeps content lines with $$ pairs inside a block', () => {
    const n = nodes('$$\na $$b$$ c\n$$');
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ type: 'math', value: 'a $$b$$ c' });
  });

  it('ends a block at the end of its quote when the closing line is outside', () => {
    const n = nodes('> $$\n> x\n\n- a\n\n$$');
    expect(n.map((c) => c.type)).toEqual(['blockquote', 'list', 'paragraph']);
    expect(n[0].children[0]).toMatchObject({ type: 'math', value: 'x' });
  });
});

describe('wikilinks, embeds and comments', () => {
  it('parses target, anchor and alias', () => {
    const para = nodes('veja [[Nota#Seção|apelido]] e [[#Local]]')[0];
    expect(para.children[1]).toMatchObject({ type: 'wikiLink', target: 'Nota', anchor: 'Seção', alias: 'apelido', embed: false });
    expect(para.children[3]).toMatchObject({ type: 'wikiLink', target: '', anchor: 'Local' });
  });

  it('parses embeds with size', () => {
    const para = nodes('![[foto.png|300]]')[0];
    expect(para.children[0]).toMatchObject({ type: 'wikiLink', embed: true, target: 'foto.png', alias: '300' });
  });

  it('ignores [[ inside code blocks and inline code', () => {
    expect(nodes('```\n[[não]]\n```')[0].type).toBe('code');
    expect(inlineTypes('a `[[não]]` b')).toEqual(['text', 'inlineCode', 'text']);
  });

  it('keeps underscores in note names out of emphasis', () => {
    const para = nodes('[[nota_um]] e [[nota_dois]]')[0];
    expect(para.children.filter((c: any) => c.type === 'wikiLink')).toHaveLength(2);
  });

  it('hides %%comments%% inline and as blocks', () => {
    const n = nodes('a %%oculto%% b\n\n%%\nbloco\n\noculto\n%%\n\nvisível');
    expect(n[0].children.map((c: any) => c.type)).toEqual(['text', 'obsidianComment', 'text']);
    expect(n[1].type).toBe('obsidianComment');
    expect(n[2].children[0].value).toBe('visível');
  });
});

describe('mdast transforms', () => {
  const tree = (md: string) => analyzeMarkdown(md, DEFAULT_OPTIONS).tree.children as any[];

  it('builds callouts with type, title and fold', () => {
    const [c] = tree('> [!warning]- Cuidado\n> corpo');
    expect(c).toMatchObject({ type: 'callout', calloutType: 'warning', fold: '-' });
    expect(c.title.children[0].value).toBe('Cuidado');
    expect(c.children[0].type).toBe('paragraph');
  });

  it('maps aliases and unknown types', () => {
    expect(tree('> [!faq] x')[0].calloutType).toBe('question');
    expect(tree('> [!qualquer] x')[0].calloutType).toBe('note');
  });

  it('builds theorems from Portuguese and English names, with or without accents', () => {
    expect(tree('> [!definição] x\n> y')[0]).toMatchObject({ type: 'theorem', kind: { key: 'definicao' } });
    expect(tree('> [!definicao] x')[0].kind.key).toBe('definicao');
    expect(tree('> [!proof]\n> y')[0].kind.key).toBe('demonstracao');
  });

  it('finds a callout nested in a list', () => {
    const [list] = tree('- item\n\n  > [!teorema] T\n  > corpo');
    expect(list.children[0].children[1].type).toBe('theorem');
  });

  it('turns ==text== into highlight and #tag into tags', () => {
    const [p] = tree('um ==destaque **forte**== e #tag/sub e C#');
    const types = p.children.map((c: any) => c.type);
    expect(types).toContain('highlight');
    expect(types).toContain('obsidianTag');
    expect(p.children.filter((c: any) => c.type === 'obsidianTag')).toHaveLength(1);
  });

  it('does not tag numbers or headings', () => {
    const [p] = tree('item #1 e #2024');
    expect(p.children.some((c: any) => c.type === 'obsidianTag')).toBe(false);
  });

  it('converts single line breaks unless strict', () => {
    const [p] = tree('linha um\nlinha dois');
    expect(p.children.map((c: any) => c.type)).toEqual(['text', 'break', 'text']);
    const strict = analyzeMarkdown('linha um\nlinha dois', { ...DEFAULT_OPTIONS, strictLineBreaks: true }).tree.children as any[];
    expect(strict[0].children.map((c: any) => c.type)).toEqual(['text']);
  });

  it('records block ids', () => {
    const [p] = tree('Parágrafo marcado. ^meu-bloco');
    expect(p.data.blockId).toBe('meu-bloco');
    expect(p.children[0].value).toBe('Parágrafo marcado.');
  });
});
