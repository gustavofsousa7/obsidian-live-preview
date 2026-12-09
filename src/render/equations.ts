/**
 * TeX-level helpers for equation numbering. MathJax renders each formula in isolation, so the
 * extension does the counting: it splits multi-row environments at their outermost `\\`,
 * decides which rows get a number, strips `\label`/`\notag`, and injects `\tag{n}` per row.
 */
import type { MacroDefinition, MacroMap } from './math';
import type { NumberingMode } from './types';

/** Environments whose rows are numbered individually. */
const MULTI_ROW_ENVS = new Set([
  'align', 'align*', 'gather', 'gather*', 'alignat', 'alignat*', 'flalign', 'flalign*',
  'eqnarray', 'eqnarray*', 'xalignat', 'xxalignat'
]);
/** Environments that receive a single number for the whole formula. */
const SINGLE_ENVS = new Set(['equation', 'equation*', 'multline', 'multline*']);

export interface DisplayRow {
  /** Row TeX after removing \label, \notag and \nonumber. */
  tex: string;
  labels: string[];
  notag: boolean;
  /** Content of a user \tag{...}, if any. */
  userTag?: string;
  userTagStar?: boolean;
  /** Number assigned by the extension (without parentheses). */
  number?: string;
}

export interface DisplayAnalysis {
  /** Environment wrapping the whole formula, if any. */
  env?: string;
  starred: boolean;
  multiRow: boolean;
  rows: DisplayRow[];
  /** Rebuilds the TeX, injecting `\tag{number}` in numbered rows. */
  build(): string;
}

const LABEL_RE = /\\label\s*\{([^{}]*)\}/g;
const NOTAG_RE = /\\(?:notag|nonumber)(?![a-zA-Z])/g;
const TAG_RE = /\\tag(\*?)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/;

/** Finds the end index (exclusive) of the `\end{...}` matching the `\begin` at `start`. */
function findMatchingEnd(tex: string, start: number): { endStart: number; endEnd: number } | null {
  const re = /\\(begin|end)\s*\{([^{}]+)\}/g;
  re.lastIndex = start;
  let depth = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tex))) {
    if (isEscapedAt(tex, m.index)) continue;
    if (m[1] === 'begin') depth++;
    else {
      depth--;
      if (depth === 0) return { endStart: m.index, endEnd: m.index + m[0].length };
    }
  }
  return null;
}

/** True when the backslash at `index` is itself escaped (`\\begin` is a row break + "begin"). */
function isEscapedAt(tex: string, index: number): boolean {
  let count = 0;
  for (let i = index - 1; i >= 0 && tex[i] === '\\'; i--) count++;
  return count % 2 === 1;
}

/**
 * Splits `body` at outermost `\\` (outside braces and nested environments).
 * Returns the row strings and the separators between them (`\\`, `\\[2pt]`, `\\*`).
 */
export function splitRows(body: string): { rows: string[]; separators: string[] } {
  const rows: string[] = [];
  const separators: string[] = [];
  let braceDepth = 0;
  let envDepth = 0;
  let rowStart = 0;
  let i = 0;
  while (i < body.length) {
    const ch = body[i];
    if (ch === '%') {
      // TeX comment until end of line.
      while (i < body.length && body[i] !== '\n') i++;
      continue;
    }
    if (ch === '{') {
      braceDepth++;
      i++;
      continue;
    }
    if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      i++;
      continue;
    }
    if (ch === '\\') {
      const next = body[i + 1];
      if (next === '\\') {
        if (braceDepth === 0 && envDepth === 0) {
          let j = i + 2;
          if (body[j] === '*') j++;
          const opt = /^\s*\[[^\]]*\]/.exec(body.slice(j));
          if (opt) j += opt[0].length;
          rows.push(body.slice(rowStart, i));
          separators.push(body.slice(i, j));
          rowStart = j;
          i = j;
          continue;
        }
        i += 2;
        continue;
      }
      const word = /^[a-zA-Z]+/.exec(body.slice(i + 1));
      if (word) {
        if (word[0] === 'begin') envDepth++;
        else if (word[0] === 'end') envDepth = Math.max(0, envDepth - 1);
        i += 1 + word[0].length;
        continue;
      }
      i += 2;
      continue;
    }
    i++;
  }
  rows.push(body.slice(rowStart));
  return { rows, separators };
}

