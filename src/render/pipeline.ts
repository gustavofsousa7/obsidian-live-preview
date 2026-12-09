/**
 * Markdown -> HTML blocks with the typography of a LaTeX document.
 *
 * parse (remark + Obsidian syntax) -> mdast transforms (callouts, theorems, inline syntax)
 * -> global numbering pass -> hast (custom handlers) -> raw HTML parsed and sanitized
 * -> top-level blocks, each stringified with its MathJax SVGs and hashed.
 *
 * The pipeline is pure: everything that touches files or VS Code comes through `RenderHost`.
 */
import { unified, type Processor } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkFrontmatter from 'remark-frontmatter';
import { toHast, type Handlers, type State } from 'mdast-util-to-hast';
import { raw } from 'hast-util-raw';
import { VFile } from 'vfile';
import { sanitize, defaultSchema, type Schema } from 'hast-util-sanitize';
import { toHtml } from 'hast-util-to-html';
import { common, createLowlight } from 'lowlight';
import { toString as mdastToString } from 'mdast-util-to-string';
import YAML from 'yaml';
import type { Element, ElementContent, Root as HastRoot, RootContent as HastContent, Properties } from 'hast';
import type { Heading, Root, RootContent } from 'mdast';

import { remarkObsidianSyntax, withParseSource, type InlineMathNode, type MathNode, type WikiLinkNode } from './syntax/obsidian';
import { transformCallouts, type CalloutNode, type TheoremNode } from './plugins/callout';
import { transformBlockIds, transformInline, liftNoteEmbeds, walkParents, type AnyNode, type EmbedBlockNode } from './plugins/inline';
import { applyNumbering, type RefNode } from './plugins/numbering';
import { getMathEngine, type MacroMap } from './math';
import { hyphenateTree } from './hyphenate';
import { parseChunked } from './incremental';
import {
  DEFAULT_OPTIONS,
  type Block,
  type HeadingInfo,
  type PipelineOptions,
  type RenderHost,
  type RenderResult
} from './types';

export const MAX_EMBED_DEPTH = 3;

/* ------------------------------------------------------------------------------------------ */
/* Helpers                                                                                     */
/* ------------------------------------------------------------------------------------------ */

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** FNV-1a 32-bit, as hex. */
export function hashString(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function el(tagName: string, properties: Properties = {}, children: ElementContent[] = []): Element {
  return { type: 'element', tagName, properties, children };
}

function text(value: string): ElementContent {
  return { type: 'text', value };
}

function classes(node: Element): string[] {
  const c = node.properties?.className;
  if (Array.isArray(c)) return c.map(String);
  return c === undefined || c === null ? [] : String(c).split(/\s+/);
}

function hasClass(node: Element, name: string): boolean {
  return classes(node).includes(name);
}

export function normalizeHeadingText(text: string): string {
  return text.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
}

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export function formatDate(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!m) return value;
  const month = MONTHS[parseInt(m[2], 10) - 1];
  if (!month) return value;
  return `${parseInt(m[3], 10)} de ${month} de ${m[1]}`;
}

/* ------------------------------------------------------------------------------------------ */
/* Frontmatter                                                                                 */
/* ------------------------------------------------------------------------------------------ */

export interface Frontmatter {
  title?: string;
  author?: string;
  date?: string;
  props: [string, string][];
  error?: string;
}

function stringifyValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(stringifyValue).join(', ');
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function parseFrontmatter(source: string): Frontmatter {
  const fm: Frontmatter = { props: [] };
  let data: unknown;
  try {
    data = YAML.parse(source);
  } catch (err: any) {
    fm.error = err?.message ?? String(err);
    return fm;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return fm;
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    const k = key.toLowerCase();
    const v = stringifyValue(value);
    if ((k === 'title' || k === 'titulo' || k === 'título') && fm.title === undefined) fm.title = v;
    else if ((k === 'author' || k === 'autor' || k === 'authors' || k === 'autores') && fm.author === undefined) fm.author = v;
    else if ((k === 'date' || k === 'data') && fm.date === undefined) fm.date = v;
    else fm.props.push([key, v]);
  }
  return fm;
}

/* ------------------------------------------------------------------------------------------ */
/* Sanitizer schema                                                                            */
/* ------------------------------------------------------------------------------------------ */

const EXTRA_TAGS = [
  'mark', 'u', 'span', 'div', 'section', 'details', 'summary', 'figure', 'figcaption', 'abbr', 'small', 'big',
  'center', 'font', 'audio', 'video', 'source', 'cite', 'time', 'dfn', 'kbd', 'var', 'samp', 'caption', 'colgroup',
  'col', 'nav', 'aside', 'header', 'footer'
];

/**
 * GitHub's schema restricts `className` and `id` to fixed values on some elements (e.g. only
 * "footnote-label" ids on h2). The page relies on its own classes and heading ids, so those
 * value restrictions are dropped and the generic `*` rules apply.
 */
function relaxedAttributes(): NonNullable<Schema['attributes']> {
  const out: NonNullable<Schema['attributes']> = {};
  for (const [tag, list] of Object.entries(defaultSchema.attributes ?? {})) {
    out[tag] = (list ?? []).filter((entry) => !(Array.isArray(entry) && (entry[0] === 'className' || entry[0] === 'id')));
  }
  return out;
}

const BASE_ATTRIBUTES = relaxedAttributes();

