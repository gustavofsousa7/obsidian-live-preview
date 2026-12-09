/**
 * MathJax 3 running in the extension host (no DOM): TeX in, self-contained SVG out.
 *
 * Every formula becomes an independent SVG (fontCache: 'none') that uses
 * `currentColor`, so it follows the text color of the active theme.
 */
import { mathjax } from 'mathjax-full/js/mathjax.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { LiteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';

import 'mathjax-full/js/input/tex/base/BaseConfiguration.js';
import 'mathjax-full/js/input/tex/ams/AmsConfiguration.js';
import 'mathjax-full/js/input/tex/amscd/AmsCdConfiguration.js';
import 'mathjax-full/js/input/tex/newcommand/NewcommandConfiguration.js';
import 'mathjax-full/js/input/tex/noerrors/NoErrorsConfiguration.js';
import 'mathjax-full/js/input/tex/boldsymbol/BoldsymbolConfiguration.js';
import 'mathjax-full/js/input/tex/color/ColorConfiguration.js';
import 'mathjax-full/js/input/tex/configmacros/ConfigMacrosConfiguration.js';
import 'mathjax-full/js/input/tex/mathtools/MathtoolsConfiguration.js';
import 'mathjax-full/js/input/tex/cases/CasesConfiguration.js';
import 'mathjax-full/js/input/tex/cancel/CancelConfiguration.js';
import 'mathjax-full/js/input/tex/braket/BraketConfiguration.js';
import 'mathjax-full/js/input/tex/enclose/EncloseConfiguration.js';
import 'mathjax-full/js/input/tex/extpfeil/ExtpfeilConfiguration.js';
import 'mathjax-full/js/input/tex/gensymb/GensymbConfiguration.js';
import 'mathjax-full/js/input/tex/unicode/UnicodeConfiguration.js';
import 'mathjax-full/js/input/tex/upgreek/UpgreekConfiguration.js';
import 'mathjax-full/js/input/tex/centernot/CenternotConfiguration.js';
import 'mathjax-full/js/input/tex/textmacros/TextMacrosConfiguration.js';
import 'mathjax-full/js/input/tex/bbox/BboxConfiguration.js';

export type MacroDefinition = string | [string, number] | [string, number, string];
export type MacroMap = Record<string, MacroDefinition>;

export interface MathResult {
  /** SVG markup, or the error markup when `error` is set. */
  svg: string;
  error?: string;
}

const TEX_PACKAGES = [
  'base', 'ams', 'amscd', 'newcommand', 'noerrors', 'boldsymbol', 'color', 'configmacros',
  'mathtools', 'cases', 'cancel', 'braket', 'enclose', 'extpfeil', 'gensymb', 'unicode',
  'upgreek', 'centernot', 'textmacros', 'bbox'
];

/** Font family used by MathJax for characters missing from its own TeX fonts (accents in \text). */
export const TEXT_FONT_FAMILY = 'LMRoman10, Latin Modern Roman, CMU Serif, serif';

/** Latin Modern Roman x-height (in em). Used so that math x-height matches the text font. */
const LM_X_HEIGHT = 0.431;
const EM = 16;
/**
 * Width of the text column in em (the --measure of media/view.css). Full-width constructs such as
 * multline spread over this width; tagged equations use 100% and adapt to the real width.
 */
export const COLUMN_EM = 33;

/**
 * Advance widths (em) of Computer Modern / Latin Modern Roman 10, used to estimate the width of
 * characters MathJax cannot measure without a DOM (mainly accented letters inside \text{}).
 */
