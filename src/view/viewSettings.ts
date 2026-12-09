/**
 * Presentation settings of the view (theme, size, styles). Pure module: shared by the panel,
 * the HTML export, the webview script and the tests.
 */
import type { ParagraphStyle, TheoremStyle } from '../render/types';

export type ThemeName = 'paper' | 'dark' | 'vscode';

export const THEMES: readonly ThemeName[] = ['paper', 'dark', 'vscode'];

export const THEME_LABELS: Record<ThemeName, string> = {
  paper: 'Papel',
  dark: 'Escuro',
  vscode: 'Tema do VS Code'
};

export type PageWidth = 'classic' | 'wide' | 'full';

export const PAGE_WIDTHS: readonly PageWidth[] = ['classic', 'wide', 'full'];

export const PAGE_WIDTH_LABELS: Record<PageWidth, string> = {
  classic: 'Clássica',
  wide: 'Larga',
  full: 'Ajustada à janela'
};

export interface ViewSettings {
  theme: ThemeName;
  /** Width of the text column: classic (~73 characters per line), wide (~89) or the whole panel. */
  pageWidth: PageWidth;
  /** Body size in px. */
  fontSize: number;
  paragraphStyle: ParagraphStyle;
  theoremStyle: TheoremStyle;
  /** Callout type -> CSS color, from `obsidianLive.callouts.colors`. */
  calloutColors: Record<string, string>;
  interactiveTasks: boolean;
  syncScroll: boolean;
  /** Soft hyphens are inserted by the host; when false the browser's own hyphenation is tried. */
  hostHyphenation: boolean;
}

export const DEFAULT_VIEW: ViewSettings = {
  theme: 'paper',
  pageWidth: 'wide',
  fontSize: 17,
  paragraphStyle: 'indent',
  theoremStyle: 'rule',
  calloutColors: {},
  interactiveTasks: false,
  syncScroll: true,
  hostHyphenation: true
};

export const MIN_FONT_SIZE = 11;
export const MAX_FONT_SIZE = 32;

export function clampFontSize(size: number): number {
  if (!Number.isFinite(size)) return DEFAULT_VIEW.fontSize;
  return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(size)));
}

/**
 * Accepts `"r, g, b"`, `#hex`, `rgb(...)`, `hsl(...)` or a color name; returns a safe CSS color
 * or null. Anything that could escape the declaration (`;`, `{`, quotes, `url(`) is refused.
 */
export function cssColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!v || v.length > 64) return null;
  const triple = /^(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})$/.exec(v);
  if (triple) {
    const [r, g, b] = triple.slice(1).map((n) => Math.min(255, parseInt(n, 10)));
    return `rgb(${r}, ${g}, ${b})`;
  }
  if (/^#[0-9a-f]{3,8}$/i.test(v)) return v;
  if (/^(rgb|rgba|hsl|hsla)\(\s*[\d.\s,%/-]+\)$/i.test(v)) return v;
  if (/^[a-z]{3,30}$/i.test(v)) return v;
  return null;
}

/** Classes of <body> for these settings. */
export function bodyClasses(view: ViewSettings): string[] {
  const out = [`theme-${view.theme}`, `width-${view.pageWidth}`, `para-${view.paragraphStyle}`, `thmstyle-${view.theoremStyle}`];
  if (view.interactiveTasks) out.push('interactive-tasks');
  if (!view.hostHyphenation) out.push('hyph-auto');
  return out;
}

/** Inline style of <body>: base size and callout color overrides (CSS custom properties). */
export function bodyStyle(view: ViewSettings): string {
  const parts = [`--base-size: ${clampFontSize(view.fontSize)}px`];
  for (const [type, value] of Object.entries(view.calloutColors ?? {})) {
    const key = type.toLowerCase().replace(/[^a-z0-9-]/g, '');
    const color = cssColor(value);
    if (key && color) parts.push(`--callout-${key}: ${color}`);
  }
  return parts.join('; ');
}