export const SANITIZE_SCHEMA: Schema = {
  ...defaultSchema,
  tagNames: Array.from(new Set([...(defaultSchema.tagNames ?? []), ...EXTRA_TAGS])),
  attributes: {
    ...BASE_ATTRIBUTES,
    '*': [
      ...(BASE_ATTRIBUTES['*'] ?? []),
      'className', 'style', 'data*', 'title', 'lang', 'dir', 'role', 'ariaLabel', 'ariaHidden', 'ariaChecked', 'hidden', 'id', 'tabIndex'
    ],
    a: [...(BASE_ATTRIBUTES.a ?? []), 'href', 'title'],
    img: [...(BASE_ATTRIBUTES.img ?? []), 'src', 'alt', 'title', 'width', 'height', 'loading'],
    audio: ['src', 'controls', 'loop', 'muted'],
    video: ['src', 'controls', 'width', 'height', 'loop', 'muted', 'poster'],
    source: ['src', 'type'],
    details: ['open'],
    ol: [...(BASE_ATTRIBUTES.ol ?? []), 'start', 'reversed', 'type'],
    td: [...(BASE_ATTRIBUTES.td ?? []), 'align', 'colSpan', 'rowSpan'],
    th: [...(BASE_ATTRIBUTES.th ?? []), 'align', 'colSpan', 'rowSpan'],
    font: ['color', 'face', 'size']
  },
  protocols: {
    ...defaultSchema.protocols,
    src: ['http', 'https', 'data'],
    href: ['http', 'https', 'mailto', 'tel']
  },
  clobberPrefix: 'user-content-'
};

/* ------------------------------------------------------------------------------------------ */
/* Parser                                                                                      */
/* ------------------------------------------------------------------------------------------ */

const parsers = new Map<string, Processor<Root>>();

function parserKey(options: PipelineOptions): string {
  return `${options.features.comments}|${options.features.wikilinks}`;
}

function getParser(options: PipelineOptions): Processor<Root> {
  const key = parserKey(options);
  let processor = parsers.get(key);
  if (!processor) {
    processor = unified()
      .use(remarkParse)
      .use(remarkFrontmatter, ['yaml'])
      .use(remarkGfm, { singleTilde: false })
      .use(remarkObsidianSyntax, { comments: options.features.comments, wikilinks: options.features.wikilinks }) as unknown as Processor<Root>;
    parsers.set(key, processor);
  }
  return processor;
}

/** Parses Markdown into mdast, reusing the cached trees of unchanged pieces (incremental.ts). */
export function parseMarkdown(text: string, options: PipelineOptions = DEFAULT_OPTIONS): Root {
  const processor = getParser(options);
  return parseChunked(text, parserKey(options), (source) => withParseSource(source, () => processor.parse(source)));
}

/** Whole-document parse, without the piece cache (reference for the tests). */
export function parseMarkdownWhole(text: string, options: PipelineOptions = DEFAULT_OPTIONS): Root {
  const processor = getParser(options);
  return withParseSource(text, () => processor.parse(text));
}

const lowlight = createLowlight(common);

/* ------------------------------------------------------------------------------------------ */
/* Analysis (shared with the editor features: diagnostics, completion)                         */
/* ------------------------------------------------------------------------------------------ */

export interface Analysis {
  tree: Root;
  lines: string[];
  frontmatter?: Frontmatter;
  numbering: ReturnType<typeof applyNumbering>;
  parseMs: number;
}

/** Keeps only the section (heading text) or the block (^id) that an embed asks for. */
function extractAnchor(tree: Root, anchor: string): void {
  if (anchor.startsWith('^')) {
    const id = anchor.slice(1);
    let found: AnyNode | undefined;
    let foundParentList: AnyNode | undefined;
    walkParents(tree as unknown as AnyNode, (parent) => {
      if (found) return 'skip';
      for (const child of parent.children ?? []) {
        if (child.data?.blockId === id) {
          found = child;
          if (parent.type === 'list') foundParentList = parent;
          return 'skip';
        }
      }
    });
    if (!found) {
      tree.children = [{ type: 'paragraph', children: [{ type: 'text', value: `Bloco ^${id} não encontrado.` }] }];
      return;
    }
    tree.children = [
      (foundParentList ? { ...foundParentList, children: [found] } : found) as unknown as RootContent
    ];
    return;
  }
  const wanted = normalizeHeadingText(anchor.split('#').pop() ?? anchor);
  const idx = tree.children.findIndex((c) => c.type === 'heading' && normalizeHeadingText(mdastToString(c)) === wanted);
  if (idx < 0) {
    tree.children = [{ type: 'paragraph', children: [{ type: 'text', value: `Seção "${anchor}" não encontrada.` }] }];
    return;
  }
  const depth = (tree.children[idx] as Heading).depth;
  let end = idx + 1;
  while (end < tree.children.length) {
    const c = tree.children[end];
    if (c.type === 'heading' && c.depth <= depth) break;
    end++;
  }
  tree.children = tree.children.slice(idx, end);
}

export function analyzeMarkdown(
  text: string,
  options: PipelineOptions = DEFAULT_OPTIONS,
  extra: { isEmbed?: boolean; anchor?: string } = {}
): Analysis {
  const started = performance.now();
  const lines = text.split(/\r?\n/);
  const tree = parseMarkdown(text, options);
  let frontmatter: Frontmatter | undefined;
  const first = tree.children[0];
  if (first && first.type === 'yaml') {
    frontmatter = parseFrontmatter(first.value);
    if (extra.isEmbed) tree.children.shift();
  }
  const f = options.features;
  transformCallouts(tree, { callouts: f.callouts, theorems: f.theorems });
  transformBlockIds(tree);
  if (f.embeds) liftNoteEmbeds(tree);
  transformInline(tree, { highlight: f.highlight, tags: f.tags, lineBreaks: !options.strictLineBreaks });
  if (extra.anchor) extractAnchor(tree, extra.anchor);
  const numbering = applyNumbering(tree, lines, {
    numbering: options.numbering,
    numberBySection: options.numberBySection,
    numberSections: options.numberSections,
    theoremNumbering: options.theoremNumbering,
    frontmatterTitle: extra.isEmbed ? 'embed' : frontmatter?.title
  });
  return { tree, lines, frontmatter, numbering, parseMs: performance.now() - started };
}

