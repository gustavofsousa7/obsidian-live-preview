/**
 * Plain-text scanners for the editor features (links, definitions, completion). They work on the
 * raw Markdown, skipping fenced code blocks and inline code, without building a syntax tree.
 */
import { parseWikiTarget } from '../render/syntax/obsidian';

export interface WikiLinkMatch {
  line: number;
  /** Column of `[[` (or of `!` for embeds). */
  start: number;
  /** Column just after `]]`. */
  end: number;
  embed: boolean;
  target: string;
  anchor: string;
  alias: string;
  /** Columns of the target text inside the brackets (for precise link ranges). */
  targetStart: number;
  targetEnd: number;
}

/** Lines inside fenced code blocks (``` or ~~~), which never contain links. */
export function fencedLines(lines: string[]): Set<number> {
  const out = new Set<number>();
  let fence: { char: string; size: number } | null = null;
  lines.forEach((line, i) => {
    const m = /^\s{0,3}(`{3,}|~{3,})/.exec(line.replace(/^(\s*>\s?)+/, ''));
    if (fence) {
      out.add(i);
      if (m && m[1][0] === fence.char && m[1].length >= fence.size) fence = null;
      return;
    }
    if (m) {
      fence = { char: m[1][0], size: m[1].length };
      out.add(i);
    }
  });
  return out;
}

/** The line with inline code spans blanked out (same length, so columns stay valid). */
export function maskInlineCode(line: string): string {
  return line.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (m) => ' '.repeat(m.length));
}

const WIKI_RE = /(!?)\[\[([^[\]\n]+?)\]\]/g;

export function findWikiLinks(text: string): WikiLinkMatch[] {
  const lines = text.split(/\r?\n/);
  const fenced = fencedLines(lines);
  const out: WikiLinkMatch[] = [];
  lines.forEach((raw, lineNo) => {
    if (fenced.has(lineNo) || !raw.includes('[[')) return;
    const line = maskInlineCode(raw);
    WIKI_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = WIKI_RE.exec(line))) {
      const inner = m[2];
      const { target, anchor, alias } = parseWikiTarget(inner);
      const innerStart = m.index + m[1].length + 2;
      const lead = inner.length - inner.trimStart().length;
      const targetStart = innerStart + lead;
      const targetEnd = targetStart + Math.max(target.length, 1);
      out.push({
        line: lineNo,
        start: m.index,
        end: m.index + m[0].length,
        embed: m[1] === '!',
        target,
        anchor,
        alias,
        targetStart,
        targetEnd
      });
    }
  });
  return out;
}

export interface RefMatch {
  line: number;
  start: number;
  end: number;
  command: string;
  label: string;
}

const REF_RE = /\\(eqref|ref|label)\s*\{([^{}\n]+)\}/g;

/** `\ref{x}`, `\eqref{x}` and `\label{x}` occurrences outside code. */
export function findLabelCommands(text: string): RefMatch[] {
  const lines = text.split(/\r?\n/);
  const fenced = fencedLines(lines);
  const out: RefMatch[] = [];
  lines.forEach((raw, lineNo) => {
    if (fenced.has(lineNo) || !raw.includes('\\')) return;
    const line = maskInlineCode(raw);
    REF_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = REF_RE.exec(line))) {
      out.push({ line: lineNo, start: m.index, end: m.index + m[0].length, command: m[1], label: m[2].trim() });
    }
  });
  return out;
}

/** Block ids (`^id` at the end of a line) of a note, for completion after `[[nota#^`. */
export function findBlockIds(text: string): { id: string; line: number; preview: string }[] {
  const out: { id: string; line: number; preview: string }[] = [];
  const lines = text.split(/\r?\n/);
  const fenced = fencedLines(lines);
  lines.forEach((line, i) => {
    if (fenced.has(i)) return;
    const m = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/.exec(line);
    if (!m) return;
    let preview = line.slice(0, m.index).trim();
    if (!preview && i > 0) preview = lines[i - 1].trim();
    out.push({ id: m[1], line: i, preview: preview.slice(0, 80) });
  });
  return out;
}

/** What is being typed at the cursor, for completion. */
export type CompletionContext =
  | { kind: 'note'; typed: string; start: number; embed: boolean }
  | { kind: 'heading'; target: string; typed: string; start: number }
  | { kind: 'block'; target: string; typed: string; start: number }
  | { kind: 'label'; command: string; typed: string; start: number }
  | null;

export function completionContext(linePrefix: string): CompletionContext {
  const label = /\\(eqref|ref|autoref|cref)\s*\{([^{}]*)$/.exec(linePrefix);
  if (label) return { kind: 'label', command: label[1], typed: label[2], start: linePrefix.length - label[2].length };
  const open = linePrefix.lastIndexOf('[[');
  if (open < 0 || linePrefix.indexOf(']]', open) >= 0) return null;
  const inner = linePrefix.slice(open + 2);
  if (inner.includes('|') || inner.includes('\n')) return null;
  const embed = open > 0 && linePrefix[open - 1] === '!';
  const hash = inner.indexOf('#');
  if (hash < 0) return { kind: 'note', typed: inner, start: open + 2, embed };
  const target = inner.slice(0, hash).trim();
  const rest = inner.slice(hash + 1);
  if (rest.startsWith('^')) return { kind: 'block', target, typed: rest.slice(1), start: open + 2 + hash + 2 };
  return { kind: 'heading', target, typed: rest, start: open + 2 + hash + 1 };
}
