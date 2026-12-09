import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { blockElementHtml, buildExportHtml, buildShellHtml, fileDataUri, inlineCssAssets, mimeType } from '../src/view/document';
import { bodyClasses, bodyStyle, clampFontSize, cssColor, DEFAULT_VIEW } from '../src/view/viewSettings';
import type { InitData } from '../src/view/protocol';

const block = { id: 'abc-0', line: 3, endLine: 5, html: '<p class="x">Olá</p>', kind: 'paragraph', hash: 'abc' };

const init: InitData = {
  uri: 'file:///nota.md',
  title: 'Nota',
  mode: 'replace',
  view: DEFAULT_VIEW,
  toc: [],
  canGoBack: false,
  canGoForward: false
};

describe('view settings', () => {
  it('clamps the font size', () => {
    expect(clampFontSize(5)).toBe(11);
    expect(clampFontSize(99)).toBe(32);
    expect(clampFontSize(17.4)).toBe(17);
    expect(clampFontSize(Number.NaN)).toBe(17);
  });

  it('accepts safe colors only', () => {
    expect(cssColor('68, 138, 255')).toBe('rgb(68, 138, 255)');
    expect(cssColor('#e0a000')).toBe('#e0a000');
    expect(cssColor('hsl(10, 50%, 40%)')).toBe('hsl(10, 50%, 40%)');
    expect(cssColor('red')).toBe('red');
    expect(cssColor('red; background: url(x)')).toBeNull();
    expect(cssColor('url(javascript:x)')).toBeNull();
    expect(cssColor(42)).toBeNull();
  });

  it('builds body classes and style', () => {
    expect(bodyClasses({ ...DEFAULT_VIEW, interactiveTasks: true })).toEqual([
      'theme-paper',
      'width-wide',
      'para-indent',
      'thmstyle-rule',
      'interactive-tasks'
    ]);
    expect(bodyClasses({ ...DEFAULT_VIEW, hostHyphenation: false })).toContain('hyph-auto');
    expect(bodyClasses({ ...DEFAULT_VIEW, pageWidth: 'full' })).toContain('width-full');
    const style = bodyStyle({ ...DEFAULT_VIEW, fontSize: 20, calloutColors: { Note: '1, 2, 3', 'bad}': 'red', tip: 'x;y' } });
    expect(style).toBe('--base-size: 20px; --callout-note: rgb(1, 2, 3); --callout-bad: red');
  });
});

describe('page builders', () => {
  it('marks blocks with their id and source lines', () => {
    expect(blockElementHtml(block)).toBe('<p data-block="abc-0" data-line="3" data-end="5" class="x">Olá</p>');
    expect(blockElementHtml({ ...block, html: 'texto' })).toBe('<div data-block="abc-0" data-line="3" data-end="5">texto</div>');
  });

  it('builds the webview shell with a strict CSP and nonce-only scripts', () => {
    const html = buildShellHtml({
      cspSource: 'vscode-resource:',
      nonce: 'N0nce',
      cssUri: 'vscode-resource:/media/view.css',
      scriptUri: 'vscode-resource:/dist/webview.js',
      title: '<Título & "aspas">',
      view: DEFAULT_VIEW,
      blocks: [block],
      init: { ...init, title: '<Título>' }
    });
    expect(html).toMatch(/http-equiv="Content-Security-Policy"/);
    expect(html).toMatch(/default-src 'none'/);
    expect(html).toMatch(/script-src 'nonce-N0nce'/);
    const scripts = html.match(/<script\b[^>]*>/g) ?? [];
    expect(scripts.length).toBeGreaterThan(0);
    for (const s of scripts) expect(s).toContain('nonce="N0nce"');
    expect(html).not.toContain('<Título');
    expect(html).toContain('data-block="abc-0"');
    expect(html).toMatch(/lang="pt-BR"/);
  });

  it('exports a self-contained page without scripts', () => {
    const html = buildExportHtml({
      title: 'Nota',
      blocks: [block],
      view: { ...DEFAULT_VIEW, theme: 'vscode', interactiveTasks: true },
      css: 'body{}',
      generator: 'Obsidian Live Preview 0.1.0'
    });
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain('<meta name="generator" content="Obsidian Live Preview 0.1.0">');
    expect(html).toContain('theme-paper');
    expect(html).not.toContain('interactive-tasks');
    expect(html).toContain('Olá');
  });

  it('inlines local files as data URIs', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olp-'));
    fs.mkdirSync(path.join(dir, 'fonts'));
    fs.writeFileSync(path.join(dir, 'fonts', 'a.woff2'), Buffer.from([1, 2, 3]));
    const css = inlineCssAssets("src: url('fonts/a.woff2') format('woff2'), url(fonts/missing.woff2);", dir);
    expect(css).toContain('url(data:font/woff2;base64,AQID)');
    expect(css).toContain('url(fonts/missing.woff2)');
    expect(mimeType('x.PNG')).toBe('image/png');
    expect(fileDataUri(path.join(dir, 'nada.png'))).toBeNull();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