/* ------------------------------------------------------------------------------------------ */
/* Render                                                                                      */
/* ------------------------------------------------------------------------------------------ */

interface MathJob {
  tex: string;
  display: boolean;
  source: string;
}

interface EmbedJob {
  link: WikiLinkNode;
}

interface RenderContext {
  options: PipelineOptions;
  host: RenderHost;
  analysis: Analysis;
  mathJobs: MathJob[];
  embedJobs: EmbedJob[];
  dependencies: Set<string>;
  isEmbed: boolean;
  usedFrontmatterTitle: boolean;
}

function wikiLinkText(node: WikiLinkNode): string {
  if (node.alias) return node.alias;
  const anchor = node.anchor.replace(/^\^/, '');
  if (!node.target) return anchor;
  const name = node.target.split('/').pop() ?? node.target;
  return anchor ? `${name} › ${anchor}` : name;
}

function headingRunIn(node: TheoremNode, state: State): ElementContent[] {
  const kind = node.kind;
  const number = node.data?.number;
  const name = number ? `${kind.label} ${number}` : kind.label;
  const titleChildren = state.all(node.title as any) as ElementContent[];
  const hasTitle = titleChildren.length > 0;
  const out: ElementContent[] = [];
  if (kind.style === 'remark' || kind.style === 'proof') {
    const inner: ElementContent[] = [text(name)];
    if (hasTitle) inner.push(text(' ('), el('span', { className: ['thm-note'] }, titleChildren), text(')'));
    inner.push(text('.'));
    out.push(el('em', { className: ['thm-name'] }, inner));
  } else {
    out.push(el('strong', { className: ['thm-name'] }, [text(name)]));
    if (hasTitle) out.push(text(' ('), el('span', { className: ['thm-note'] }, titleChildren), text(')'));
    out.push(el('strong', { className: ['thm-dot'] }, [text('.')]));
  }
  return [el('span', { className: ['thm-head'] }, out)];
}

