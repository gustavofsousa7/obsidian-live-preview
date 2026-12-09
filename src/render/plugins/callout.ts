/**
 * Turns Obsidian callout blockquotes (`> [!type] Title`) into `callout` nodes, and the
 * theorem-like types (`[!teorema]`, `[!proof]`, ...) into `theorem` nodes composed like amsthm.
 */
import type { BlockContent, Blockquote, Data, DefinitionContent, Paragraph, Parent, PhrasingContent, Root, RootContent } from 'mdast';
import type { Position } from 'unist';

export type TheoremStyleKind = 'plain' | 'definition' | 'remark' | 'proof';

export interface TheoremKindInfo {
  key: string;
  label: string;
  style: TheoremStyleKind;
  /** Counter group in "shared" numbering; null = never numbered. */
  group: string | null;
}

export const THEOREM_KINDS: Record<string, TheoremKindInfo> = {
  teorema: { key: 'teorema', label: 'Teorema', style: 'plain', group: 'theorem' },
  lema: { key: 'lema', label: 'Lema', style: 'plain', group: 'theorem' },
  proposicao: { key: 'proposicao', label: 'Proposição', style: 'plain', group: 'theorem' },
  corolario: { key: 'corolario', label: 'Corolário', style: 'plain', group: 'theorem' },
  conjectura: { key: 'conjectura', label: 'Conjectura', style: 'plain', group: 'theorem' },
  definicao: { key: 'definicao', label: 'Definição', style: 'definition', group: 'definition' },
  exemplo: { key: 'exemplo', label: 'Exemplo', style: 'definition', group: 'example' },
  observacao: { key: 'observacao', label: 'Observação', style: 'remark', group: 'remark' },
  exercicio: { key: 'exercicio', label: 'Exercício', style: 'definition', group: 'exercise' },
  demonstracao: { key: 'demonstracao', label: 'Demonstração', style: 'proof', group: null },
  solucao: { key: 'solucao', label: 'Solução', style: 'proof', group: null }
};

const THEOREM_ALIASES: Record<string, string> = {
  theorem: 'teorema',
  lemma: 'lema',
  proposition: 'proposicao',
  corollary: 'corolario',
  conjecture: 'conjectura',
  definition: 'definicao',
  example: 'exemplo',
  remark: 'observacao',
  exercise: 'exercicio',
  proof: 'demonstracao',
  solution: 'solucao'
};

const CALLOUT_ALIASES: Record<string, string> = {
  summary: 'abstract',
  tldr: 'abstract',
  hint: 'tip',
  important: 'tip',
  check: 'success',
  done: 'success',
  help: 'question',
  faq: 'question',
  caution: 'warning',
  attention: 'warning',
  fail: 'failure',
  missing: 'failure',
  error: 'danger',
  cite: 'quote'
};

export const CALLOUT_TITLES: Record<string, string> = {
  note: 'Nota',
  abstract: 'Resumo',
  info: 'Informação',
  todo: 'A fazer',
  tip: 'Dica',
  success: 'Sucesso',
  question: 'Pergunta',
  warning: 'Atenção',
  failure: 'Falha',
  danger: 'Perigo',
  bug: 'Bug',
  example: 'Exemplo',
  quote: 'Citação'
};

export const KNOWN_CALLOUTS = new Set(Object.keys(CALLOUT_TITLES));

/** Inline title of a callout or theorem, kept out of `children` but walked like a parent. */
export interface TitleNode extends Parent {
  type: 'calloutTitle';
  children: PhrasingContent[];
}

export interface CalloutNode extends Parent {
  type: 'callout';
  /** Canonical type used for styling (unknown types become "note"). */
  calloutType: string;
  /** Type exactly as written. */
  rawType: string;
  fold: '' | '+' | '-';
  title: TitleNode;
  children: (BlockContent | DefinitionContent)[];
  position?: Position;
}

export interface TheoremNode extends Parent {
  type: 'theorem';
  kind: TheoremKindInfo;
  title: TitleNode;
  children: (BlockContent | DefinitionContent)[];
  position?: Position;
  data?: Data & { number?: string; labels?: string[]; anchor?: string };
}

declare module 'mdast' {
  interface RootContentMap {
    callout: CalloutNode;
    theorem: TheoremNode;
  }
  interface BlockContentMap {
    callout: CalloutNode;
    theorem: TheoremNode;
  }
}

