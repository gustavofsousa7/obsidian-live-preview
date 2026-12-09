import { describe, expect, it } from 'vitest';
import { extractHeadings, findAnchorLine, joinPath, resolveWikiTarget } from '../src/links/resolve';
import { completionContext, fencedLines, findBlockIds, findLabelCommands, findWikiLinks, maskInlineCode } from '../src/links/scan';

const FILES = [
  'Índice.md',
  'Notas/Pitágoras.md',
  'Notas/Aulas/Derivadas.md',
  'Outra/Antigas/Aulas/Derivadas.md',
  'Anexos/figura.png',
  'Anexos/exemplo.pdf',
  'Aula 1.2.md',
  'Resumo.markdown'
];

describe('wikilink resolution', () => {
  it('matches by file name, ignoring case and extension', () => {
    expect(resolveWikiTarget('pitágoras', FILES)).toBe('Notas/Pitágoras.md');
    expect(resolveWikiTarget('Pitágoras.md', FILES)).toBe('Notas/Pitágoras.md');
    expect(resolveWikiTarget('Resumo', FILES)).toBe('Resumo.markdown');
  });

  it('breaks ties by the shortest path and honors path suffixes', () => {
    expect(resolveWikiTarget('Derivadas', FILES)).toBe('Notas/Aulas/Derivadas.md');
    expect(resolveWikiTarget('Antigas/Aulas/Derivadas', FILES)).toBe('Outra/Antigas/Aulas/Derivadas.md');
  });

  it('resolves relative paths from the current note', () => {
    expect(resolveWikiTarget('../Pitágoras', FILES, 'Notas/Aulas/Derivadas.md')).toBe('Notas/Pitágoras.md');
    expect(joinPath('a/b', '../c/./d')).toBe('a/c/d');
  });

  it('resolves attachments and note names that contain dots', () => {
    expect(resolveWikiTarget('figura.png', FILES)).toBe('Anexos/figura.png');
    expect(resolveWikiTarget('exemplo.pdf', FILES)).toBe('Anexos/exemplo.pdf');
    expect(resolveWikiTarget('Aula 1.2', FILES)).toBe('Aula 1.2.md');
  });

  it('returns null for missing notes and the current note for empty targets', () => {
    expect(resolveWikiTarget('Nota a criar', FILES)).toBeNull();
    expect(resolveWikiTarget('', FILES, 'Índice.md')).toBe('Índice.md');
  });
});

describe('anchors', () => {
  const text = ['# Título', '', '```', '# não é título', '```', '## Seção Dois', 'Um parágrafo. ^bloco-um', '', 'Outro ^x2'].join('\n');

  it('lists headings outside code', () => {
    expect(extractHeadings(text).map((h) => h.text)).toEqual(['Título', 'Seção Dois']);
  });

  it('finds headings (case and spaces ignored) and block ids', () => {
    expect(findAnchorLine(text, 'seção  dois')).toBe(5);
    expect(findAnchorLine(text, 'Título#Seção Dois')).toBe(5);
    expect(findAnchorLine(text, '^bloco-um')).toBe(6);
    expect(findAnchorLine(text, '^x2')).toBe(8);
    expect(findAnchorLine(text, 'Inexistente')).toBe(-1);
  });

  it('never throws on block ids with special characters', () => {
    expect(findAnchorLine(text, '^a(b')).toBe(-1);
    expect(findAnchorLine(text, '^[x]+')).toBe(-1);
  });
});

describe('editor scanners', () => {
  const doc = [
    'Veja [[Pitágoras#Enunciado|o teorema]] e ![[figura.png|160]].',
    '`[[em código]]` não conta, mas [[#Seção]] sim.',
    '```',
    '[[dentro do bloco]]',
    '```',
    'Pela \\eqref{eq:a} e \\ref{thm:b}; \\label{eq:c}.'
  ].join('\n');

  it('finds wikilinks with columns, skipping code', () => {
    const links = findWikiLinks(doc);
    expect(links.map((l) => [l.target, l.anchor, l.alias, l.embed])).toEqual([
      ['Pitágoras', 'Enunciado', 'o teorema', false],
      ['figura.png', '', '160', true],
      ['', 'Seção', '', false]
    ]);
    const first = links[0];
    expect(doc.split('\n')[0].slice(first.start, first.end)).toBe('[[Pitágoras#Enunciado|o teorema]]');
    expect(doc.split('\n')[0].slice(first.targetStart, first.targetEnd)).toBe('Pitágoras');
    expect(links[1].start).toBe(doc.split('\n')[0].indexOf('![['));
  });

  it('finds label commands and block ids', () => {
    expect(findLabelCommands(doc).map((r) => `${r.command}:${r.label}`)).toEqual(['eqref:eq:a', 'ref:thm:b', 'label:eq:c']);
    expect(findBlockIds('Texto ^abc\n```\nx ^no\n```\n^solo').map((b) => b.id)).toEqual(['abc', 'solo']);
  });

  it('masks inline code and tracks fences', () => {
    expect(maskInlineCode('a `b` c')).toBe('a     c');
    expect([...fencedLines(['x', '~~~', 'y', '~~~', 'z'])]).toEqual([1, 2, 3]);
  });

  it('detects the completion context at the cursor', () => {
    expect(completionContext('Veja [[Pit')).toEqual({ kind: 'note', typed: 'Pit', start: 7, embed: false });
    expect(completionContext('![[fig')).toMatchObject({ kind: 'note', embed: true });
    expect(completionContext('[[Pitágoras#Enu')).toMatchObject({ kind: 'heading', target: 'Pitágoras', typed: 'Enu' });
    expect(completionContext('[[Pitágoras#^blo')).toMatchObject({ kind: 'block', target: 'Pitágoras', typed: 'blo' });
    expect(completionContext('[[#Se')).toMatchObject({ kind: 'heading', target: '' });
    expect(completionContext('por \\eqref{eq:')).toMatchObject({ kind: 'label', command: 'eqref', typed: 'eq:' });
    expect(completionContext('[[nota]] depois')).toBeNull();
    expect(completionContext('[[nota|apelido')).toBeNull();
  });
});