function buildHandlers(ctx: RenderContext): Handlers {
  const { host, options } = ctx;
  const fm = ctx.analysis.frontmatter;

  const mathElement = (node: MathNode | InlineMathNode, display: boolean, inlineDisplay: boolean): Element => {
    const data = (node.data ?? {}) as any;
    if (data.definitionsOnly) return el(display && !inlineDisplay ? 'div' : 'span', { className: ['math-defs'], hidden: true });
    const tex = (data.tex ?? node.value).trim();
    const index = ctx.mathJobs.push({ tex, display, source: node.value }) - 1;
    const className = display ? (inlineDisplay ? ['math-display', 'math-inline-display'] : ['math-display']) : ['math-inline'];
    const props: Properties = { className, dataMath: String(index) };
    if (data.anchor) props.id = data.anchor;
    return el(display && !inlineDisplay ? 'div' : 'span', props);
  };

  const titleBlock = (titleChildren: ElementContent[] | null): Element => {
    const children: ElementContent[] = [];
    if (titleChildren) children.push(el('h1', { className: ['title'] }, titleChildren));
    if (fm?.author) children.push(el('p', { className: ['author'] }, [text(fm.author)]));
    if (fm?.date) children.push(el('p', { className: ['date'] }, [text(formatDate(fm.date))]));
    return el('div', { className: ['title-block'] }, children);
  };

  return {
    math(state: State, node: MathNode) {
      const result = mathElement(node, true, false);
      state.patch(node as any, result);
      return result;
    },
    inlineMath(state: State, node: InlineMathNode) {
      const double = !!node.data?.double;
      const result = mathElement(node, double, double);
      state.patch(node as any, result);
      return result;
    },
    obsidianComment() {
      return undefined;
    },
    obsidianTag(state: State, node: any) {
      const result = el('span', { className: ['tag'], dataTag: node.value }, [text('#' + node.value)]);
      state.patch(node, result);
      return result;
    },
    highlight(state: State, node: any) {
      return el('mark', {}, state.all(node) as ElementContent[]);
    },
    ref(state: State, node: RefNode) {
      if (node.missing) {
        return el('span', { className: ['ref', 'ref-missing'], title: `Rótulo inexistente: ${node.label}` }, [text(node.text)]);
      }
      return el('a', { className: ['ref'], href: '#' + (node.anchor ?? ''), dataRef: node.label }, [text(node.text)]);
    },
    wikiLink(state: State, node: WikiLinkNode) {
      if (!options.features.wikilinks) return text(`${node.embed ? '!' : ''}[[${node.value}]]`) as any;
      if (!node.embed || !options.features.embeds) {
        const resolved = node.target ? host.resolveLink(node.target, host.docPath) : null;
        const isSelf = !node.target;
        const props: Properties = {
          className: ['wikilink', ...(resolved || isSelf ? [] : ['is-unresolved'])],
          href: resolved && host.linkHref ? host.linkHref(resolved.path, node.anchor) : '#',
          dataTarget: node.target,
          dataAnchor: node.anchor
        };
        if (!resolved && !isSelf) props.title = `Nota inexistente: ${node.target} (clique para criar)`;
        const result = el('a', props, [text(wikiLinkText(node))]);
        state.patch(node as any, result);
        return result;
      }
      // Asset embeds (images, PDF, audio, video).
      const resolved = host.resolveLink(node.target, host.docPath);
      const uri = resolved ? host.resourceUri(resolved.path) : null;
      if (!resolved || !uri) {
        return el('span', { className: ['embed-missing'], title: 'Arquivo não encontrado' }, [text(`![[${node.value}]]`)]);
      }
      if (resolved.path) ctx.dependencies.add(resolved.path);
      const ext = node.target.toLowerCase().split('.').pop() ?? '';
      if (/^(png|jpe?g|gif|svg|webp|bmp|avif|ico)$/.test(ext)) {
        const props: Properties = { src: uri, alt: node.target, className: ['embed-image'], loading: 'lazy' };
        const size = /^(\d+)(?:x(\d+))?$/.exec(node.alias);
        if (size) {
          props.width = size[1];
          if (size[2]) props.height = size[2];
        } else if (node.alias) props.alt = node.alias;
        return el('img', props);
      }
      if (ext === 'pdf') {
        return el('a', { className: ['embed-pdf'], href: '#', dataPath: resolved.path, title: 'Abrir PDF' }, [
          el('span', { className: ['embed-pdf-icon'], ariaHidden: 'true' }),
          text(node.alias || (node.target.split('/').pop() ?? node.target))
        ]);
      }
      if (/^(mp3|wav|ogg|m4a)$/.test(ext)) return el('audio', { src: uri, controls: true });
      if (/^(mp4|webm|mov)$/.test(ext)) return el('video', { src: uri, controls: true });
      return el('a', { className: ['wikilink'], href: '#', dataTarget: node.target }, [text(wikiLinkText(node))]);
    },
    embedBlock(state: State, node: EmbedBlockNode) {
      const index = ctx.embedJobs.push({ link: node.link }) - 1;
      const result = el('div', { className: ['embed-note'], dataEmbed: String(index) });
      state.patch(node as any, result);
      return result;
    },
    callout(state: State, node: CalloutNode) {
      const foldable = node.fold !== '';
      const title = el(foldable ? 'summary' : 'div', { className: ['callout-title'] }, [
        el('span', { className: ['callout-icon'], ariaHidden: 'true' }),
        el('span', { className: ['callout-title-inner'] }, state.all(node.title as any) as ElementContent[])
      ]);
      const content = el('div', { className: ['callout-content'] }, state.wrap(state.all(node as any) as any, true) as ElementContent[]);
      const props: Properties = { className: ['callout'], dataCallout: node.calloutType, dataCalloutType: node.rawType.toLowerCase() };
      if (foldable && node.fold === '+') props.open = true;
      const result = el(foldable ? 'details' : 'div', props, node.children.length > 0 ? [title, content] : [title]);
      state.patch(node as any, result);
      return result;
    },
    theorem(state: State, node: TheoremNode) {
      const kind = node.kind;
      const body = state.all(node as any) as ElementContent[];
      const head = headingRunIn(node, state);
      const firstEl = body.find((c): c is Element => c.type === 'element');
      if (firstEl && firstEl.tagName === 'p') firstEl.children.unshift(...head, text(' '));
      else body.unshift(el('p', { className: ['thm-head-line'] }, head));
      if (kind.style === 'proof') {
        const qed = el('span', { className: ['qed'], role: 'img', ariaLabel: 'fim' });
        const lastEl = [...body].reverse().find((c): c is Element => c.type === 'element');
        if (lastEl && lastEl.tagName === 'p') lastEl.children.push(qed);
        else body.push(el('p', { className: ['qed-line'] }, [qed]));
      }
      const props: Properties = {
        className: ['thm', `thm-${kind.style}`, `thm-${kind.key}`],
        dataNumber: node.data?.number ?? ''
      };
      if (node.data?.anchor) props.id = node.data.anchor;
      const result = el('div', props, state.wrap(body as any, true) as ElementContent[]);
      state.patch(node as any, result);
      return result;
    },
    heading(state: State, node: Heading) {
      const data = (node.data ?? {}) as any;
      const children = state.all(node) as ElementContent[];
      if (data.isTitle && !ctx.isEmbed) {
        const result = titleBlock(children);
        state.patch(node, result);
        return result;
      }
      const props: Properties = {
        className: [`hl-${data.relLevel ?? node.depth}`],
        dataHeading: normalizeHeadingText(mdastToString(node))
      };
      if (data.anchor) props.id = data.anchor;
      if (data.number) children.unshift(el('span', { className: ['secnum'] }, [text(data.number)]));
      const result = el(`h${node.depth}`, props, children);
      state.patch(node, result);
      return state.applyData(node, result) as Element;
    },
    yaml(state: State, node: any) {
      if (ctx.isEmbed || !fm) return undefined;
      const parts: ElementContent[] = [];
      if (fm.title) {
        ctx.usedFrontmatterTitle = true;
        parts.push(titleBlock([text(fm.title)]));
      }
      if (options.frontmatter === 'card') {
        if (fm.error) {
          parts.push(el('div', { className: ['frontmatter-error'] }, [text('Frontmatter YAML inválido: ' + fm.error)]));
        } else if (fm.props.length > 0) {
          const rows = fm.props.map(([k, v]) =>
            el('tr', {}, [el('th', {}, [text(k)]), el('td', {}, [text(v)])])
          );
          parts.push(
            el('details', { className: ['properties'] }, [
              el('summary', {}, [text('Propriedades')]),
              el('table', {}, [el('tbody', {}, rows)])
            ])
          );
        }
      }
      if (parts.length === 0) return undefined;
      const result = el('div', { className: ['frontmatter'] }, parts);
      state.patch(node, result);
      return result;
    }
  } as unknown as Handlers;
}

