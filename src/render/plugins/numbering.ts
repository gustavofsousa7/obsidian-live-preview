/**
 * Global document pass: section numbers, equation numbers (one \tag per numbered row),
 * theorem numbers, labels, references and their diagnostics. Purely visual: the source text is
 * never modified.
 */
import type { Heading, Root, RootContent } from 'mdast';
import GithubSlugger from 'github-slugger';
import { toString } from 'mdast-util-to-string';
import {
  analyzeDisplay,
  extractDefinitions,
  ONLY_LABEL_RE,
  ONLY_REF_RE,
  referenceText,
  rowIsNumbered,
  substituteRefs,
  TEXT_REF_RE
} from '../equations';
import type { Diagnostic, HeadingInfo, LabelInfo, NumberingMode, TheoremNumbering } from '../types';
import type { InlineMathNode, MathNode } from '../syntax/obsidian';
import type { TheoremNode } from './callout';
import { splitText, walkParents, type AnyNode } from './inline';

export interface RefNode {
  type: 'ref';
  label: string;
  eqref: boolean;
  text: string;
  anchor?: string;
  missing: boolean;
  position?: import('unist').Position;
}

declare module 'mdast' {
  interface PhrasingContentMap {
    ref: RefNode;
  }
  interface RootContentMap {
    ref: RefNode;
  }
}

export interface NumberingOptions {
  numbering: NumberingMode;
  numberBySection: boolean;
  numberSections: boolean;
  theoremNumbering: TheoremNumbering;
  /** Title from the frontmatter; when absent the first `#` heading becomes the title. */
  frontmatterTitle?: string;
}

interface LabelEntry extends LabelInfo {
  starTag?: boolean;
}

export interface NumberingResult {
  labels: Map<string, LabelEntry>;
  diagnostics: Diagnostic[];
  toc: HeadingInfo[];
  /** Document-level \newcommand definitions found in formulas, in order. */
  preamble: string;
  /** Heading node used as the document title, if any. */
  titleHeading?: Heading;
  /** Depth of the headings treated as top-level sections (0 if none). */
  sectionDepth: number;
  /** Indexes into root.children where each top-level section starts. */
  sectionStarts: { index: number; title: string; line: number }[];
}

export function anchorId(prefix: string, label: string): string {
  return prefix + '-' + label.replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').toLowerCase();
}

/** Finds `needle` in the source lines of a node range to report an exact diagnostic location. */
function locate(lines: string[], startLine: number, endLine: number, needle: string): { line: number; column: number } {
  for (let l = Math.max(0, startLine); l <= Math.min(lines.length - 1, endLine); l++) {
    const col = lines[l].indexOf(needle);
    if (col >= 0) return { line: l, column: col };
  }
  return { line: Math.max(0, startLine), column: 0 };
}

