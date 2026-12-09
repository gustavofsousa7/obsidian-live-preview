/** Messages exchanged between the extension host and the view script. */
import type { ViewSettings } from './viewSettings';

export type PreviewMode = 'replace' | 'beside';

export interface BlockPayload {
  id: string;
  line: number;
  endLine: number;
  /** Omitted when the view already has a block with this id. */
  html?: string;
}

export interface TocEntry {
  level: number;
  text: string;
  line: number;
  number?: string;
}

export interface ScrollTarget {
  line?: number;
  /** `data-block-id` of a `^block` target. */
  blockId?: string;
  top?: boolean;
}

/** Data written into the shell (`data-init`) and kept as the webview state. */
export interface InitData {
  uri: string;
  title: string;
  mode: PreviewMode;
  view: ViewSettings;
  toc: TocEntry[];
  canGoBack: boolean;
  canGoForward: boolean;
  notice?: string;
  scroll?: ScrollTarget;
}

export interface PersistedState {
  uri: string;
  mode: PreviewMode;
  scrollLine?: number;
}

export type HostMessage =
  | {
      type: 'render';
      uri: string;
      title: string;
      blocks: BlockPayload[];
      toc: TocEntry[];
      /** Replace everything (new document). */
      reset: boolean;
      canGoBack: boolean;
      canGoForward: boolean;
      notice?: string;
      scroll?: ScrollTarget;
    }
  | { type: 'scrollToLine'; line: number }
  | { type: 'scrollTo'; target: ScrollTarget }
  | { type: 'view'; view: ViewSettings };

export type ViewMessage =
  | { type: 'ready'; ids: string[] }
  | { type: 'openExternal'; href: string }
  | { type: 'openWikilink'; target: string; anchor: string; inEditor: boolean; unresolved: boolean }
  | { type: 'openFile'; path: string; inEditor: boolean }
  | { type: 'revealLine'; line: number }
  | { type: 'scroll'; line: number }
  | { type: 'toggleTask'; line: number }
  | { type: 'navigate'; direction: 'back' | 'forward' }
  | { type: 'edit' }
  | { type: 'setTheme'; theme: ViewSettings['theme'] }
  | { type: 'setPageWidth'; width: ViewSettings['pageWidth'] }
  | { type: 'setFontSize'; size: number }
  | { type: 'loadSection'; index: number }
  | { type: 'probe'; hyphensAuto: boolean; fonts: string[] }
  | { type: 'error'; message: string };