function analyzeRow(raw: string): DisplayRow {
  const labels: string[] = [];
  let tex = raw.replace(LABEL_RE, (_m, name: string) => {
    labels.push(name.trim());
    return '';
  });
  let notag = false;
  tex = tex.replace(NOTAG_RE, () => {
    notag = true;
    return '';
  });
  const row: DisplayRow = { tex, labels, notag };
  const tag = TAG_RE.exec(tex);
  if (tag) {
    row.userTag = tag[2].trim();
    row.userTagStar = tag[1] === '*';
  }
  return row;
}

/** Splits a display formula into the parts that the numbering pass works with. */
export function analyzeDisplay(tex: string): DisplayAnalysis {
  const begin = /^\s*\\begin\s*\{([a-zA-Z]+\*?)\}/.exec(tex);
  if (begin && (MULTI_ROW_ENVS.has(begin[1]) || SINGLE_ENVS.has(begin[1]))) {
    const startIdx = tex.indexOf('\\begin');
    const match = findMatchingEnd(tex, startIdx);
    if (match && tex.slice(match.endEnd).trim() === '') {
      const env = begin[1];
      let headEnd = begin[0].length;
      // alignat{n} / alignat*{n}: keep the column argument in the head.
      if (env.startsWith('alignat') || env.startsWith('xalignat') || env.startsWith('xxalignat')) {
        const arg = /^\s*\{[^{}]*\}/.exec(tex.slice(headEnd));
        if (arg) headEnd += arg[0].length;
      }
      const head = tex.slice(0, headEnd);
      const body = tex.slice(headEnd, match.endStart);
      const tail = tex.slice(match.endStart);
      const starred = env.endsWith('*');
      const multiRow = MULTI_ROW_ENVS.has(env);
      if (multiRow) {
        const { rows, separators } = splitRows(body);
        const analyzed = rows.map(analyzeRow);
        return {
          env,
          starred,
          multiRow,
          rows: analyzed,
          build() {
            let out = head;
            analyzed.forEach((row, index) => {
              out += row.number !== undefined ? appendTag(row.tex, row.number) : row.tex;
              if (index < separators.length) out += separators[index];
            });
            return out + tail;
          }
        };
      }
      const row = analyzeRow(body);
      return {
        env,
        starred,
        multiRow: false,
        rows: [row],
        build() {
          return head + (row.number !== undefined ? appendTag(row.tex, row.number) : row.tex) + tail;
        }
      };
    }
  }
  const row = analyzeRow(tex);
  return {
    starred: false,
    multiRow: false,
    rows: [row],
    build() {
      return row.number !== undefined ? appendTag(row.tex, row.number) : row.tex;
    }
  };
}

function appendTag(rowTex: string, number: string): string {
  const trailing = /\s*$/.exec(rowTex)?.[0] ?? '';
  return rowTex.slice(0, rowTex.length - trailing.length) + ` \\tag{${number}}` + trailing;
}

/** Decides whether a row receives an automatic number. */
export function rowIsNumbered(row: DisplayRow, analysis: DisplayAnalysis, mode: NumberingMode): boolean {
  if (row.userTag !== undefined || row.notag || mode === 'off') return false;
  if (row.tex.trim() === '' && row.labels.length === 0) return false;
  if (mode === 'labeled') return row.labels.length > 0;
  return row.labels.length > 0 || !analysis.starred;
}

/** Text shown for a reference: `\eqref` wraps in parentheses, `\ref` does not. */
export function referenceText(number: string, eqref: boolean, starTag = false): string {
  return eqref && !starTag ? `(${number})` : number;
}

