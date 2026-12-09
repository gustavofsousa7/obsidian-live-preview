/**
 * Wikilink resolution, Obsidian style: `[[nota]]` matches any `nota.md` in the workspace by file
 * name (case-insensitive); `[[pasta/nota]]` matches by path suffix; ties go to the shortest path.
 * Paths are workspace-relative and use `/`.
 */

const NOTE_EXT = /\.(md|markdown)$/i;
const KNOWN_EXT = /\.[a-z0-9]{1,5}$/i;

function stripExt(p: string): string {
  return p.replace(NOTE_EXT, '');
}

function dirname(p: string): string {
  const i = p.lastIndexOf('/');
  return i < 0 ? '' : p.slice(0, i);
}

/** Joins and normalizes `a/b/../c` style paths. */
export function joinPath(base: string, rel: string): string {
  const parts = (base ? base.split('/') : []).concat(rel.split('/'));
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

function rank(a: string, b: string): number {
  const da = a.split('/').length;
  const db = b.split('/').length;
  if (da !== db) return da - db;
  if (a.length !== b.length) return a.length - b.length;
  return a.localeCompare(b);
}

/**
 * Resolves a wikilink target (without `#anchor`) against the list of workspace files.
 * Returns the matching relative path or null.
 */
export function resolveWikiTarget(target: string, files: readonly string[], fromPath?: string): string | null {
  let t = target.trim().replace(/\\/g, '/');
  if (!t) return fromPath ?? null;
  t = t.replace(/^\.\//, '').replace(/^\/+/, '');
  const lowerFiles = files.map((f) => f.toLowerCase());
  const noteWithExt = NOTE_EXT.test(t);
  const maybeAsset = KNOWN_EXT.test(t) && !noteWithExt;

  // Relative to the current note (../pasta/nota).
  if (fromPath && (target.startsWith('./') || target.startsWith('../'))) {
    const rel = joinPath(dirname(fromPath), t).toLowerCase();
    const candidates = noteWithExt ? [rel] : [rel, rel + '.md', rel + '.markdown'];
    for (const c of candidates) {
      const i = lowerFiles.indexOf(c);
      if (i >= 0) return files[i];
    }
  }

  const collect = (asset: boolean): string[] => {
    const wanted = (asset ? t : stripExt(t)).toLowerCase();
    const found: string[] = [];
    files.forEach((file, i) => {
      const lf = lowerFiles[i];
      const comparable = asset ? lf : NOTE_EXT.test(lf) ? stripExt(lf) : null;
      if (comparable === null) return;
      if (comparable === wanted || comparable.endsWith('/' + wanted)) found.push(file);
    });
    return found;
  };
  let matches = maybeAsset ? collect(true) : [];
  // "Aula 1.2" looks like it has an extension but is a note name.
  if (matches.length === 0) matches = collect(false);
  if (matches.length === 0) return null;
  if (matches.length === 1) return matches[0];

  // Ties: the shortest path wins (fewest folders, then fewest characters).
  return matches.sort(rank)[0];
}

/** Headings of a Markdown text, for completion after `[[nota#`. */
export function extractHeadings(text: string): { level: number; text: string; line: number }[] {
  const out: { level: number; text: string; line: number }[] = [];
  const lines = text.split(/\r?\n/);
  let fence: string | null = null;
  lines.forEach((line, i) => {
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (f) {
      if (fence === null) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
      return;
    }
    if (fence !== null) return;
    const h = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) out.push({ level: h[1].length, text: h[2], line: i });
  });
  return out;
}

/** Line of a heading (by text) or block id (`^id`) inside a note, or -1. */
export function findAnchorLine(text: string, anchor: string): number {
  if (!anchor) return -1;
  const lines = text.split(/\r?\n/);
  if (anchor.startsWith('^')) {
    const id = anchor.slice(1).trim();
    if (!/^[A-Za-z0-9-]+$/.test(id)) return -1;
    const re = new RegExp(`(?:^|\\s)\\^${id.replace(/-/g, '\\-')}\\s*$`);
    return lines.findIndex((l) => re.test(l));
  }
  const wanted = (anchor.split('#').pop() ?? anchor).trim().toLowerCase().replace(/\s+/g, ' ');
  const h = extractHeadings(text).find((x) => x.text.trim().toLowerCase().replace(/\s+/g, ' ') === wanted);
  return h ? h.line : -1;
}
