/**
 * Portuguese hyphenation with TeX patterns (package `hyphen`), inserting soft hyphens (U+00AD)
 * into text nodes. The VS Code webview has no hyphenation dictionaries, so `hyphens: auto`
 * does nothing there (see docs/decisoes.md); soft hyphens work everywhere, including export.
 */
import type { Element, Root, RootContent, Text } from 'hast';
import ptHyphen from 'hyphen/pt';

const SHY = '­';
/** Same limits as babel-portuguese: at least 2 letters before and 3 after a break. */
const LEFT_MIN = 2;
const RIGHT_MIN = 3;
const MIN_WORD = 6;

const cache = new Map<string, string>();
const WORD_RE = /[\p{L}]{6,}/gu;

export function hyphenateWord(word: string): string {
  if (word.length < MIN_WORD) return word;
  const hit = cache.get(word);
  if (hit !== undefined) return hit;
  const raw: string = ptHyphen.hyphenateSync(word, { hyphenChar: SHY });
  // Enforce left/right minimums.
  let out = '';
  let letters = 0;
  const total = word.length;
  for (const ch of raw) {
    if (ch === SHY) {
      if (letters >= LEFT_MIN && total - letters >= RIGHT_MIN) out += SHY;
      continue;
    }
    out += ch;
    letters++;
  }
  if (cache.size > 20000) cache.clear();
  cache.set(word, out);
  return out;
}

export function hyphenateText(text: string): string {
  return text.replace(WORD_RE, (w) => hyphenateWord(w));
}

const SKIP_TAGS = new Set(['code', 'pre', 'kbd', 'samp', 'a', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'script', 'style', 'svg', 'math', 'textarea', 'summary', 'th']);
const SKIP_CLASSES = ['math-inline', 'math-display', 'math-error', 'tag', 'title-block', 'callout-title', 'thm-head', 'wikilink', 'ref'];

function skipElement(el: Element): boolean {
  if (SKIP_TAGS.has(el.tagName)) return true;
  const cls = el.properties?.className;
  if (Array.isArray(cls)) return cls.some((c) => SKIP_CLASSES.includes(String(c)));
  return false;
}

/** Hyphenates every text node outside code, math, links and headings. */
export function hyphenateTree(node: Root | Element): void {
  for (const child of node.children as RootContent[]) {
    if (child.type === 'text') {
      (child as Text).value = hyphenateText((child as Text).value);
    } else if (child.type === 'element' && !skipElement(child)) {
      hyphenateTree(child);
    }
  }
}
