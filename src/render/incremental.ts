/**
 * Incremental Markdown parsing. The source is cut at blank lines where CommonMark guarantees that
 * no block continues across the cut; each piece is parsed once and its syntax tree is cached, so
 * an edit re-parses only the pieces it touched. Cuts are conservative: any doubt (indented or
 * list continuation, open fences, `$$` math, `%%` comments or HTML blocks, a `---` line that
 * could become frontmatter) keeps the lines together, and documents with link or footnote
 * definitions, which are global, are parsed whole. Every cut is then checked against the parsed
 * piece itself: if a block of the piece runs into the blank lines at its end (a fence, `$$`,
 * `%%` or HTML block left open), the cut was wrong and the document is parsed whole. Tests check
 * that the result equals a whole-document parse.
 */
import type { Root, RootContent } from 'mdast';

export interface ParseChunk {
  text: string;
  /** 0-based line where the chunk starts. */
  line: number;
  /** Character offset where the chunk starts. */
  offset: number;
}

/** Link reference or footnote definitions (possibly inside quotes or lists): parse whole. */
const DEFINITION_RE = /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*\[[^\]\n]+\]:/m;
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
/** Lines that may continue a list item or an indented block from before a blank line. */
const CONTINUATION_RE = /^(?:[ \t]|(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$))/;
/** Would start frontmatter or turn the previous paragraph into a heading. */
const RULE_RE = /^ {0,3}(-{3,}|\+{3,})[ \t]*$/;
const HTML_BLOCKS: { open: RegExp; close: RegExp }[] = [
  { open: /^ {0,3}<(?:pre|script|style|textarea)(?:[\s>]|$)/i, close: /<\/(?:pre|script|style|textarea)>/i },
  { open: /^ {0,3}<!--/, close: /-->/ },
  { open: /^ {0,3}<\?/, close: /\?>/ },
  { open: /^ {0,3}<!\[CDATA\[/, close: /\]\]>/ },
  { open: /^ {0,3}<![A-Za-z]/, close: />/ }
];

interface Delimited {
  /** mdast type of the block. */
  node: string;
  open: RegExp;
  pairInside: RegExp;
  close: RegExp;
}
/**
 * `$$` math and `%%` comment blocks, mirroring the rules of the tokenizer in syntax/obsidian.ts.
 * Unlike code fences they need a closing line: an opening whose closing line lies in a later
 * piece is not recognised inside its own piece.
 */
const DELIMITED: Delimited[] = [
  { node: 'math', open: /^ {0,3}\$\$(?!\$)(.*)$/, pairInside: /\$\$/, close: /\$\$[ \t]*$/ },
  { node: 'obsidianComment', open: /^ {0,3}%%(?!%)(.*)$/, pairInside: /%%/, close: /%%[ \t]*$/ }
];
const CLOSERS: Record<string, RegExp> = {
  math: /\$\$[ \t]*\r?$/m,
  obsidianComment: /%%[ \t]*\r?$/m
};

/** Quote markers, list markers and indentation in front of a block inside containers. */
const CONTAINER_PREFIX_RE = /^(?:[ \t]*(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t])))*[ \t]*/;

/**
 * A line that would open a multi-line `$$` or `%%` block (also inside quotes and lists), if a
 * closing line follows.
 */
function multiLineOpener(line: string): Delimited | undefined {
  const bare = line.replace(CONTAINER_PREFIX_RE, '');
  for (const d of DELIMITED) {
    const m = d.open.exec(bare);
    if (m) return !d.close.test(m[1]) && !d.pairInside.test(m[1]) ? d : undefined;
  }
  return undefined;
}

/**
 * Splits the source into independently parseable chunks, or returns null when the document must
 * be parsed whole. Chunks keep the exact original text (line endings included).
 */