export function applyNumbering(tree: Root, sourceLines: string[], options: NumberingOptions): NumberingResult {
  const labels = new Map<string, LabelEntry>();
  const diagnostics: Diagnostic[] = [];
  const toc: HeadingInfo[] = [];
  const definitions: string[] = [];
  const slugger = new GithubSlugger();
  const usedAnchors = new Set<string>();

  const uniqueAnchor = (base: string): string => {
    let id = base;
    let n = 1;
    while (usedAnchors.has(id)) id = `${base}-${++n}`;
    usedAnchors.add(id);
    return id;
  };

  const nodeLines = (node: { position?: import('unist').Position }): [number, number] => {
    const s = (node.position?.start.line ?? 1) - 1;
    const e = (node.position?.end.line ?? node.position?.start.line ?? 1) - 1;
    return [s, e];
  };

  const register = (entry: LabelEntry, node: { position?: import('unist').Position }): void => {
    const existing = labels.get(entry.label);
    if (existing) {
      const [s, e] = nodeLines(node);
      const at = locate(sourceLines, s, e, `\\label{${entry.label}}`);
      diagnostics.push({
        line: at.line,
        column: at.column,
        endColumn: at.column + entry.label.length + 8,
        message: `Rótulo duplicado: "${entry.label}" já foi definido na linha ${existing.line + 1}.`,
        severity: 'warning'
      });
      return;
    }
    labels.set(entry.label, entry);
  };

  /* -- title and section depth ------------------------------------------------------------ */
  const topHeadings = tree.children.filter((c): c is Heading => c.type === 'heading');
  let titleHeading: Heading | undefined;
  if (!options.frontmatterTitle) {
    const firstHeading = topHeadings[0];
    if (firstHeading && firstHeading.depth === 1) titleHeading = firstHeading;
  }
  const sectionHeadings = topHeadings.filter((h) => h !== titleHeading);
  const sectionDepth = sectionHeadings.length > 0 ? Math.min(...sectionHeadings.map((h) => h.depth)) : 0;

  /* -- counters --------------------------------------------------------------------------- */
  const sectionCounters = [0, 0, 0, 0, 0, 0, 0];
  let equationCounter = 0;
  const theoremCounters = new Map<string, number>();
  let currentSectionNumber = '';
  let currentSectionTitle = '';
  const sectionStarts: NumberingResult['sectionStarts'] = [];

  const sectionPrefix = (): string => (sectionCounters[1] > 0 ? `${sectionCounters[1]}.` : '');

  const handleHeading = (heading: Heading, index: number): void => {
    const text = toString(heading).trim();
    const data = (heading.data ??= {}) as any;
    if (heading === titleHeading) {
      data.isTitle = true;
      data.anchor = uniqueAnchor(slugger.slug(text) || 'titulo');
      return;
    }
    const rel = heading.depth - sectionDepth + 1;
    let number: string | undefined;
    if (rel >= 1) {
      sectionCounters[rel]++;
      for (let k = rel + 1; k < sectionCounters.length; k++) sectionCounters[k] = 0;
      if (rel === 1) {
        if (options.numberBySection) equationCounter = 0;
        if (options.theoremNumbering === 'bySection') theoremCounters.clear();
        sectionStarts.push({ index, title: text, line: (heading.position?.start.line ?? 1) - 1 });
      }
      if (options.numberSections && rel <= 3) number = sectionCounters.slice(1, rel + 1).join('.');
    }
    data.relLevel = Math.max(1, rel);
    data.number = number;
    data.anchor = uniqueAnchor(slugger.slug(text) || 'secao');
    if (rel === 1) {
      currentSectionNumber = number ?? String(sectionCounters[1]);
      currentSectionTitle = text;
    }
    toc.push({ level: Math.max(1, rel), text, line: (heading.position?.start.line ?? 1) - 1, anchor: data.anchor, number });
  };

  /* -- labels written in text (\label{...}) ------------------------------------------------- */
  /** After removing a label: drop empty texts and the line breaks it leaves at the edges. */
  const tidyAfterLabel = (parent: AnyNode): void => {
    const out: AnyNode[] = [];
    for (const c of parent.children ?? []) {
      if (c.type === 'text' && c.value === '') continue;
      if (c.type === 'break') {
        const prev = out[out.length - 1];
        if (!prev || prev.type === 'break') continue;
      }
      out.push(c);
    }
    while (out.length > 0 && out[out.length - 1].type === 'break') out.pop();
    const first = out[0];
    if (first && first.type === 'text') first.value = (first.value ?? '').replace(/^\s+/, '');
    const last = out[out.length - 1];
    if (last && last.type === 'text') last.value = (last.value ?? '').replace(/\s+$/, '');
    parent.children = out.filter((c) => !(c.type === 'text' && c.value === ''));
  };

  const stripTextLabels = (node: AnyNode, owner: (label: string) => void): void => {
    const emptied: AnyNode[] = [];
    walkParents(node, (parent) => {
      if (parent !== node && (parent.type === 'theorem')) return 'skip';
      if (!parent.children) return;
      let changed = false;
      for (const child of parent.children) {
        if (child.type === 'text' && child.value?.includes('\\label')) {
          child.value = child.value.replace(/[ \t]*\\label\{([^{}]+)\}[ \t]*/g, (_m: string, name: string) => {
            owner(name.trim());
            changed = true;
            return '';
          });
        }
      }
      parent.children = parent.children.filter((child) => {
        if (child.type === 'inlineMath') {
          const m = ONLY_LABEL_RE.exec(child.value ?? '');
          if (m) {
            owner(m[1].trim());
            changed = true;
            return false;
          }
        }
        return true;
      });
      if (changed) {
        tidyAfterLabel(parent);
        if (parent.type === 'paragraph' && parent.children.length === 0) emptied.push(parent);
      }
    });
    if (emptied.length === 0) return;
    // A paragraph that held only labels disappears (it would leave an empty line). At the top
    // level it becomes an empty html node, so that root indexes stay valid.
    const gone = new Set(emptied);
    walkParents(node, (parent) => {
      if (parent.children) parent.children = parent.children.filter((c) => !gone.has(c));
    });
    if (gone.has(node)) {
      node.type = 'html';
      node.value = '';
      delete node.children;
    }
  };

  /* -- display math -------------------------------------------------------------------------- */
  const handleDisplay = (node: MathNode | InlineMathNode): void => {
    const extracted = extractDefinitions(node.value);
    definitions.push(...extracted.definitions);
    const data = (node.data ??= {}) as any;
    if (extracted.definitions.length > 0 && extracted.rest.trim() === '') {
      data.definitionsOnly = true;
      data.tex = '';
      return;
    }
    const analysis = analyzeDisplay(extracted.rest);
    const [s] = nodeLines(node);
    const anchors: string[] = [];
    for (const row of analysis.rows) {
      if (rowIsNumbered(row, analysis, options.numbering)) {
        equationCounter++;
        row.number = (options.numberBySection ? sectionPrefix() : '') + equationCounter;
      }
      for (const label of row.labels) {
        const anchor = anchors[0] ?? uniqueAnchor(anchorId('eq', label));
        if (anchors.length === 0) anchors.push(anchor);
        const number = row.number ?? row.userTag;
        if (number === undefined) {
          const [ls, le] = nodeLines(node);
          const at = locate(sourceLines, ls, le, `\\label{${label}}`);
          diagnostics.push({
            line: at.line,
            column: at.column,
            endColumn: at.column + label.length + 8,
            message: `O rótulo "${label}" está em uma equação sem número (\\notag ou modo de numeração).`,
            severity: 'info'
          });
          continue;
        }
        register(
          {
            label,
            kind: 'equation',
            number,
            starTag: row.number === undefined && row.userTagStar,
            line: s,
            excerpt: row.tex.trim().slice(0, 80),
            anchor
          },
          node
        );
      }
    }
    data.tex = analysis.build();
    data.anchor = anchors[0];
  };

  /* -- theorems --------------------------------------------------------------------------- */
  const handleTheorem = (node: TheoremNode): void => {
    const data = (node.data ??= {});
    const kind = node.kind;
    if (kind.group !== null) {
      const key = options.theoremNumbering === 'separate' ? kind.key : kind.group;
      const n = (theoremCounters.get(key) ?? 0) + 1;
      theoremCounters.set(key, n);
      data.number = (options.theoremNumbering === 'bySection' ? sectionPrefix() : '') + n;
    }
    const [s] = nodeLines(node);
    const found: string[] = [];
    stripTextLabels(node.title as unknown as AnyNode, (l) => found.push(l));
    stripTextLabels(node as unknown as AnyNode, (l) => found.push(l));
    data.labels = found;
    if (found.length > 0) data.anchor = uniqueAnchor(anchorId('thm', found[0]));
    for (const label of found) {
      if (data.number === undefined) continue;
      register(
        { label, kind: 'theorem', number: data.number, line: s, excerpt: `${kind.label} ${data.number}`, anchor: data.anchor! },
        node
      );
    }
  };

  /* -- document-order traversal ---------------------------------------------------------------- */
  const visit = (node: AnyNode): void => {
    switch (node.type) {
      case 'math':
        handleDisplay(node as unknown as MathNode);
        return;
      case 'inlineMath': {
        const im = node as unknown as InlineMathNode;
        if (im.data?.double) handleDisplay(im);
        else {
          const extracted = extractDefinitions(im.value);
          definitions.push(...extracted.definitions);
          const data = (im.data ??= {}) as any;
          data.tex = extracted.rest.replace(/\\label\s*\{[^{}]*\}/g, '');
          if (extracted.definitions.length > 0 && extracted.rest.trim() === '') data.definitionsOnly = true;
        }
        return;
      }
      case 'theorem':
        handleTheorem(node as unknown as TheoremNode);
        if (node.title) visit(node.title);
        break;
      case 'callout':
        if (node.title) visit(node.title);
        break;
      default:
        break;
    }
    if (node.children) for (const child of node.children) visit(child);
  };

  tree.children.forEach((child: RootContent, index) => {
    if (child.type === 'heading') {
      handleHeading(child, index);
      const owner = (label: string) =>
        register(
          {
            label,
            kind: 'section',
            number: ((child.data as any)?.number as string | undefined) ?? toString(child).trim(),
            line: (child.position?.start.line ?? 1) - 1,
            excerpt: toString(child).trim().slice(0, 80),
            anchor: (child.data as any).anchor
          },
          child
        );
      stripTextLabels(child as unknown as AnyNode, owner);
    }
    visit(child as unknown as AnyNode);
    if (child.type !== 'heading') {
      // Stray \label{} in plain text refers to the current section, as in LaTeX.
      stripTextLabels(child as unknown as AnyNode, (label) =>
        register(
          {
            label,
            kind: 'section',
            number: currentSectionNumber || currentSectionTitle || '?',
            line: (child.position?.start.line ?? 1) - 1,
            excerpt: currentSectionTitle,
            anchor: ''
          },
          child
        )
      );
    }
  });

  /* -- references ------------------------------------------------------------------------------- */
  const lookup = (label: string) => {
    const entry = labels.get(label);
    return entry ? { number: entry.number, starTag: entry.starTag } : undefined;
  };

  const reportMissing = (label: string, node: { position?: import('unist').Position }, command: string): void => {
    const [s, e] = nodeLines(node);
    const at = locate(sourceLines, s, e, `{${label}}`);
    diagnostics.push({
      line: at.line,
      column: Math.max(0, at.column - command.length - 1),
      endColumn: at.column + label.length + 2,
      message: `Referência a rótulo inexistente: "${label}".`,
      severity: 'warning'
    });
  };

  const makeRef = (cmd: string, label: string, position?: import('unist').Position): RefNode => {
    const entry = labels.get(label);
    const eqref = cmd === 'eqref';
    if (!entry) {
      return { type: 'ref', label, eqref, text: eqref ? '(?)' : '?', missing: true, position };
    }
    return {
      type: 'ref',
      label,
      eqref,
      text: referenceText(entry.number, eqref && entry.kind === 'equation', entry.starTag),
      anchor: entry.anchor,
      missing: false,
      position
    };
  };

  walkParents(tree as unknown as AnyNode, (parent) => {
    if (!parent.children) return;
    // Text references.
    if (parent.children.some((c) => c.type === 'text' && c.value?.includes('ref{'))) {
      splitText(parent, TEXT_REF_RE, (m) => {
        const ref = makeRef(m[1], m[2].trim(), parent.position);
        if (ref.missing) reportMissing(ref.label, parent, m[1]);
        return { node: ref as unknown as AnyNode, start: m.index, end: m.index + m[0].length };
      });
    }
    // Formulas that are only a reference become links.
    parent.children = parent.children.map((child) => {
      if (child.type === 'inlineMath' && !(child.data as any)?.double) {
        const m = ONLY_REF_RE.exec(child.value ?? '');
        if (m) {
          const ref = makeRef(m[1], m[2].trim(), child.position);
          if (ref.missing) reportMissing(ref.label, child, m[1]);
          return ref as unknown as AnyNode;
        }
      }
      return child;
    });
    for (const child of parent.children) {
      if ((child.type === 'math' || child.type === 'inlineMath') && child.data?.tex) {
        const { tex, missing } = substituteRefs(child.data.tex, lookup);
        child.data.tex = tex;
        for (const label of missing) reportMissing(label, child, 'ref');
      }
    }
  });

  return {
    labels,
    diagnostics,
    toc,
    preamble: definitions.join('\n'),
    titleHeading,
    sectionDepth,
    sectionStarts
  };
}