const CM_WIDTHS: Record<string, number> = {
  a: 0.5, b: 0.556, c: 0.444, d: 0.556, e: 0.444, f: 0.306, g: 0.5, h: 0.556, i: 0.278, j: 0.306,
  k: 0.528, l: 0.278, m: 0.833, n: 0.556, o: 0.5, p: 0.556, q: 0.528, r: 0.392, s: 0.394, t: 0.389,
  u: 0.556, v: 0.528, w: 0.722, x: 0.528, y: 0.528, z: 0.444,
  A: 0.75, B: 0.708, C: 0.722, D: 0.764, E: 0.681, F: 0.653, G: 0.785, H: 0.75, I: 0.361, J: 0.514,
  K: 0.778, L: 0.625, M: 0.917, N: 0.75, O: 0.778, P: 0.681, Q: 0.778, R: 0.736, S: 0.556, T: 0.722,
  U: 0.75, V: 0.75, W: 1.028, X: 0.75, Y: 0.75, Z: 0.611,
  ' ': 0.333, ' ': 0.333, '.': 0.278, ',': 0.278, ':': 0.278, ';': 0.278, '!': 0.278, '?': 0.472,
  '-': 0.333, '–': 0.5, '—': 1, '(': 0.389, ')': 0.389, 'º': 0.3, 'ª': 0.3,
  '«': 0.556, '»': 0.556, '“': 0.5, '”': 0.5, '‘': 0.278, '’': 0.278
};

function charWidth(ch: string): number {
  const direct = CM_WIDTHS[ch];
  if (direct !== undefined) return direct;
  if (/\d/.test(ch)) return 0.5;
  // Accented letters take the width of their base letter (ç -> c, Ã -> A).
  const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (base && base !== ch && CM_WIDTHS[base[0]] !== undefined) return CM_WIDTHS[base[0]];
  const code = ch.codePointAt(0) ?? 0;
  if (code >= 0x2e80) return 1; // CJK and other wide scripts
  return 0.5;
}

/** LiteAdaptor that estimates text widths with Latin Modern metrics instead of returning zero. */
class MeasuringLiteAdaptor extends LiteAdaptor {
  override nodeSize(node: any, em = 1, _local: boolean | null = null): [number, number] {
    const text = this.textContent(node);
    const sizeAttr = this.getAttribute(node, 'font-size');
    const fontSize = sizeAttr ? parseFloat(String(sizeAttr)) : em;
    let width = 0;
    for (const ch of text) width += charWidth(ch);
    return [(width * fontSize) / em, 0];
  }
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Stateful MathJax engine with an in-memory cache keyed by (display, macros, tex).
 * The tex string already contains any injected \tag, so the tag is part of the key.
 */
export class MathEngine {
  private adaptor = new MeasuringLiteAdaptor({ fontSize: EM });
  private html: any;
  private tex!: TeX<any, any, any>;
  private cache = new Map<string, MathResult>();
  private macrosKey = '';
  private lastError: string | undefined;
  private readonly maxCacheEntries = 8000;
  public stats = { rendered: 0, cached: 0, msRendering: 0 };

  constructor(macros: MacroMap = {}) {
    RegisterHTMLHandler(this.adaptor);
    this.configure(macros);
  }

  /** (Re)creates the TeX input jax with the given global macros. Clears the cache when they change. */
  configure(macros: MacroMap, environments: Record<string, unknown> = {}): void {
    const key = JSON.stringify([macros, environments]);
    if (this.html && key === this.macrosKey) return;
    this.macrosKey = key;
    this.cache.clear();
    this.tex = new TeX({
      packages: TEX_PACKAGES,
      macros,
      environments,
      tags: 'none',
      tagSide: 'right',
      tagIndent: '0.8em',
      multlineWidth: '85%',
      formatError: (jax: any, err: any) => {
        this.lastError = err?.message ?? String(err);
        return jax.formatError(err);
      }
    });
    const svg = new SVG({
      fontCache: 'none',
      displayAlign: 'center',
      displayIndent: '0',
      unknownFamily: TEXT_FONT_FAMILY,
      merrorInheritFont: true
    });
    this.html = mathjax.document('', { InputJax: this.tex, OutputJax: svg });
  }