/* -- hast post-processing ------------------------------------------------------------------ */

function walkElements(node: HastRoot | Element, fn: (el: Element, parent: HastRoot | Element, index: number) => void): void {
  const children = node.children as HastContent[];
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child.type === 'element') {
      fn(child, node, i);
      walkElements(child, fn);
    }
  }
}

/** Before sanitizing: task boxes, table wrappers, local image URIs. */
function preSanitize(tree: HastRoot, ctx: RenderContext): void {
  const { host } = ctx;
  walkElements(tree, (node, parent, index) => {
    if (node.tagName === 'input' && node.properties?.type === 'checkbox') {
      const checked = !!node.properties.checked;
      parent.children[index] = el('span', {
        className: ['task-box', ...(checked ? ['is-checked'] : [])],
        dataChecked: checked ? 'true' : 'false',
        role: 'checkbox',
        ariaChecked: checked ? 'true' : 'false',
        ariaLabel: checked ? 'tarefa concluída' : 'tarefa pendente',
        // Reachable with Tab and toggled with Space when the boxes can be clicked.
        ...(ctx.options.interactiveTasks && !ctx.isEmbed ? { tabIndex: 0 } : {})
      });
      return;
    }
    if (node.tagName === 'p') {
      // A paragraph made only of images or file embeds is set apart, centered and unindented.
      const elements = node.children.filter((c): c is Element => c.type === 'element' && c.tagName !== 'br');
      const onlyMedia =
        elements.length > 0 &&
        node.children.every((c) => (c.type === 'text' ? c.value.trim() === '' : c.type === 'element')) &&
        elements.every((c) => ['img', 'audio', 'video'].includes(c.tagName) || hasClass(c, 'embed-pdf') || hasClass(c, 'embed-missing'));
      if (onlyMedia) {
        node.properties.className = [...classes(node), 'media-par'];
        for (const c of elements) if (c.tagName === 'img') c.properties.className = [...classes(c), 'img-block'];
      }
    }
    if (node.tagName === 'li' && hasClass(node, 'task-list-item')) {
      const box = JSON.stringify(node.children.slice(0, 3));
      if (box.includes('"checked":true')) node.properties.className = [...classes(node), 'task-done'];
    }
    if (node.tagName === 'table' && !(parent.type === 'element' && hasClass(parent as Element, 'table-wrap'))) {
      const wrap = el('div', { className: ['table-wrap'] }, [node]);
      if (node.position) wrap.position = node.position;
      parent.children[index] = wrap;
      return;
    }
    if (node.tagName === 'img') {
      const src = String(node.properties?.src ?? '');
      const alt = String(node.properties?.alt ?? '');
      const size = /^(.*?)\|(\d+)(?:x(\d+))?$/.exec(alt);
      if (size) {
        node.properties.alt = size[1];
        node.properties.width = size[2];
        if (size[3]) node.properties.height = size[3];
      }
      if (src && !/^(https?:|data:)/i.test(src)) {
        let decoded = src;
        try {
          decoded = decodeURI(src);
        } catch {
          /* keep raw */
        }
        const path = host.resolveRelative(decoded, host.docPath);
        const uri = path ? host.resourceUri(path) : null;
        if (uri) {
          node.properties.src = uri;
          if (path) ctx.dependencies.add(path);
        } else {
          // No request for a file that does not exist: the dashed box and its tooltip say what is missing.
          delete node.properties.src;
          node.properties.className = [...classes(node), 'img-missing'];
          node.properties.title = `Imagem não encontrada: ${decoded}`;
        }
      }
    }
  });
}

/** Moves the footnotes footer next to the end of the section where each note is first cited. */
function distributeFootnotes(tree: HastRoot): void {
  const children = tree.children as HastContent[];
  const footerIndex = children.findIndex((c) => c.type === 'element' && c.tagName === 'section' && c.properties?.dataFootnotes !== undefined);
  if (footerIndex < 0) return;
  const footer = children[footerIndex] as Element;
  children.splice(footerIndex, 1);
  const ol = footer.children.find((c): c is Element => c.type === 'element' && c.tagName === 'ol');
  if (!ol) return;
  const items = ol.children.filter((c): c is Element => c.type === 'element' && c.tagName === 'li');

  const blockOf = new Map<string, number>();
  children.forEach((child, index) => {
    if (child.type !== 'element') return;
    walkElements(child as Element, (node) => {
      if (node.tagName === 'a' && node.properties?.dataFootnoteRef !== undefined) {
        const href = String(node.properties.href ?? '');
        if (!blockOf.has(href)) blockOf.set(href, index);
      }
    });
    if (child.tagName === 'a' && child.properties?.dataFootnoteRef !== undefined) {
      const href = String(child.properties.href ?? '');
      if (!blockOf.has(href)) blockOf.set(href, index);
    }
  });

  const isSectionBreak = (c: HastContent | undefined): boolean =>
    !!c && c.type === 'element' && /^h[1-6]$/.test(c.tagName) && hasClass(c, 'hl-1');

  // Group footnotes by insertion point (index of the next section heading, or the end).
  const groups = new Map<number, { start: number; items: Element[]; anchorLine?: number }>();
  items.forEach((li, i) => {
    const id = String(li.properties?.id ?? '');
    let at = blockOf.get('#' + id);
    if (at === undefined) at = children.length - 1;
    let insert = at + 1;
    while (insert < children.length && !isSectionBreak(children[insert])) insert++;
    const group = groups.get(insert) ?? { start: i + 1, items: [] };
    group.items.push(li);
    groups.set(insert, group);
  });

  const positions = [...groups.keys()].sort((a, b) => b - a);
  for (const insert of positions) {
    const group = groups.get(insert)!;
    let prevPos: Element['position'];
    for (let k = insert - 1; k >= 0; k--) {
      const c = children[k];
      if (c.type === 'element' && c.position) {
        prevPos = c.position;
        break;
      }
    }
    const section = el('section', { className: ['footnotes'], dataFootnotes: true }, [
      el('ol', group.start > 1 ? { start: group.start } : {}, group.items)
    ]);
    if (prevPos) section.position = { start: prevPos.end, end: prevPos.end };
    children.splice(insert, 0, section);
  }
}