export function splitForParsing(text: string): ParseChunk[] | null {
  if (DEFINITION_RE.test(text)) return null;
  const starts: number[] = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  const lineCount = starts.length;
  const lines: string[] = new Array(lineCount);
  for (let i = 0; i < lineCount; i++) {
    const end = i + 1 < lineCount ? starts[i + 1] - 1 : text.length;
    lines[i] = text.slice(starts[i], end).replace(/\r$/, '');
  }
  const blank = (s: string) => s.trim() === '';

  // Frontmatter: lines 0..closing `---` stay in the first chunk.
  let i = 0;
  if (/^---[ \t]*$/.test(lines[0])) {
    for (let j = 1; j < lineCount; j++) {
      if (/^---[ \t]*$/.test(lines[j])) {
        i = j + 1;
        break;
      }
    }
    // An unclosed `---` on the first line changes how the frontmatter extension parses later
    // lines (lists starting with `-`), so such a document is only parsed whole.
    if (i === 0) return null;
  }

  const cuts: number[] = [];
  let fence: { char: string; size: number } | null = null;
  let html: RegExp | null = null;
  let delimited: Delimited | null = null;
  for (; i < lineCount; i++) {
    const line = lines[i];
    if (fence) {
      const m = FENCE_RE.exec(line);
      if (m && m[1][0] === fence.char && m[1].length >= fence.size && m[2].trim() === '') fence = null;
      continue;
    }
    if (html) {
      if (html.test(line)) html = null;
      continue;
    }
    if (delimited) {
      if (delimited.close.test(line)) delimited = null;
      continue;
    }
    const f = FENCE_RE.exec(line);
    if (f && !(f[1][0] === '`' && f[2].includes('`'))) {
      fence = { char: f[1][0], size: f[1].length };
      continue;
    }
    const h = HTML_BLOCKS.find((b) => b.open.test(line));
    if (h) {
      const rest = line.replace(h.open, '');
      if (!h.close.test(rest)) html = h.close;
      continue;
    }
    const d = DELIMITED.find((b) => b.open.test(line));
    if (d) {
      const rest = (d.open.exec(line) as RegExpExecArray)[1];
      // `$$ x $$` closes on the same line; `$$a$$ text` is inline, not a block.
      if (!d.close.test(rest) && !d.pairInside.test(rest)) delimited = d;
      continue;
    }
    if (!blank(line)) continue;
    // A blank line: cut before the next non-blank line when nothing can continue across it.
    let next = i + 1;
    while (next < lineCount && blank(lines[next])) next++;
    if (next >= lineCount) break;
    const following = lines[next];
    if (CONTINUATION_RE.test(following) || RULE_RE.test(following)) continue;
    cuts.push(next);
    i = next - 1;
  }
  if (cuts.length === 0) return [{ text, line: 0, offset: 0 }];
  const chunks: ParseChunk[] = [];
  let from = 0;
  for (const cut of [...cuts, lineCount]) {
    const offset = starts[from];
    const end = cut < lineCount ? starts[cut] : text.length;
    chunks.push({ text: text.slice(offset, end), line: from, offset });
    from = cut;
  }
  return chunks;
}

/* ------------------------------------------------------------------------------------------ */
/* Cache and assembly                                                                          */
/* ------------------------------------------------------------------------------------------ */

const MAX_ENTRIES = 6000;

interface CachedPiece {
  tree: Root;
  /** Some block is still open at the end of the piece: a cut after it is not valid. */
  open: boolean;
  /**
   * Types of `$$`/`%%` blocks whose opening line the piece did not recognise (no closing line
   * inside it). If a closing line follows in a later piece, the whole parse would differ.
   */
  dangling: string[];
}

const cache = new Map<string, CachedPiece>();

const OPAQUE = new Set(['code', 'html', 'table', 'math', 'obsidianComment', 'yaml']);