export interface RefTarget {
  number: string;
  starTag?: boolean;
}

const REF_RE = /\\(eqref|ref|autoref|cref|Cref)\s*\{([^{}]*)\}/g;

/** Replaces \eqref and \ref inside TeX with the resolved numbers. Returns the unknown labels. */
export function substituteRefs(tex: string, lookup: (label: string) => RefTarget | undefined): { tex: string; missing: string[] } {
  const missing: string[] = [];
  const out = tex.replace(REF_RE, (whole, cmd: string, name: string, offset: number) => {
    if (isEscapedAt(tex, offset)) return whole;
    const label = name.trim();
    const target = lookup(label);
    const eq = cmd === 'eqref';
    if (!target) {
      missing.push(label);
      return eq ? '{\\color{red}\\text{(?)}}' : '{\\color{red}\\text{?}}';
    }
    return `\\text{${referenceText(target.number, eq, target.starTag)}}`;
  });
  return { tex: out, missing };
}

/** Matches text-mode references written outside math: `veja \eqref{eq:x}`. */
export const TEXT_REF_RE = /\\(eqref|ref|autoref|cref|Cref)\{([^{}]+)\}/g;
/** A formula that is only a reference: `$\eqref{eq:x}$`. */
export const ONLY_REF_RE = /^\s*\\(eqref|ref)\s*\{([^{}]+)\}\s*$/;
/** A formula that is only a label: `$\label{thm:x}$`. */
export const ONLY_LABEL_RE = /^\s*\\label\s*\{([^{}]+)\}\s*$/;

/* ------------------------------------------------------------------------------------------ */
/* Document-level macro definitions                                                            */
/* ------------------------------------------------------------------------------------------ */

/** Reads a balanced `{...}` group starting at `i` (which must be `{`). */
function readGroup(s: string, i: number): number {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') {
      j++;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return j + 1;
    }
  }
  return -1;
}

function skipSpaces(s: string, i: number): number {
  while (i < s.length && /\s/.test(s[i])) i++;
  return i;
}

/** Reads `{...}` or a single control sequence `\name`. */
function readArg(s: string, i: number): number {
  i = skipSpaces(s, i);
  if (s[i] === '{') return readGroup(s, i);
  if (s[i] === '\\') {
    const m = /^\\([a-zA-Z]+|.)/.exec(s.slice(i));
    return m ? i + m[0].length : -1;
  }
  return -1;
}

function readOptional(s: string, i: number): number {
  const j = skipSpaces(s, i);
  if (s[j] !== '[') return i;
  const close = s.indexOf(']', j);
  return close < 0 ? i : close + 1;
}

const DEFINITION_RE = /\\(newcommand|renewcommand|providecommand|DeclareMathOperator|newenvironment|renewenvironment|def|let)(\*?)/g;

export interface ExtractedDefinitions {
  definitions: string[];
  /** The TeX with the definitions removed. */
  rest: string;
}