/** After sanitizing: matching internal hrefs, code highlighting, hyphenation. */
function postSanitize(tree: HastRoot, options: PipelineOptions): void {
  walkElements(tree, (node) => {
    if (node.tagName === 'a') {
      const href = node.properties?.href;
      if (typeof href === 'string' && href.startsWith('#') && href.length > 1 && !href.startsWith('#user-content-')) {
        node.properties.href = '#user-content-' + href.slice(1);
      }
    }
    if (options.features.codeHighlight && node.tagName === 'code') {
      const lang = classes(node).find((c) => c.startsWith('language-'))?.slice(9);
      if (lang && lowlight.registered(lang)) {
        const source = node.children.map((c) => (c.type === 'text' ? c.value : '')).join('');
        try {
          const result = lowlight.highlight(lang, source);
          node.children = result.children as ElementContent[];
          node.properties.className = [...classes(node), 'hljs'];
        } catch {
          /* leave unhighlighted */
        }
      }
    }
  });
  if (options.features.hyphenation) hyphenateTree(tree);
}

const BLOCK_TAGS = new Set(['p', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'table', 'tr', 'hr', 'dt', 'dd']);

/** Adds `data-l` (line offset from the block start) to nested block elements. */
function addLineOffsets(block: Element, blockLine: number): void {
  walkElements(block, (node) => {
    if (!node.position) return;
    const isBlock =
      BLOCK_TAGS.has(node.tagName) ||
      hasClass(node, 'math-display') ||
      hasClass(node, 'callout') ||
      hasClass(node, 'thm');
    if (!isBlock) return;
    node.properties.dataL = String(node.position.start.line - 1 - blockLine);
  });
}

function classify(node: Element): string {
  const t = node.tagName;
  if (/^h[1-6]$/.test(t)) return 'heading';
  if (t === 'p') return 'p';
  if (t === 'ul' || t === 'ol') return 'list';
  if (t === 'blockquote') return 'quote';
  if (t === 'pre') return 'code';
  if (t === 'hr') return 'hr';
  if (hasClass(node, 'title-block') || hasClass(node, 'frontmatter')) return 'title';
  if (hasClass(node, 'math-display')) return 'math';
  if (hasClass(node, 'math-defs')) return 'defs';
  if (hasClass(node, 'table-wrap')) return 'table';
  if (hasClass(node, 'callout')) return 'callout';
  if (hasClass(node, 'thm-proof')) return 'proof';
  if (hasClass(node, 'thm')) return 'thm';
  if (hasClass(node, 'footnotes')) return 'footnotes';
  if (hasClass(node, 'embed-note')) return 'embed';
  return 'html';
}

/* -- final stringification with SVGs and embeds ------------------------------------------- */

function fillPlaceholders(block: Element, ctx: RenderContext): void {
  const engine = getMathEngine();
  const visit = (parent: Element): void => {
    const children = parent.children as HastContent[];
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child.type !== 'element') continue;
      const mathIndex = child.properties?.dataMath;
      if (mathIndex !== undefined && mathIndex !== null) {
        const job = ctx.mathJobs[Number(mathIndex)];
        delete child.properties.dataMath;
        if (!job) continue;
        if (!ctx.options.features.math) {
          const delim = job.display ? '$$' : '$';
          child.properties.className = [...classes(child), 'math-raw'];
          child.children = [text(delim + job.source.trim() + delim)];
          continue;
        }
        const result = engine.render(job.tex, job.display, ctx.analysis.numbering.preamble);
        if (result.error) {
          // Keep the element (its id, data-l and block/inline nature); show the TeX in red.
          const delim = job.display ? '$$' : '$';
          child.properties.className = [...classes(child), 'math-error'];
          child.properties.title = result.error;
          child.properties.dataTex = job.source.trim();
          child.children = [text(delim + job.source.trim() + delim)];
          continue;
        }
        child.properties.dataTex = job.source.trim();
        child.properties.dataVscodeContext = JSON.stringify({
          webviewSection: 'math',
          tex: job.source.trim(),
          display: job.display
        });
        child.children = [{ type: 'raw', value: result.svg } as any];
        continue;
      }
      const embedIndex = child.properties?.dataEmbed;
      if (embedIndex !== undefined && embedIndex !== null) {
        const job = ctx.embedJobs[Number(embedIndex)];
        delete child.properties.dataEmbed;
        if (job) children[i] = { type: 'raw', value: renderEmbed(job.link, ctx) } as any;
        continue;
      }
      visit(child);
    }
  };
  visit(block);
}