function parsePiece(source: string, parse: (source: string) => Root): CachedPiece {
  const tree = parse(source);
  const lines = source.split('\n').map((l) => l.replace(/\r$/, ''));
  let last = lines.length;
  while (last > 0 && lines[last - 1].trim() === '') last--;
  const open = tree.children.some((child) => (child.position?.end.line ?? 0) > last);
  // Lines owned by blocks whose content is never re-read as an opening (1-based ranges), and
  // the first lines of the `$$`/`%%` blocks that were recognised, at any depth.
  const opaque: [number, number][] = [];
  const recognised = new Set<string>();
  const visit = (node: { type: string; position?: Root['position']; children?: unknown[] }): void => {
    if (node.position && OPAQUE.has(node.type)) {
      opaque.push([node.position.start.line, node.position.end.line]);
      recognised.add(`${node.type}@${node.position.start.line}`);
      return;
    }
    for (const child of (node.children ?? []) as (typeof node)[]) visit(child);
  };
  visit(tree);
  const dangling = new Set<string>();
  lines.forEach((line, i) => {
    const d = multiLineOpener(line);
    if (!d || recognised.has(`${d.node}@${i + 1}`)) return;
    if (opaque.some(([a, b]) => i + 1 >= a && i + 1 <= b)) return;
    dangling.add(d.node);
  });
  return { tree, open, dangling: [...dangling] };
}

interface Point {
  line: number;
  column: number;
  offset?: number;
}

function shiftPoint(p: Point, lines: number, offset: number): Point {
  return p.offset === undefined
    ? { line: p.line + lines, column: p.column }
    : { line: p.line + lines, column: p.column, offset: p.offset + offset };
}

/** Deep copy of a syntax subtree with its positions moved by whole lines and characters. */
function cloneShifted<T>(value: T, lines: number, offset: number): T {
  if (Array.isArray(value)) return value.map((v) => cloneShifted(v, lines, offset)) as T;
  if (value === null || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    if (key === 'position' && v && typeof v === 'object' && 'start' in v && 'end' in v) {
      const p = v as { start: Point; end: Point };
      out.position = { start: shiftPoint(p.start, lines, offset), end: shiftPoint(p.end, lines, offset) };
    } else out[key] = cloneShifted(v, lines, offset);
  }
  return out as T;
}

export interface ChunkedParseStats {
  chunks: number;
  parsed: number;
}

/** Numbers of the last call (for logs and tests). */
export const lastParseStats: ChunkedParseStats = { chunks: 0, parsed: 0 };

/**
 * Parses `text` with `parse` piece by piece, reusing cached pieces. `key` identifies the parser
 * configuration, so pieces parsed with other options are never mixed.
 */
export function parseChunked(text: string, key: string, parse: (source: string) => Root): Root {
  const chunks = splitForParsing(text);
  if (!chunks || chunks.length < 2) {
    lastParseStats.chunks = 1;
    lastParseStats.parsed = 1;
    return parse(text);
  }
  const pieces: CachedPiece[] = [];
  let parsed = 0;
  for (let n = 0; n < chunks.length; n++) {
    const chunk = chunks[n];
    const cacheKey = key + '\u0000' + chunk.text;
    let piece = cache.get(cacheKey);
    if (piece) {
      cache.delete(cacheKey);
      cache.set(cacheKey, piece);
    } else {
      piece = parsePiece(chunk.text, parse);
      parsed++;
      cache.set(cacheKey, piece);
      if (cache.size > MAX_ENTRIES) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
    }
    const last = n === chunks.length - 1;
    const unsafe =
      !last &&
      (piece.open || piece.dangling.some((type) => chunks.slice(n + 1).some((c) => CLOSERS[type].test(c.text))));
    if (unsafe) {
      // A construct continues past this cut: only a whole parse is faithful.
      lastParseStats.chunks = 1;
      lastParseStats.parsed = 1;
      return parse(text);
    }
    pieces.push(piece);
  }
  const children: RootContent[] = [];
  pieces.forEach((piece, n) => {
    for (const child of piece.tree.children) children.push(cloneShifted(child, chunks[n].line, chunks[n].offset));
  });
  lastParseStats.chunks = chunks.length;
  lastParseStats.parsed = parsed;
  const lastBreak = text.lastIndexOf('\n');
  return {
    type: 'root',
    children,
    position: {
      start: { line: 1, column: 1, offset: 0 },
      end: { line: starts(text), column: text.length - lastBreak, offset: text.length }
    }
  };
}

function starts(text: string): number {
  let n = 1;
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) n++;
  return n;
}

export function clearParseCache(): void {
  cache.clear();
}