  get cacheSize(): number {
    return this.cache.size;
  }

  clearCache(): void {
    this.cache.clear();
  }

  /**
   * Renders one formula. `preamble` holds document-level \newcommand definitions; it is prepended
   * to the formula so every formula is rendered independently of render order.
   */
  render(tex: string, display: boolean, preamble = ''): MathResult {
    const key = (display ? 'D' : 'I') + '\u0000' + preamble + '\u0000' + tex;
    const hit = this.cache.get(key);
    if (hit) {
      this.stats.cached++;
      // Refresh LRU position.
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }
    const started = performance.now();
    const result = this.convert(tex, display, preamble);
    this.stats.msRendering += performance.now() - started;
    this.stats.rendered++;
    this.cache.set(key, result);
    if (this.cache.size > this.maxCacheEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    return result;
  }

  private resetUserDefinitions(): void {
    const handlers: any = (this.tex as any).parseOptions?.handlers;
    for (const name of ['new-Command', 'new-Environment', 'new-Delimiter']) {
      const map: any = handlers?.retrieve?.(name);
      map?.map?.clear?.();
    }
  }

  private convert(tex: string, display: boolean, preamble: string): MathResult {
    this.lastError = undefined;
    this.resetUserDefinitions();
    const source = preamble ? `${preamble}\n${tex}` : tex;
    let node: any;
    try {
      node = this.html.convert(source, {
        display,
        em: EM,
        ex: EM * LM_X_HEIGHT,
        containerWidth: COLUMN_EM * EM
      });
    } catch (err: any) {
      this.lastError = err?.message ?? String(err);
    }
    if (this.lastError !== undefined || !node) {
      const message = this.lastError ?? 'Erro desconhecido do MathJax';
      return { svg: '', error: message };
    }
    const svgNode = this.adaptor.firstChild(node) as any;
    let svg = this.adaptor.outerHTML(svgNode);
    svg = postProcessSvg(svg, tex);
    return { svg };
  }
}

/** Accessibility attributes and removal of any non-http link MathJax could emit (\href). */
function postProcessSvg(svg: string, tex: string): string {
  const label = escapeHtml(tex.trim());
  svg = svg
    .replace(/\saria-hidden="true"/g, '')
    .replace(/\shref="(?!https?:|#)[^"]*"/gi, '')
    .replace(/<svg\b/, `<svg aria-label="${label}"`);
  if (!/\srole="img"/.test(svg)) svg = svg.replace(/<svg\b/, '<svg role="img"');
  return svg;
}

export function mathErrorHtml(tex: string, message: string, display: boolean): string {
  const delim = display ? '$$' : '$';
  return `<span class="math-error" title="${escapeHtml(message)}">${escapeHtml(delim + tex + delim)}</span>`;
}

let shared: MathEngine | undefined;

export function getMathEngine(macros?: MacroMap): MathEngine {
  if (!shared) shared = new MathEngine(macros ?? {});
  else if (macros) shared.configure(macros);
  return shared;
}

/**
 * Validates macros from the settings: `{"\\R": "\\mathbb{R}", "\\norm": ["...#1...", 1]}`.
 * Keys may be written with or without the backslash; invalid entries are dropped.
 */
export function normalizeMacroMap(input: unknown): MacroMap {
  const out: MacroMap = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
  for (const [rawKey, value] of Object.entries(input as Record<string, unknown>)) {
    const key = rawKey.trim().replace(/^\\/, '');
    if (!/^[a-zA-Z]+$/.test(key) && !/^.$/.test(key)) continue;
    if (typeof value === 'string') out[key] = value;
    else if (Array.isArray(value) && typeof value[0] === 'string' && Number.isInteger(value[1]) && value[1] >= 0 && value[1] <= 9) {
      out[key] = value.length >= 3 && typeof value[2] === 'string' ? [value[0], value[1], value[2]] : [value[0], value[1]];
    }
  }
  return out;
}