function renderEmbed(link: WikiLinkNode, ctx: RenderContext): string {
  const { host, options } = ctx;
  const label = escapeHtml(wikiLinkText(link));
  const header = (extra = '') =>
    `<div class="embed-title"><a class="wikilink" href="#" data-target="${escapeHtml(link.target)}" data-anchor="${escapeHtml(link.anchor)}">${label}</a>${extra}</div>`;
  const resolved = link.target ? host.resolveLink(link.target, host.docPath) : host.docPath ? { path: host.docPath, kind: 'note' as const } : null;
  if (!resolved || resolved.kind !== 'note') {
    return `<div class="embed-note embed-missing">${header()}<p>Nota não encontrada: ${escapeHtml(link.target)}</p></div>`;
  }
  const depth = (options.embedDepth ?? 0) + 1;
  const chain = options.embedChain ?? (host.docPath ? [host.docPath] : []);
  if (depth > MAX_EMBED_DEPTH) {
    return `<div class="embed-note embed-warning">${header()}<p>Limite de ${MAX_EMBED_DEPTH} níveis de incorporação atingido.</p></div>`;
  }
  if (chain.includes(resolved.path) && !link.anchor) {
    return `<div class="embed-note embed-warning">${header()}<p>Incorporação circular: esta nota já está sendo incorporada acima.</p></div>`;
  }
  const source = host.readNote(resolved.path);
  ctx.dependencies.add(resolved.path);
  if (source === null) {
    return `<div class="embed-note embed-missing">${header()}<p>Não foi possível ler a nota.</p></div>`;
  }
  const sub = renderDocument(
    source,
    { ...options, embedDepth: depth, embedChain: [...chain, resolved.path], loadedSections: undefined },
    { ...host, docPath: resolved.path },
    { isEmbed: true, anchor: link.anchor || undefined }
  );
  for (const dep of sub.dependencies) ctx.dependencies.add(dep);
  const inner = sub.blocks.map((b) => b.html).join('\n');
  return `<div class="embed-note" data-embed-path="${escapeHtml(resolved.path)}">${header()}<div class="embed-content">${inner}</div></div>`;
}

/* -- entry point -------------------------------------------------------------------------- */

export function blockErrorHtml(message: string, source: string): string {
  return (
    `<div class="block-error"><p>Não foi possível compor este trecho: ${escapeHtml(message)}</p>` +
    `<pre><code>${escapeHtml(source)}</code></pre></div>`
  );
}

/** Splits Markdown at blank lines that are outside fenced code, $$ math and %% comments. */
export function splitSourceChunks(text: string): { start: number; text: string }[] {
  const lines = text.split(/\r?\n/);
  const chunks: { start: number; text: string }[] = [];
  let current: string[] = [];
  let start = 0;
  let fence: string | null = null;
  let mathOpen = false;
  let commentOpen = false;
  const flush = (next: number) => {
    if (current.some((l) => l.trim() !== '')) chunks.push({ start, text: current.join('\n') });
    current = [];
    start = next;
  };
  lines.forEach((line, i) => {
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (f && !mathOpen && !commentOpen) {
      if (fence === null) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
    } else if (fence === null) {
      const dollars = (line.match(/\$\$/g) ?? []).length;
      if (dollars % 2 === 1 && !commentOpen) mathOpen = !mathOpen;
      const percents = (line.match(/%%/g) ?? []).length;
      if (percents % 2 === 1 && !mathOpen) commentOpen = !commentOpen;
    }
    current.push(line);
    if (line.trim() === '' && fence === null && !mathOpen && !commentOpen) flush(i + 1);
  });
  flush(lines.length);
  return chunks;
}

/**
 * `renderDocument` that never throws: if the whole-document pass fails, each chunk between
 * blank lines is rendered on its own, and the chunks that still fail show a notice.
 */
export function renderDocumentSafe(text: string, options: PipelineOptions, host: RenderHost): RenderResult {
  try {
    return renderDocument(text, options, host);
  } catch (err) {
    const started = performance.now();
    const first = err instanceof Error ? err.message : String(err);
    const errors = [`documento: ${first}`];
    const blocks: Block[] = [];
    const seen = new Map<string, number>();
    const dependencies = new Set<string>();
    for (const chunk of splitSourceChunks(text)) {
      let chunkBlocks: Block[];
      try {
        const sub = renderDocument(chunk.text, { ...options, loadedSections: undefined }, host);
        sub.dependencies.forEach((d) => dependencies.add(d));
        chunkBlocks = sub.blocks.map((b) => ({ ...b, line: b.line + chunk.start, endLine: b.endLine + chunk.start }));
      } catch (chunkErr) {
        const message = chunkErr instanceof Error ? chunkErr.message : String(chunkErr);
        const endLine = chunk.start + chunk.text.split(/\r?\n/).length - 1;
        errors.push(`linhas ${chunk.start + 1}-${endLine + 1}: ${message}`);
        const html = blockErrorHtml(message, chunk.text);
        const hash = hashString('error\u0000' + html);
        chunkBlocks = [{ id: hash, line: chunk.start, endLine, kind: 'error', html, hash }];
      }
      for (const b of chunkBlocks) {
        const occurrence = seen.get(b.hash) ?? 0;
        seen.set(b.hash, occurrence + 1);
        blocks.push({ ...b, id: `${b.hash}-${occurrence}` });
      }
    }
    const lines = text.split(/\r?\n/).length;
    return {
      blocks,
      toc: [],
      labels: [],
      diagnostics: [],
      dependencies: [...dependencies],
      stats: { totalMs: performance.now() - started, parseMs: 0, mathMs: 0, formulas: 0, formulasCached: 0, blocks: blocks.length, lines },
      errors
    };
  }
}