/** Extracts \newcommand-like definitions from a formula. */
export function extractDefinitions(tex: string): ExtractedDefinitions {
  const definitions: string[] = [];
  let rest = '';
  let last = 0;
  DEFINITION_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = DEFINITION_RE.exec(tex))) {
    if (isEscapedAt(tex, m.index)) continue;
    // Make sure the command name ends here (\define is not \def).
    if (/[a-zA-Z]/.test(tex[m.index + m[0].length] ?? '') && m[2] === '') continue;
    const start = m.index;
    let i = m.index + m[0].length;
    const cmd = m[1];
    if (cmd === 'def') {
      const name = /^\s*\\[a-zA-Z]+/.exec(tex.slice(i));
      if (!name) continue;
      i += name[0].length;
      const params = /^[^{]*/.exec(tex.slice(i));
      i += params ? params[0].length : 0;
      if (tex[i] !== '{') continue;
      i = readGroup(tex, i);
    } else if (cmd === 'let') {
      const let_ = /^\s*\\[a-zA-Z]+\s*=?\s*(\\[a-zA-Z]+|.)/.exec(tex.slice(i));
      if (!let_) continue;
      i += let_[0].length;
    } else if (cmd === 'newenvironment' || cmd === 'renewenvironment') {
      i = readArg(tex, i);
      if (i < 0) continue;
      i = readOptional(tex, i);
      i = readOptional(tex, i);
      i = readArg(tex, i);
      if (i < 0) continue;
      i = readArg(tex, i);
    } else if (cmd === 'DeclareMathOperator') {
      i = readArg(tex, i);
      if (i < 0) continue;
      i = readArg(tex, i);
    } else {
      i = readArg(tex, i);
      if (i < 0) continue;
      i = readOptional(tex, i);
      i = readOptional(tex, i);
      i = readArg(tex, i);
    }
    if (i < 0) continue;
    definitions.push(normalizeDefinition(tex.slice(start, i)));
    rest += tex.slice(last, start);
    last = i;
    DEFINITION_RE.lastIndex = i;
  }
  rest += tex.slice(last);
  return { definitions, rest };
}

/** MathJax lacks \DeclareMathOperator and \providecommand: rewrite them as \newcommand. */
function normalizeDefinition(def: string): string {
  const op = /^\\DeclareMathOperator(\*?)\s*(\{\s*\\[a-zA-Z]+\s*\}|\\[a-zA-Z]+)\s*\{([\s\S]*)\}$/.exec(def);
  if (op) {
    const name = op[2].replace(/[{}\s]/g, '');
    return `\\newcommand{${name}}{\\operatorname${op[1]}{${op[3]}}}`;
  }
  return def.replace(/^\\providecommand/, '\\newcommand').replace(/^\\renewcommand/, '\\newcommand');
}

/* ------------------------------------------------------------------------------------------ */
/* macros.tex                                                                                  */
/* ------------------------------------------------------------------------------------------ */

export interface ParsedMacrosFile {
  macros: MacroMap;
  environments: Record<string, [string, string] | [string, string, number]>;
}

/** Parses a macros.tex file into MathJax `macros` (and `environments`) configuration. */
export function parseMacrosFile(text: string): ParsedMacrosFile {
  const clean = text.replace(/(^|[^\\])%.*$/gm, '$1');
  const { definitions } = extractDefinitions(clean);
  const macros: MacroMap = {};
  const environments: ParsedMacrosFile['environments'] = {};
  for (const def of definitions) {
    const nc = /^\\newcommand\*?\s*(?:\{\s*\\([a-zA-Z]+)\s*\}|\\([a-zA-Z]+))\s*(?:\[(\d)\])?\s*(?:\[([^\]]*)\])?\s*\{([\s\S]*)\}$/.exec(def);
    if (nc) {
      const name = nc[1] ?? nc[2];
      const n = nc[3] ? parseInt(nc[3], 10) : 0;
      const body = nc[5];
      let value: MacroDefinition = body;
      if (n > 0) value = nc[4] !== undefined ? [body, n, nc[4]] : [body, n];
      macros[name] = value;
      continue;
    }
    const d = /^\\def\s*\\([a-zA-Z]+)\s*((?:#\d)*)\s*\{([\s\S]*)\}$/.exec(def);
    if (d) {
      const n = d[2] ? d[2].length / 2 : 0;
      macros[d[1]] = n > 0 ? [d[3], n] : d[3];
      continue;
    }
    const env = /^\\(?:re)?newenvironment\s*\{([^{}]+)\}\s*(?:\[(\d)\])?\s*\{([\s\S]*?)\}\s*\{([\s\S]*)\}$/.exec(def);
    if (env) {
      environments[env[1]] = env[2] ? [env[3], env[4], parseInt(env[2], 10)] : [env[3], env[4]];
    }
  }
  return { macros, environments };
}
