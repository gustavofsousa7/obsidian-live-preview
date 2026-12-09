/**
 * mdast transforms for inline Obsidian syntax that is safe to handle after parsing:
 * `==highlight==`, `#tags`, Obsidian line breaks, `^block-ids` and note embeds that must be
 * lifted out of paragraphs.
 */
import type { Paragraph, Parent, PhrasingContent, Root, RootContent } from 'mdast';
import type { Position } from 'unist';
import type { WikiLinkNode } from '../syntax/obsidian';

export interface AnyNode {
  type: string;
  children?: AnyNode[];
  value?: string;
  position?: Position;
  data?: Record<string, any>;
  [key: string]: any;
}

export interface HighlightNode extends Parent {
  type: 'highlight';
  children: PhrasingContent[];
}

export interface TagNode {
  type: 'obsidianTag';
  value: string;
  position?: Position;
}

export interface EmbedBlockNode {
  type: 'embedBlock';
  link: WikiLinkNode;
  position?: Position;
  data?: Record<string, any>;
}

declare module 'mdast' {
  interface PhrasingContentMap {
    highlight: HighlightNode;
    obsidianTag: TagNode;
  }
  interface RootContentMap {
    highlight: HighlightNode;
    obsidianTag: TagNode;
    embedBlock: EmbedBlockNode;
  }
  interface BlockContentMap {
    embedBlock: EmbedBlockNode;
  }
}

/**
 * Pre-order traversal of every parent node, including callout/theorem titles. The callback
 * may replace `parent.children`; the new array is the one traversed afterwards.
 */
export function walkParents(
  node: AnyNode,
  fn: (parent: AnyNode, ancestors: AnyNode[]) => void | 'skip',
  ancestors: AnyNode[] = []
): void {
  if (fn(node, ancestors) === 'skip') return;
  ancestors.push(node);
  if ((node.type === 'callout' || node.type === 'theorem') && node.title) walkParents(node.title, fn, ancestors);
  const children = node.children;
  if (children) {
    for (const child of children) {
      if (child.children || child.title) walkParents(child, fn, ancestors);
    }
  }
  ancestors.pop();
}

/** Splits text children of `parent` around regex matches turned into nodes by `make`. */
export function splitText(
  parent: AnyNode,
  regex: RegExp,
  make: (match: RegExpExecArray) => { node: AnyNode; start: number; end: number } | null
): void {
  if (!parent.children) return;
  let changed = false;
  const out: AnyNode[] = [];
  for (const child of parent.children) {
    if (child.type !== 'text' || !child.value) {
      out.push(child);
      continue;
    }
    const value = child.value;
    let last = 0;
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(value))) {
      if (m[0].length === 0) {
        regex.lastIndex++;
        continue;
      }
      const made = make(m);
      if (!made) continue;
      if (made.start > last) out.push({ type: 'text', value: value.slice(last, made.start) });
      out.push(made.node);
      last = made.end;
      changed = true;
    }
    if (last === 0) out.push(child);
    else if (last < value.length) out.push({ type: 'text', value: value.slice(last) });
  }
  if (changed) parent.children = out;
}

const TAG_RE = /(^|[\s(,;])#([\p{L}\p{N}_\-/]+)/gu;

function splitTags(parent: AnyNode): void {
  splitText(parent, TAG_RE, (m) => {
    const tag = m[2].replace(/\/+$/, '');
    if (!tag || /^[\d_\-/]+$/.test(tag)) return null;
    const start = m.index + m[1].length;
    return { node: { type: 'obsidianTag', value: tag }, start, end: start + 1 + tag.length };
  });
}

const MARK = Symbol('highlight-marker');

/** Pairs `==` markers among the children of one parent and wraps what is between. */
function pairHighlights(parent: AnyNode): void {
  const children = parent.children;
  if (!children || !children.some((c) => c.type === 'text' && c.value?.includes('=='))) return;
  type Item = AnyNode | typeof MARK;
  const items: Item[] = [];
  for (const child of children) {
    if (child.type === 'text' && child.value!.includes('==')) {
      const parts = child.value!.split('==');
      parts.forEach((part, i) => {
        if (i > 0) items.push(MARK);
        if (part) items.push({ type: 'text', value: part });
      });
    } else items.push(child);
  }
  const isText = (item: Item | undefined): item is AnyNode => !!item && item !== MARK && item.type === 'text';
  const out: Item[] = [];
  let open = -1;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item !== MARK) {
      out.push(item);
      continue;
    }
    const next = items[i + 1];
    const prev = out[out.length - 1];
    const canOpen = next !== undefined && next !== MARK && !(isText(next) && /^\s/.test(next.value!));
    const canClose = open >= 0 && prev !== undefined && prev !== MARK && !(isText(prev) && /\s$/.test(prev.value!));
    if (canClose) {
      const inner = out.splice(open + 1) as AnyNode[];
      out.pop();
      out.push({ type: 'highlight', children: inner });
      open = -1;
    } else if (canOpen && open < 0) {
      open = out.length;
      out.push(MARK);
    } else {
      out.push({ type: 'text', value: '==' });
    }
  }
  // Merge adjacent text nodes, turning any unmatched marker back into text.
  const merged: AnyNode[] = [];
  for (const item of out) {
    const node: AnyNode = item === MARK ? { type: 'text', value: '==' } : item;
    const last = merged[merged.length - 1];
    if (node.type === 'text' && last && last.type === 'text' && !last.position && !node.position) {
      last.value += node.value!;
    } else merged.push(node);
  }
  parent.children = merged;
}