export function normalizeKey(raw: string): string {
  return raw.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

export function theoremKind(raw: string): TheoremKindInfo | undefined {
  const key = normalizeKey(raw);
  return THEOREM_KINDS[key] ?? THEOREM_KINDS[THEOREM_ALIASES[key] ?? ''];
}

export function canonicalCallout(raw: string): string {
  const key = normalizeKey(raw);
  const canonical = CALLOUT_ALIASES[key] ?? key;
  return KNOWN_CALLOUTS.has(canonical) ? canonical : 'note';
}

export function calloutDefaultTitle(raw: string): string {
  const key = normalizeKey(raw);
  const canonical = CALLOUT_ALIASES[key] ?? key;
  if (CALLOUT_TITLES[canonical]) return CALLOUT_TITLES[canonical];
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

const MARKER_RE = /^\[!([^\]\s]+)\]([+-]?)[ \t]*/;

/** Splits inline content at the first line ending (soft line ending or hard break). */
function splitFirstLine(children: PhrasingContent[]): { first: PhrasingContent[]; rest: PhrasingContent[] } {
  const first: PhrasingContent[] = [];
  const rest: PhrasingContent[] = [];
  let inRest = false;
  for (const child of children) {
    if (inRest) {
      rest.push(child);
      continue;
    }
    if (child.type === 'text') {
      const nl = child.value.search(/\r?\n/);
      if (nl >= 0) {
        const before = child.value.slice(0, nl);
        const after = child.value.slice(nl).replace(/^\r?\n/, '');
        if (before) first.push({ type: 'text', value: before });
        if (after) rest.push({ type: 'text', value: after });
        inRest = true;
        continue;
      }
    } else if (child.type === 'break') {
      inRest = true;
      continue;
    }
    first.push(child);
  }
  return { first, rest };
}

function trimPhrasing(nodes: PhrasingContent[]): PhrasingContent[] {
  const out = nodes.slice();
  const head = out[0];
  if (head && head.type === 'text') {
    const v = head.value.replace(/^\s+/, '');
    if (v) out[0] = { ...head, value: v };
    else out.shift();
  }
  const tail = out[out.length - 1];
  if (tail && tail.type === 'text') {
    const v = tail.value.replace(/\s+$/, '');
    if (v) out[out.length - 1] = { ...tail, value: v };
    else out.pop();
  }
  return out;
}

export interface CalloutOptions {
  callouts: boolean;
  theorems: boolean;
}

function convert(bq: Blockquote, options: CalloutOptions): CalloutNode | TheoremNode | null {
  const firstChild = bq.children[0];
  if (!firstChild || firstChild.type !== 'paragraph') return null;
  const head = firstChild.children[0];
  if (!head || head.type !== 'text') return null;
  const m = MARKER_RE.exec(head.value);
  if (!m) return null;
  const rawType = m[1];
  const fold = m[2] as '' | '+' | '-';
  const kind = options.theorems ? theoremKind(rawType) : undefined;
  if (!kind && !options.callouts) return null;

  const remainder = head.value.slice(m[0].length);
  const inline: PhrasingContent[] = [];
  if (remainder) inline.push({ ...head, value: remainder });
  inline.push(...firstChild.children.slice(1));
  const { first, rest } = splitFirstLine(inline);
  const title = trimPhrasing(first);
  const body: (BlockContent | DefinitionContent)[] = [];
  const restTrimmed = trimPhrasing(rest);
  if (restTrimmed.length > 0) {
    const para: Paragraph = { type: 'paragraph', children: restTrimmed };
    if (firstChild.position) {
      para.position = {
        start: { line: firstChild.position.start.line + 1, column: 1 },
        end: firstChild.position.end
      };
    }
    body.push(para);
  }
  body.push(...(bq.children.slice(1) as (BlockContent | DefinitionContent)[]));

  if (kind) {
    return { type: 'theorem', kind, title: { type: 'calloutTitle', children: title }, children: body, position: bq.position, data: {} };
  }
  return {
    type: 'callout',
    calloutType: canonicalCallout(rawType),
    rawType,
    fold,
    title: {
      type: 'calloutTitle',
      children: title.length > 0 ? title : [{ type: 'text', value: calloutDefaultTitle(rawType) }]
    },
    children: body,
    position: bq.position
  };
}

/** Post-order walk so nested callouts are converted before their parents. */
export function transformCallouts(tree: Root, options: CalloutOptions): void {
  if (!options.callouts && !options.theorems) return;
  const walk = (parent: Parent): void => {
    for (let i = 0; i < parent.children.length; i++) {
      const child = parent.children[i] as RootContent;
      if ('children' in child && Array.isArray((child as Parent).children)) walk(child as Parent);
      if (child.type === 'blockquote') {
        const replacement = convert(child, options);
        if (replacement) (parent.children as RootContent[])[i] = replacement;
      }
    }
  };
  walk(tree);
}
