/** Shared types of the rendering pipeline. Nothing here depends on the `vscode` module. */
import type { MacroMap } from './math';

export type NumberingMode = 'labeled' | 'all' | 'off';
export type TheoremNumbering = 'shared' | 'separate' | 'bySection';
export type TheoremStyle = 'plain' | 'rule' | 'box';
export type ParagraphStyle = 'indent' | 'spaced';
export type FrontmatterMode = 'card' | 'hidden';

export interface FeatureFlags {
  /** MathJax rendering; when false formulas are shown as their TeX source. */
  math: boolean;
  callouts: boolean;
  theorems: boolean;
  wikilinks: boolean;
  embeds: boolean;
  highlight: boolean;
  tags: boolean;
  comments: boolean;
  codeHighlight: boolean;
  hyphenation: boolean;
  /** Footnotes at the end of the section where they are cited (false: end of the document). */
  footnotes: boolean;
}

export interface PipelineOptions {
  numbering: NumberingMode;
  numberBySection: boolean;
  numberSections: boolean;
  theoremNumbering: TheoremNumbering;
  strictLineBreaks: boolean;
  frontmatter: FrontmatterMode;
  interactiveTasks: boolean;
  features: FeatureFlags;
  macros: MacroMap;
  /** Embed nesting depth of the document being rendered (0 = top level). */
  embedDepth?: number;
  /** Paths already being rendered up the embed chain (cycle detection). */
  embedChain?: string[];
  /** Render only the sections with these indexes (large files); undefined = everything. */
  loadedSections?: Set<number>;
  maxLines?: number;
}

export const DEFAULT_FEATURES: FeatureFlags = {
  math: true,
  callouts: true,
  theorems: true,
  wikilinks: true,
  embeds: true,
  highlight: true,
  tags: true,
  comments: true,
  codeHighlight: true,
  hyphenation: true,
  footnotes: true
};

export const DEFAULT_OPTIONS: PipelineOptions = {
  numbering: 'labeled',
  numberBySection: false,
  numberSections: false,
  theoremNumbering: 'shared',
  strictLineBreaks: false,
  frontmatter: 'card',
  interactiveTasks: false,
  features: DEFAULT_FEATURES,
  macros: {}
};

/** Resolution of a wikilink or a relative link target. */
export interface ResolvedTarget {
  /** Absolute file-system path. */
  path: string;
  kind: 'note' | 'image' | 'pdf' | 'other';
}

/** Services the pipeline needs from its host (VS Code, export, tests). */
export interface RenderHost {
  /** Absolute path of the document being rendered (undefined for untitled documents). */
  docPath?: string;
  /** Resolves `[[target]]` (no anchor) to a file. */
  resolveLink(target: string, fromPath?: string): ResolvedTarget | null;
  /** Resolves a relative path such as `img/a.png` (from `![](img/a.png)`). */
  resolveRelative(target: string, fromPath?: string): string | null;
  /** Current text of a note (open editor buffer first, disk otherwise). */
  readNote(path: string): string | null;
  /** URI usable inside the rendered page for a local file (webview URI or data URI). */
  resourceUri(path: string): string | null;
  /** Optional href for resolved wikilinks (used by the HTML export). Defaults to "#". */
  linkHref?(path: string, anchor: string): string;
}

export interface Block {
  /** Stable id: content hash plus occurrence index. */
  id: string;
  /** 0-based source line where the block starts. */
  line: number;
  /** 0-based source line where the block ends. */
  endLine: number;
  kind: string;
  html: string;
  hash: string;
}

export interface HeadingInfo {
  level: number;
  text: string;
  line: number;
  anchor: string;
  number?: string;
}

export interface LabelInfo {
  label: string;
  kind: 'equation' | 'theorem' | 'section';
  /** Display text of the reference, e.g. "3" or "2.1". */
  number: string;
  line: number;
  /** Short TeX or text excerpt used by completion. */
  excerpt: string;
  anchor: string;
}

export interface Diagnostic {
  line: number;
  column: number;
  endColumn: number;
  message: string;
  severity: 'warning' | 'error' | 'info';
}

export interface RenderStats {
  totalMs: number;
  parseMs: number;
  mathMs: number;
  formulas: number;
  formulasCached: number;
  blocks: number;
  lines: number;
}

export interface RenderResult {
  blocks: Block[];
  title?: string;
  toc: HeadingInfo[];
  labels: LabelInfo[];
  diagnostics: Diagnostic[];
  /** Notes and files the rendering depends on (embeds), to re-render when they change. */
  dependencies: string[];
  stats: RenderStats;
  /** Set when the file exceeds `maxLines` and only some sections were rendered. */
  partial?: { sections: { index: number; title: string; line: number }[] };
  /** Errors isolated while rendering (the affected blocks show a notice instead). */
  errors: string[];
}