/** Obsidian treats a single line ending inside a paragraph as a line break. */
function splitLineBreaks(parent: AnyNode): void {
  if (!parent.children) return;
  if (!parent.children.some((c) => c.type === 'text' && /\r?\n/.test(c.value ?? ''))) return;
  const out: AnyNode[] = [];
  for (const child of parent.children) {
    if (child.type !== 'text' || !/\r?\n/.test(child.value ?? '')) {
      out.push(child);
      continue;
    }
    const parts = child.value!.split(/[ \t]*\r?\n[ \t]*/);
    parts.forEach((part, i) => {
      if (i > 0) out.push({ type: 'break' });
      if (part) out.push({ type: 'text', value: part });
    });
  }
  parent.children = out;
}

export interface InlineOptions {
  highlight: boolean;
  tags: boolean;
  lineBreaks: boolean;
}

const NO_TAGS_INSIDE = new Set(['link', 'linkReference', 'heading']);

export function transformInline(tree: Root, options: InlineOptions): void {
  walkParents(tree as AnyNode, (parent, ancestors) => {
    if (!parent.children || parent.children.length === 0) return;
    if (options.tags && !NO_TAGS_INSIDE.has(parent.type) && !ancestors.some((a) => NO_TAGS_INSIDE.has(a.type))) {
      splitTags(parent);
    }
    if (options.highlight) pairHighlights(parent);
    if (options.lineBreaks) splitLineBreaks(parent);
  });
}

/* ------------------------------------------------------------------------------------------ */
/* Block ids (^id)                                                                             */
/* ------------------------------------------------------------------------------------------ */

const BLOCK_ID_RE = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/;
const ONLY_BLOCK_ID_RE = /^\s*\^([A-Za-z0-9-]+)\s*$/;

function setBlockId(node: AnyNode, id: string): void {
  node.data ??= {};
  node.data.hProperties = { ...(node.data.hProperties ?? {}), dataBlockId: id };
  node.data.blockId = id;
}

/** Strips `^id` markers and records them on the block (or on the list item holding it). */
export function transformBlockIds(tree: Root): void {
  walkParents(tree as AnyNode, (parent) => {
    const children = parent.children;
    if (!children) return;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child.type !== 'paragraph' || !child.children?.length) continue;
      const last = child.children[child.children.length - 1];
      if (last.type !== 'text') continue;
      const only = child.children.length === 1 ? ONLY_BLOCK_ID_RE.exec(last.value!) : null;
      if (only && i > 0) {
        setBlockId(children[i - 1], only[1]);
        children.splice(i, 1);
        i--;
        continue;
      }
      const m = BLOCK_ID_RE.exec(last.value!);
      if (!m) continue;
      last.value = last.value!.slice(0, m.index).replace(/\s+$/, '');
      if (!last.value) child.children.pop();
      const target = parent.type === 'listItem' ? parent : child;
      setBlockId(target, m[1]);
    }
  });
}

/* ------------------------------------------------------------------------------------------ */
/* Note embeds as blocks                                                                       */
/* ------------------------------------------------------------------------------------------ */

const ASSET_EXT = /\.(png|jpe?g|gif|svg|webp|bmp|avif|ico|pdf|mp3|wav|ogg|m4a|mp4|webm|mov)$/i;

export function isAssetTarget(target: string): boolean {
  return ASSET_EXT.test(target);
}

/** Lifts `![[note]]` out of paragraphs so the embedded note is a block of its own. */
export function liftNoteEmbeds(tree: Root): void {
  walkParents(tree as AnyNode, (parent) => {
    const children = parent.children as RootContent[] | undefined;
    if (!children) return;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child.type !== 'paragraph') continue;
      const hasEmbed = child.children.some((c) => c.type === 'wikiLink' && c.embed && !isAssetTarget(c.target));
      if (!hasEmbed) continue;
      const replacement: RootContent[] = [];
      let current: PhrasingContent[] = [];
      const flush = () => {
        const trimmed = current.filter((c) => !(c.type === 'text' && !c.value.trim()) && c.type !== 'break');
        if (trimmed.length > 0) {
          const para: Paragraph = { type: 'paragraph', children: current };
          replacement.push(para);
        }
        current = [];
      };
      for (const inline of child.children) {
        if (inline.type === 'wikiLink' && inline.embed && !isAssetTarget(inline.target)) {
          flush();
          replacement.push({ type: 'embedBlock', link: inline, position: inline.position ?? child.position });
        } else current.push(inline);
      }
      flush();
      // Keep the paragraph position on the first piece so line mapping stays right.
      if (replacement[0] && !replacement[0].position) replacement[0].position = child.position;
      children.splice(i, 1, ...replacement);
      i += replacement.length - 1;
    }
  });
}
