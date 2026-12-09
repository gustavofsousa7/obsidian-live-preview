/**
 * HTML documents around the rendered blocks: the webview shell (with toolbar and script) and the
 * self-contained export page. Pure string builders: no `vscode` import.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Block } from '../render/types';
import { escapeHtml } from '../render/pipeline';
import { bodyClasses, bodyStyle, THEME_LABELS, PAGE_WIDTH_LABELS, type ViewSettings } from './viewSettings';

/** Adds `data-block`, `data-line` and `data-end` to the root element of a block's HTML. */
export function blockElementHtml(block: Pick<Block, 'id' | 'line' | 'endLine' | 'html'>): string {
  const attrs = ` data-block="${escapeHtml(block.id)}" data-line="${block.line}" data-end="${block.endLine}"`;
  const m = /^\s*<([a-zA-Z][\w-]*)/.exec(block.html);
  if (m) {
    const at = block.html.indexOf('<') + 1 + m[1].length;
    return block.html.slice(0, at) + attrs + block.html.slice(at);
  }
  return `<div${attrs}>${block.html}</div>`;
}

/** Inline SVG icons of the toolbar (24x24, stroke). */
const ICONS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  forward: '<path d="M9 5l7 7-7 7"/>',
  toc: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  minus: '<path d="M5 12h14"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  width: '<path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4"/>',
  theme: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>',
  edit: '<path d="M15.5 4.5l4 4L8 20H4v-4z"/><path d="M13.5 6.5l4 4"/>'
};

function icon(name: keyof typeof ICONS): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
}

export interface ShellOptions {
  cspSource: string;
  nonce: string;
  cssUri: string;
  scriptUri: string;
  title: string;
  view: ViewSettings;
  /** Initial blocks, composed directly in the page so the first paint needs no message. */
  blocks: Block[];
  /** JSON-serializable state handed to the script (document URI, settings...). */
  init: unknown;
}

export function buildShellHtml(o: ShellOptions): string {
  const csp = [
    `default-src 'none'`,
    `img-src ${o.cspSource} https: data:`,
    `media-src ${o.cspSource} https: data:`,
    `style-src ${o.cspSource} 'unsafe-inline'`,
    `font-src ${o.cspSource} data:`,
    `script-src 'nonce-${o.nonce}'`
  ].join('; ');
  const body = o.blocks.map(blockElementHtml).join('\n');
  const init = escapeHtml(JSON.stringify(o.init));
  const theme = THEME_LABELS[o.view.theme];
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${escapeHtml(o.cssUri)}">
<title>${escapeHtml(o.title)}</title>
</head>
<body class="${bodyClasses(o.view).join(' ')}" style="${escapeHtml(bodyStyle(o.view))}" data-init="${init}">
<header class="toolbar" role="toolbar" aria-label="Barra da visualização">
<button type="button" data-action="back" title="Voltar (Alt+←)" aria-label="Voltar" disabled>${icon('back')}</button>
<button type="button" data-action="forward" title="Avançar (Alt+→)" aria-label="Avançar" disabled>${icon('forward')}</button>
<button type="button" data-action="toc" title="Sumário" aria-label="Sumário" aria-expanded="false">${icon('toc')}</button>
<span class="doc-title">${escapeHtml(o.title)}</span>
<span class="notice" hidden></span>
<span class="spacer"></span>
<button type="button" data-action="font-dec" title="Diminuir a fonte" aria-label="Diminuir a fonte">${icon('minus')}</button>
<span class="font-size" aria-live="polite">${o.view.fontSize}</span>
<button type="button" data-action="font-inc" title="Aumentar a fonte" aria-label="Aumentar a fonte">${icon('plus')}</button>
<button type="button" data-action="width" title="Largura: ${PAGE_WIDTH_LABELS[o.view.pageWidth]} (clique para trocar)" aria-label="Trocar a largura da página">${icon('width')}</button>
<button type="button" data-action="theme" title="Tema: ${theme} (clique para trocar)" aria-label="Trocar o tema">${icon('theme')}</button>
<button type="button" data-action="edit" title="Voltar à edição (Ctrl+Alt+V)" aria-label="Voltar à edição">${icon('edit')}</button>
</header>
<nav class="toc-panel" aria-label="Sumário" hidden></nav>
<main class="page" id="page" lang="pt-BR">
${body}
</main>
<div class="ref-popup" role="tooltip" hidden></div>
<script nonce="${o.nonce}" src="${escapeHtml(o.scriptUri)}"></script>
</body>
</html>`;
}

const MIME: Record<string, string> = {
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.pdf': 'application/pdf'
};

export function mimeType(file: string): string {
  return MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
}

/** Largest file embedded as a data URI in the export (bigger files keep a file:// link). */
export const MAX_INLINE_BYTES = 25 * 1024 * 1024;

export function fileDataUri(file: string): string | null {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > MAX_INLINE_BYTES) return null;
    return `data:${mimeType(file)};base64,${fs.readFileSync(file).toString('base64')}`;
  } catch {
    return null;
  }
}

/** Replaces `url('fonts/x.woff2')` references of view.css with data URIs. */
export function inlineCssAssets(css: string, mediaDir: string): string {
  return css.replace(/url\((['"]?)(fonts\/[^'")]+)\1\)/g, (whole, _q: string, rel: string) => {
    const uri = fileDataUri(path.join(mediaDir, rel));
    return uri ? `url(${uri})` : whole;
  });
}

export interface ExportOptions {
  title: string;
  blocks: Block[];
  view: ViewSettings;
  /** Contents of view.css with fonts already inlined. */
  css: string;
  generator?: string;
}

/** A single self-contained HTML file (CSS, fonts, SVG and images inline, no scripts). */
export function buildExportHtml(o: ExportOptions): string {
  // The VS Code theme only exists inside VS Code: the export falls back to paper.
  const view: ViewSettings = { ...o.view, theme: o.view.theme === 'vscode' ? 'paper' : o.view.theme, interactiveTasks: false };
  const body = o.blocks.map((b) => b.html).join('\n');
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="generator" content="${escapeHtml(o.generator ?? 'Obsidian Live Preview')}">
<title>${escapeHtml(o.title)}</title>
<style>
${o.css}
</style>
</head>
<body class="${bodyClasses(view).join(' ')}" style="${escapeHtml(bodyStyle(view))}">
<main class="page" lang="pt-BR">
${body}
</main>
</body>
</html>
`;
}
