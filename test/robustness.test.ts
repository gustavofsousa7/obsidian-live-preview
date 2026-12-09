import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderDocument, renderDocumentSafe, splitSourceChunks } from '../src/render/pipeline';
import { normalizeMacroMap } from '../src/render/math';
import { DEFAULT_OPTIONS } from '../src/render/types';
import { folderHost } from './helpers/host';

const vault = path.join(__dirname, 'fixtures', 'vault');
const docPath = path.join(vault, 'Teste.md');

describe('error isolation', () => {
  it('splits the source at blank lines outside code, math and comments', () => {
    const text = ['Um.', '', '```', 'a', '', 'b', '```', '', '$$', 'x', '', 'y', '$$', '', '%%', 'c', '', '%%', '', 'Fim.'].join('\n');
    expect(splitSourceChunks(text).map((c) => c.start)).toEqual([0, 2, 8, 14, 19]);
  });

  it('keeps the rest of the document when one part fails', () => {
    const host = folderHost(vault, docPath);
    const exploding = {
      ...host,
      resolveLink: (target: string, from?: string) => {
        if (target === 'Explode') throw new Error('falha simulada');
        return host.resolveLink(target, from);
      }
    };
    const text = 'Primeiro parágrafo.\n\nLink para [[Explode]].\n\nÚltimo parágrafo com $x^2$.';
    expect(() => renderDocumentSafe(text, DEFAULT_OPTIONS, exploding)).not.toThrow();
    const r = renderDocumentSafe(text, DEFAULT_OPTIONS, exploding);
    const html = r.blocks.map((b) => b.html).join('\n').replace(/­/g, '');
    expect(html).toContain('Primeiro parágrafo.');
    expect(html).toContain('Último parágrafo');
    expect(html).toContain('class="block-error"');
    expect(html).toContain('falha simulada');
    expect(r.errors.length).toBeGreaterThan(0);
    expect(r.blocks.find((b) => b.kind === 'error')?.line).toBe(2);
  });

  it('isolates a failing embed in its own block', () => {
    const host = folderHost(vault, docPath);
    const failing = {
      ...host,
      readNote: () => {
        throw new Error('disco indisponível');
      }
    };
    const r = renderDocumentSafe('Antes.\n\n![[Pitágoras]]\n\nDepois.', DEFAULT_OPTIONS, failing);
    const html = r.blocks.map((b) => b.html).join('\n').replace(/­/g, '');
    expect(html).toContain('Antes.');
    expect(html).toContain('Depois.');
    expect(html).toContain('disco indisponível');
  });

  it('renders every block as a single root element', () => {
    const r = renderDocument(
      '---\ntitle: Nota\nauthor: Autor\n---\n\nTexto.\n\n![[Pitágoras#Enunciado]]\n\n> [!note]\n> a',
      DEFAULT_OPTIONS,
      folderHost(vault, docPath)
    );
    for (const b of r.blocks) {
      const tpl = b.html.trim();
      expect(tpl.startsWith('<')).toBe(true);
      // Exactly one top-level element: its closing tag ends the string.
      const tag = /^<([a-z0-9-]+)/i.exec(tpl)![1];
      expect(tpl.endsWith(`</${tag}>`)).toBe(true);
    }
  });

  it('validates macros from the settings', () => {
    expect(
      normalizeMacroMap({
        '\\R': '\\mathbb{R}',
        norm: ['\\lVert #1 \\rVert', 1],
        opt: ['#1^{#2}', 2, 'x'],
        'bad name': 'x',
        badArgs: ['#1', 12],
        num: 3
      })
    ).toEqual({ R: '\\mathbb{R}', norm: ['\\lVert #1 \\rVert', 1], opt: ['#1^{#2}', 2, 'x'] });
    expect(normalizeMacroMap(null)).toEqual({});
    expect(normalizeMacroMap(['x'])).toEqual({});
  });

  it('removes a \\label written alone on a line of a theorem without leaving a break', () => {
    const r = renderDocument('> [!teorema] Valor médio\n> \\label{thm:vm}\n> Se $f$ é contínua.', DEFAULT_OPTIONS, folderHost(vault, docPath));
    const html = r.blocks.map((b) => b.html).join('');
    expect(html).not.toContain('\\label');
    expect(html).not.toMatch(/<p>\s*<br>/);
    expect(html).toContain('Se ');
    expect(r.labels.map((l) => l.label)).toContain('thm:vm');
  });
});

describe('block lines', () => {
  const host = folderHost(path.join(__dirname, 'fixtures', 'vault'), path.join(__dirname, 'fixtures', 'vault', 'Nota.md'));

  it('keeps the source lines of every block when the note has raw HTML', () => {
    const text = ['# Título', '', 'Tecla <kbd>Ctrl</kbd>.', '', '- a', '- b', '', 'Fim.'].join('\n');
    const r = renderDocument(text, DEFAULT_OPTIONS, host);
    expect(r.blocks.map((b) => [b.line, b.endLine])).toEqual([
      [0, 0],
      [2, 2],
      [4, 5],
      [7, 7]
    ]);
    // Nested blocks carry their lines, relative to the block, for scroll sync.
    expect(r.blocks[2].html).toContain('data-l="1"');
  });

  it('numbers the blocks of the showcase note in source order', () => {
    const file = path.join(__dirname, 'fixtures', 'showcase.md');
    const r = renderDocument(fs.readFileSync(file, 'utf8'), DEFAULT_OPTIONS, folderHost(path.dirname(file), file));
    const lines = r.blocks.map((b) => b.line);
    expect(new Set(lines).size).toBeGreaterThan(lines.length - 5);
    // Generated blocks (footnotes at the end of a section) take the line of the block before.
    for (let i = 1; i < lines.length; i++) expect(lines[i]).toBeGreaterThanOrEqual(lines[i - 1]);
  });
});