export function renderDocument(
  text: string,
  options: PipelineOptions,
  host: RenderHost,
  extra: { isEmbed?: boolean; anchor?: string } = {}
): RenderResult {
  const started = performance.now();
  const engine = getMathEngine();
  const statsBefore = { ...engine.stats };
  const analysis = analyzeMarkdown(text, options, extra);
  const ctx: RenderContext = {
    options,
    host,
    analysis,
    mathJobs: [],
    embedJobs: [],
    dependencies: new Set(),
    isEmbed: !!extra.isEmbed,
    usedFrontmatterTitle: false
  };

  let tree = toHast(analysis.tree, {
    allowDangerousHtml: true,
    handlers: buildHandlers(ctx),
    clobberPrefix: '',
    footnoteLabel: 'Notas',
    footnoteLabelProperties: { className: ['sr-only'] },
    footnoteBackLabel: (i: number) => `Voltar à referência ${i + 1}`,
    footnoteBackContent: '↩︎'
  }) as HastRoot;

  let hasRaw = false;
  const detectRaw = (node: any): void => {
    if (hasRaw) return;
    if (node.type === 'raw') hasRaw = true;
    else if (node.children) node.children.forEach(detectRaw);
  };
  detectRaw(tree);
  if (hasRaw) {
    try {
      // With the source file, hast-util-raw keeps the positions (the block lines depend on them).
      tree = raw(tree, { file: new VFile(text) }) as HastRoot;
    } catch {
      const dropRaw = (node: any): void => {
        if (node.children) node.children = node.children.filter((c: any) => c.type !== 'raw').map((c: any) => (dropRaw(c), c));
      };
      dropRaw(tree);
    }
  }

  preSanitize(tree, ctx);
  if (options.features.footnotes) distributeFootnotes(tree);
  tree = sanitize(tree, SANITIZE_SCHEMA) as HastRoot;
  postSanitize(tree, options);

  // Top-level blocks.
  const blocks: Block[] = [];
  const seen = new Map<string, number>();
  const sectionStarts = analysis.numbering.sectionStarts;
  const sectionLines = sectionStarts.map((s) => s.line);
  const sectionOf = (line: number): number => {
    let idx = -1;
    for (let i = 0; i < sectionLines.length; i++) if (sectionLines[i] <= line) idx = i;
    return idx;
  };
  const loaded = options.loadedSections;
  const errors: string[] = [];
  const placeholdersDone = new Set<number>();
  let lastLine = 0;

  for (const child of tree.children as HastContent[]) {
    if (child.type !== 'element') continue;
    const line = child.position ? child.position.start.line - 1 : lastLine;
    const endLine = child.position ? child.position.end.line - 1 : line;
    lastLine = endLine;
    if (loaded) {
      const section = sectionOf(line);
      if (section >= 0 && !loaded.has(section)) {
        if (!placeholdersDone.has(section)) {
          placeholdersDone.add(section);
          const info = sectionStarts[section];
          const html =
            `<div class="section-placeholder" data-section="${section}"><span class="section-placeholder-title">${escapeHtml(info.title)}</span>` +
            `<button class="section-load" data-section="${section}">Mostrar esta seção</button></div>`;
          const hash = hashString(html);
          blocks.push({ id: `${hash}-0`, line: info.line, endLine: info.line, kind: 'placeholder', html, hash });
        }
        continue;
      }
    }
    let kind = classify(child);
    let html: string;
    try {
      addLineOffsets(child, line);
      const wrapper: Element = { type: 'element', tagName: 'div', properties: {}, children: [child] };
      fillPlaceholders(wrapper, ctx);
      // A block is always one element (the view swaps blocks as single DOM nodes).
      const nodes: ElementContent[] =
        wrapper.children.length === 1 && wrapper.children[0].type === 'element'
          ? wrapper.children
          : [{ type: 'element', tagName: 'div', properties: { className: ['block-group'] }, children: wrapper.children }];
      html = toHtml(nodes as any, { allowDangerousHtml: true, characterReferences: { useNamedReferences: false } });
    } catch (err) {
      // One broken block must not take the page down: show a notice with its source.
      const message = err instanceof Error ? err.message : String(err);
      errors.push(`linhas ${line + 1}-${endLine + 1}: ${message}`);
      kind = 'error';
      html = blockErrorHtml(message, analysis.lines.slice(line, endLine + 1).join('\n'));
    }
    const hash = hashString(kind + '\u0000' + html);
    const occurrence = seen.get(hash) ?? 0;
    seen.set(hash, occurrence + 1);
    blocks.push({ id: `${hash}-${occurrence}`, line, endLine, kind, html, hash });
  }

  const fm = analysis.frontmatter;
  const titleHeading = analysis.numbering.titleHeading;
  const title = fm?.title ?? (titleHeading ? mdastToString(titleHeading) : undefined);
  const toc: HeadingInfo[] = analysis.numbering.toc;

  const formulas = engine.stats.rendered - statsBefore.rendered + (engine.stats.cached - statsBefore.cached);
  const totalLines = analysis.lines.length;
  const result: RenderResult = {
    blocks,
    title,
    toc,
    labels: [...analysis.numbering.labels.values()],
    diagnostics: analysis.numbering.diagnostics,
    dependencies: [...ctx.dependencies],
    stats: {
      totalMs: performance.now() - started,
      parseMs: analysis.parseMs,
      mathMs: engine.stats.msRendering - statsBefore.msRendering,
      formulas,
      formulasCached: engine.stats.cached - statsBefore.cached,
      blocks: blocks.length,
      lines: totalLines
    },
    errors
  };
  if (loaded) result.partial = { sections: sectionStarts.map((s, index) => ({ index, title: s.title, line: s.line })) };
  return result;
}

/** Applies global macros (settings + macros.tex) to the shared MathJax engine. */
export function configureMath(macros: MacroMap, environments: Record<string, unknown> = {}): void {
  getMathEngine().configure(macros, environments);
}

export type { RootContent };
