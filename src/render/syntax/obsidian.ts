/**
 * Micromark (tokenizer) and mdast-util-from-markdown extensions for the Obsidian syntax that
 * must be recognised *before* the regular Markdown inline parser runs:
 *
 * - `$...$` and `$$...$$` math with Obsidian/Pandoc rules (no space after the opening `$`,
 *   none before the closing `$`, closing `$` not followed by a digit, `\$` is literal);
 * - `$$` display blocks whose content may start on the opening line and end on the closing
 *   line (`$$\begin{aligned}...\end{aligned}$$`), as Obsidian accepts;
 * - `%%comments%%`, inline and as blocks;
 * - `[[wikilinks]]` and `![[embeds]]`, so their content is never parsed as Markdown.
 */
import type {
  Code,
  Construct,
  Effects,
  Extension as MicromarkExtension,
  State,
  TokenizeContext
} from 'micromark-util-types';
import type { CompileContext, Extension as FromMarkdownExtension, Token } from 'mdast-util-from-markdown';
import { markdownLineEnding, markdownLineEndingOrSpace, markdownSpace } from 'micromark-util-character';
import { factorySpace } from 'micromark-factory-space';
import type { Processor } from 'unified';
import type { Data } from 'mdast';

declare module 'micromark-util-types' {
  interface TokenTypeMap {
    mathFlow: 'mathFlow';
    mathFlowFence: 'mathFlowFence';
    mathFlowFenceSequence: 'mathFlowFenceSequence';
    mathFlowValue: 'mathFlowValue';
    mathText: 'mathText';
    mathTextSequence: 'mathTextSequence';
    mathTextData: 'mathTextData';
    commentFlow: 'commentFlow';
    commentFlowFence: 'commentFlowFence';
    commentFlowFenceSequence: 'commentFlowFenceSequence';
    commentFlowValue: 'commentFlowValue';
    commentText: 'commentText';
    commentTextSequence: 'commentTextSequence';
    commentTextData: 'commentTextData';
    wikiLink: 'wikiLink';
    wikiLinkMarker: 'wikiLinkMarker';
    wikiLinkData: 'wikiLinkData';
  }
}

/* ------------------------------------------------------------------------------------------ */
/* mdast node types                                                                            */
/* ------------------------------------------------------------------------------------------ */

export interface MathNode {
  type: 'math';
  value: string;
  meta?: string | null;
  position?: import('unist').Position;
  data?: Data & { tex?: string; labels?: string[]; anchor?: string; mathIndex?: number };
}

export interface InlineMathNode {
  type: 'inlineMath';
  value: string;
  position?: import('unist').Position;
  data?: Data & { double?: boolean; tex?: string; mathIndex?: number };
}

export interface CommentNode {
  type: 'obsidianComment';
  value: string;
  position?: import('unist').Position;
}

export interface WikiLinkNode {
  type: 'wikiLink';
  /** Raw content between the brackets. */
  value: string;
  embed: boolean;
  target: string;
  anchor: string;
  alias: string;
  position?: import('unist').Position;
  data?: Data;
}

declare module 'mdast' {
  interface RootContentMap {
    math: MathNode;
    inlineMath: InlineMathNode;
    obsidianComment: CommentNode;
    wikiLink: WikiLinkNode;
  }
  interface PhrasingContentMap {
    inlineMath: InlineMathNode;
    obsidianComment: CommentNode;
    wikiLink: WikiLinkNode;
  }
  interface BlockContentMap {
    math: MathNode;
    obsidianComment: CommentNode;
  }
}

const DOLLAR = 36;
const PERCENT = 37;
const BACKSLASH = 92;
const BRACKET_OPEN = 91;
const BRACKET_CLOSE = 93;
const EXCLAMATION = 33;

/* ------------------------------------------------------------------------------------------ */
/* Flow (block) construct shared by `$$` math and `%%` comments                               */
/* ------------------------------------------------------------------------------------------ */

interface FlowNames {
  flow: 'mathFlow' | 'commentFlow';
  fence: 'mathFlowFence' | 'commentFlowFence';
  sequence: 'mathFlowFenceSequence' | 'commentFlowFenceSequence';
  value: 'mathFlowValue' | 'commentFlowValue';
}

/* -- look-ahead for closing lines -------------------------------------------------------------- */

/**
 * Source being parsed, set by `withParseSource`. Micromark feeds flow constructs line by line and
 * cannot undo the container decisions taken for lines already consumed, so a `$$`/`%%` block
 * decides on its opening line whether it is a block, by looking for a closing line in the source.
 */
let parseSource: { text: string; lastClose: Map<number, number> } | null = null;

export function withParseSource<T>(text: string, run: () => T): T {
  const previous = parseSource;
  parseSource = { text, lastClose: new Map() };
  try {
    return run();
  } finally {
    parseSource = previous;
  }
}

const CLOSING_LINE: Record<number, RegExp> = {
  [DOLLAR]: /\$\$[ \t]*(?=\r?\n|$)/g,
  [PERCENT]: /%%[ \t]*(?=\r?\n|$)/g
};

/** Is there a line ending with the closing pair (`$$` or `%%`) at or after `offset`? */
function closingLineAhead(marker: number, offset: number | undefined): boolean {
  if (!parseSource || offset === undefined) return true;
  let last = parseSource.lastClose.get(marker);
  if (last === undefined) {
    last = -1;
    const re = CLOSING_LINE[marker];
    re.lastIndex = 0;
    for (let m = re.exec(parseSource.text); m; m = re.exec(parseSource.text)) last = m.index;
    parseSource.lastClose.set(marker, last);
  }
  return last >= offset;
}

const nonLazyContinuation: Construct = {
  partial: true,
  tokenize(effects, ok, nok) {
    const self = this;
    return start;
    function start(code: Code): State | undefined {
      if (code === null) return nok(code);
      effects.enter('lineEnding');
      effects.consume(code);
      effects.exit('lineEnding');
      return after;
    }
    function after(code: Code): State | undefined {
      return self.parser.lazy[self.now().line] ? nok(code) : ok(code);
    }
  }
};

function createDelimitedFlow(marker: number, names: FlowNames): Construct {
  return { name: names.flow, concrete: true, tokenize };

  function tokenize(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
    const self = this;
    let initialPrefix = 0;
    let sizeOpen = 0;
    let sizeClose = 0;
    let firstLine = true;

    /** A pair of markers followed only by whitespace up to the end of the line. */
    const closeHere: Construct = {
      partial: true,
      tokenize(effects, ok, nok) {
        let size = 0;
        return start;
        function start(code: Code): State | undefined {
          if (code !== marker) return nok(code);
          effects.enter(names.sequence);
          return seq(code);
        }
        function seq(code: Code): State | undefined {
          if (code === marker && size < 2) {
            size++;
            effects.consume(code);
            return seq;
          }
          if (size !== 2) return nok(code);
          effects.exit(names.sequence);
          return rest(code);
        }
        function rest(code: Code): State | undefined {
          if (code === null || markdownLineEnding(code)) return ok(code);
          if (markdownSpace(code)) {
            effects.enter('whitespace');
            return spaces(code);
          }
          return nok(code);
        }
        function spaces(code: Code): State | undefined {
          if (markdownSpace(code)) {
            effects.consume(code);
            return spaces;
          }
          effects.exit('whitespace');
          if (code === null || markdownLineEnding(code)) return ok(code);
          return nok(code);
        }
      }
    };

    /** Any pair of markers (used to reject `$$a$$ text` as a block). */
    const pairHere: Construct = {
      partial: true,
      tokenize(effects, ok, nok) {
        return start;
        function start(code: Code): State | undefined {
          if (code !== marker) return nok(code);
          effects.enter(names.sequence);
          effects.consume(code);
          return second;
        }
        function second(code: Code): State | undefined {
          if (code !== marker) return nok(code);
          effects.consume(code);
          effects.exit(names.sequence);
          return ok;
        }
      }
    };

    return start;

    function start(code: Code): State | undefined {
      if (code !== marker) return nok(code);
      const tail = self.events[self.events.length - 1];
      initialPrefix = tail && tail[1].type === 'linePrefix' ? tail[2].sliceSerialize(tail[1], true).length : 0;
      effects.enter(names.flow);
      effects.enter(names.fence);
      effects.enter(names.sequence);
      return sequenceOpen(code);
    }

    function sequenceOpen(code: Code): State | undefined {
      if (code === marker) {
        sizeOpen++;
        if (sizeOpen > 2) return nok(code);
        effects.consume(code);
        return sequenceOpen;
      }
      if (sizeOpen !== 2) return nok(code);
      // Decide now, on the opening line, whether a closing line exists: once the block crosses a
      // line ending it must not fail (see `closingLineAhead`).
      if (!closingLineAhead(marker, self.now().offset)) return nok(code);
      effects.exit(names.sequence);
      effects.exit(names.fence);
      return self.interrupt ? interruptStart(code) : lineContent(code);
    }

    /* -- interrupt check: only validate the opening line ------------------------------------ */

    function interruptStart(code: Code): State | undefined {
      if (code === null || markdownLineEnding(code)) return ok(code);
      if (code === marker) return effects.check(closeHere, ok, interruptMarker)(code);
      effects.enter(names.value);
      return interruptValue(code);
    }

    function interruptMarker(code: Code): State | undefined {
      return effects.check(pairHere, nok, interruptMarkerAsValue)(code);
    }

    function interruptMarkerAsValue(code: Code): State | undefined {
      effects.enter(names.value);
      effects.consume(code);
      return interruptValue;
    }

    function interruptValue(code: Code): State | undefined {
      if (code === null || markdownLineEnding(code)) {
        effects.exit(names.value);
        return ok(code);
      }
      if (code === BACKSLASH) {
        effects.consume(code);
        return interruptEscape;
      }
      if (code === marker) return effects.check(closeHere, ok, interruptValueMarker)(code);
      effects.consume(code);
      return interruptValue;
    }

    function interruptValueMarker(code: Code): State | undefined {
      return effects.check(pairHere, nok, interruptConsume)(code);
    }

    function interruptConsume(code: Code): State | undefined {
      effects.consume(code);
      return interruptValue;
    }

    function interruptEscape(code: Code): State | undefined {
      if (code === null || markdownLineEnding(code)) return interruptValue(code);
      effects.consume(code);
      return interruptValue;
    }

    /* -- full tokenization -------------------------------------------------------------------- */

    function lineContent(code: Code): State | undefined {
      // On the opening line an unclosed block is not a block (text instead). Past it, the block
      // ends where its container or the document ends, as a fenced code block does: failing
      // after a line ending would leave the container tokenizer out of step (lists and quotes
      // that follow would be read as paragraphs).
      if (code === null) return firstLine ? nok(code) : closeUnterminated(code);
      if (markdownLineEnding(code)) return effects.check(nonLazyContinuation, atBreak, closeUnterminated)(code);
      if (code === marker) return effects.check(closeHere, closeFence, markerAtLineStart)(code);
      effects.enter(names.value);
      return value(code);
    }

    function closeUnterminated(code: Code): State | undefined {
      effects.exit(names.flow);
      return ok(code);
    }

    function markerAtLineStart(code: Code): State | undefined {
      return firstLine ? effects.check(pairHere, nok, startValueWithMarker)(code) : startValueWithMarker(code);
    }

    function startValueWithMarker(code: Code): State | undefined {
      effects.enter(names.value);
      effects.consume(code);
      return value;
    }

    function value(code: Code): State | undefined {
      if (code === null || markdownLineEnding(code)) {
        effects.exit(names.value);
        return lineContent(code);
      }
      if (code === BACKSLASH) {
        effects.consume(code);
        return valueEscape;
      }
      if (code === marker) return effects.check(closeHere, endValueThenClose, valueMarker)(code);
      effects.consume(code);
      return value;
    }

    function valueEscape(code: Code): State | undefined {
      if (code === null || markdownLineEnding(code)) return value(code);
      effects.consume(code);
      return value;
    }

    function valueMarker(code: Code): State | undefined {
      // `$$a$$ text` on the opening line is inline math, not a block.
      return firstLine ? effects.check(pairHere, nok, consumeMarker)(code) : consumeMarker(code);
    }

    function consumeMarker(code: Code): State | undefined {
      effects.consume(code);
      return value;
    }

    function endValueThenClose(code: Code): State | undefined {
      effects.exit(names.value);
      return closeFence(code);
    }

    function closeFence(code: Code): State | undefined {
      effects.enter(names.fence);
      effects.enter(names.sequence);
      return closeSequence(code);
    }

    function closeSequence(code: Code): State | undefined {
      if (code === marker && sizeClose < 2) {
        sizeClose++;
        effects.consume(code);
        return closeSequence;
      }
      effects.exit(names.sequence);
      return markdownSpace(code) ? factorySpace(effects, closeAfter, 'whitespace')(code) : closeAfter(code);
    }

    function closeAfter(code: Code): State | undefined {
      effects.exit(names.fence);
      effects.exit(names.flow);
      return ok(code);
    }

    function atBreak(code: Code): State | undefined {
      firstLine = false;
      effects.enter('lineEnding');
      effects.consume(code);
      effects.exit('lineEnding');
      return lineStart;
    }

    function lineStart(code: Code): State | undefined {
      return initialPrefix > 0 && markdownSpace(code)
        ? factorySpace(effects, lineContent, 'linePrefix', initialPrefix + 1)(code)
        : lineContent(code);
    }
  }
}

export const mathFlow = createDelimitedFlow(DOLLAR, {
  flow: 'mathFlow',
  fence: 'mathFlowFence',
  sequence: 'mathFlowFenceSequence',
  value: 'mathFlowValue'
});

export const commentFlow = createDelimitedFlow(PERCENT, {
  flow: 'commentFlow',
  fence: 'commentFlowFence',
  sequence: 'commentFlowFenceSequence',
  value: 'commentFlowValue'
});

/* ------------------------------------------------------------------------------------------ */
/* Inline math                                                                                 */
/* ------------------------------------------------------------------------------------------ */

function previousNotMarker(marker: number) {
  return function (this: TokenizeContext, code: Code): boolean {
    const last = this.events[this.events.length - 1];
    return code !== marker || (last !== undefined && last[1].type === 'characterEscape');
  };
}

/**
 * An opening `$` may not follow another `$` (unless escaped) nor a letter or digit, so that
 * currency such as `R$10,00` or `US$20` never opens a formula.
 */
function previousMath(this: TokenizeContext, code: Code): boolean {
  if (!previousNotMarker(DOLLAR).call(this, code)) return false;
  if (code === null || code < 0) return true;
  return !/[\p{L}\p{N}]/u.test(String.fromCodePoint(code));
}

export const mathText: Construct = {
  name: 'mathText',
  previous: previousMath,
  tokenize(effects, ok, nok) {
    let sizeOpen = 0;
    let sizeClose = 0;
    let prevSpace = false;

    const closeCheck: Construct = {
      partial: true,
      tokenize(effects, ok, nok) {
        let size = 0;
        return start;
        function start(code: Code): State | undefined {
          if (code !== DOLLAR) return nok(code);
          if (sizeOpen === 1 && prevSpace) return nok(code);
          effects.enter('mathTextSequence');
          return seq(code);
        }
        function seq(code: Code): State | undefined {
          if (code === DOLLAR && size < sizeOpen) {
            size++;
            effects.consume(code);
            return seq;
          }
          effects.exit('mathTextSequence');
          if (size !== sizeOpen) return nok(code);
          // Pandoc/Obsidian rule: `$5 and $10` is not math.
          if (sizeOpen === 1 && code !== null && code >= 48 && code <= 57) return nok(code);
          return ok(code);
        }
      }
    };

    return start;

    function start(code: Code): State | undefined {
      effects.enter('mathText');
      effects.enter('mathTextSequence');
      return openSequence(code);
    }

    function openSequence(code: Code): State | undefined {
      if (code === DOLLAR) {
        if (sizeOpen === 2) return nok(code);
        sizeOpen++;
        effects.consume(code);
        return openSequence;
      }
      effects.exit('mathTextSequence');
      if (code === null) return nok(code);
      if (sizeOpen === 1 && markdownLineEndingOrSpace(code)) return nok(code);
      return between(code);
    }

    function between(code: Code): State | undefined {
      if (code === null) return nok(code);
      if (code === DOLLAR) return effects.check(closeCheck, close, dollarAsData)(code);
      if (markdownLineEnding(code)) {
        effects.enter('lineEnding');
        effects.consume(code);
        effects.exit('lineEnding');
        prevSpace = true;
        return between;
      }
      effects.enter('mathTextData');
      return data(code);
    }

    function data(code: Code): State | undefined {
      if (code === null || code === DOLLAR || markdownLineEnding(code)) {
        effects.exit('mathTextData');
        return between(code);
      }
      if (code === BACKSLASH) {
        effects.consume(code);
        prevSpace = false;
        return dataEscape;
      }
      effects.consume(code);
      prevSpace = markdownSpace(code);
      return data;
    }

    function dataEscape(code: Code): State | undefined {
      if (code === null || markdownLineEnding(code)) return data(code);
      effects.consume(code);
      prevSpace = false;
      return data;
    }

    function dollarAsData(code: Code): State | undefined {
      effects.enter('mathTextData');
      effects.consume(code);
      prevSpace = false;
      return data;
    }

    function close(code: Code): State | undefined {
      effects.enter('mathTextSequence');
      return closeSequence(code);
    }

    function closeSequence(code: Code): State | undefined {
      if (code === DOLLAR && sizeClose < sizeOpen) {
        sizeClose++;
        effects.consume(code);
        return closeSequence;
      }
      effects.exit('mathTextSequence');
      effects.exit('mathText');
      return ok(code);
    }
  }
};

/* ------------------------------------------------------------------------------------------ */
/* Inline comments %%...%%                                                                     */
/* ------------------------------------------------------------------------------------------ */

export const commentText: Construct = {
  name: 'commentText',
  previous: previousNotMarker(PERCENT),
  tokenize(effects, ok, nok) {
    let sizeOpen = 0;
    const pair: Construct = {
      partial: true,
      tokenize(effects, ok, nok) {
        return start;
        function start(code: Code): State | undefined {
          if (code !== PERCENT) return nok(code);
          effects.enter('commentTextSequence');
          effects.consume(code);
          return second;
        }
        function second(code: Code): State | undefined {
          if (code !== PERCENT) return nok(code);
          effects.consume(code);
          effects.exit('commentTextSequence');
          return ok;
        }
      }
    };
    return start;

    function start(code: Code): State | undefined {
      effects.enter('commentText');
      effects.enter('commentTextSequence');
      return open(code);
    }
    function open(code: Code): State | undefined {
      if (code === PERCENT && sizeOpen < 2) {
        sizeOpen++;
        effects.consume(code);
        return open;
      }
      if (sizeOpen !== 2) return nok(code);
      effects.exit('commentTextSequence');
      return between(code);
    }
    function between(code: Code): State | undefined {
      if (code === null) return nok(code);
      if (code === PERCENT) return effects.check(pair, closeStart, percentAsData)(code);
      if (markdownLineEnding(code)) {
        effects.enter('lineEnding');
        effects.consume(code);
        effects.exit('lineEnding');
        return between;
      }
      effects.enter('commentTextData');
      return data(code);
    }
    function data(code: Code): State | undefined {
      if (code === null || code === PERCENT || markdownLineEnding(code)) {
        effects.exit('commentTextData');
        return between(code);
      }
      effects.consume(code);
      return data;
    }
    function percentAsData(code: Code): State | undefined {
      effects.enter('commentTextData');
      effects.consume(code);
      return data;
    }
    function closeStart(code: Code): State | undefined {
      effects.enter('commentTextSequence');
      effects.consume(code);
      return closeSecond;
    }
    function closeSecond(code: Code): State | undefined {
      effects.consume(code);
      return closeEnd;
    }
    function closeEnd(code: Code): State | undefined {
      effects.exit('commentTextSequence');
      effects.exit('commentText');
      return ok(code);
    }
  }
};

/* ------------------------------------------------------------------------------------------ */
/* Wikilinks [[target#anchor|alias]] and embeds ![[...]]                                       */
/* ------------------------------------------------------------------------------------------ */

export const wikiLink: Construct = {
  name: 'wikiLink',
  tokenize(effects, ok, nok) {
    return start;

    function start(code: Code): State | undefined {
      effects.enter('wikiLink');
      effects.enter('wikiLinkMarker');
      if (code === EXCLAMATION) {
        effects.consume(code);
        return firstBracket;
      }
      return firstBracket(code);
    }
    function firstBracket(code: Code): State | undefined {
      if (code !== BRACKET_OPEN) return nok(code);
      effects.consume(code);
      return secondBracket;
    }
    function secondBracket(code: Code): State | undefined {
      if (code !== BRACKET_OPEN) return nok(code);
      effects.consume(code);
      effects.exit('wikiLinkMarker');
      return dataStart;
    }
    function dataStart(code: Code): State | undefined {
      if (code === null || markdownLineEnding(code) || code === BRACKET_OPEN || code === BRACKET_CLOSE) {
        return nok(code);
      }
      effects.enter('wikiLinkData');
      return data(code);
    }
    function data(code: Code): State | undefined {
      if (code === null || markdownLineEnding(code) || code === BRACKET_OPEN) return nok(code);
      if (code === BRACKET_CLOSE) {
        effects.exit('wikiLinkData');
        effects.enter('wikiLinkMarker');
        effects.consume(code);
        return closeSecond;
      }
      if (code === BACKSLASH) {
        effects.consume(code);
        return escape;
      }
      effects.consume(code);
      return data;
    }
    function escape(code: Code): State | undefined {
      if (code === null || markdownLineEnding(code)) return nok(code);
      effects.consume(code);
      return data;
    }
    function closeSecond(code: Code): State | undefined {
      if (code !== BRACKET_CLOSE) return nok(code);
      effects.consume(code);
      effects.exit('wikiLinkMarker');
      effects.exit('wikiLink');
      return ok;
    }
  }
};

/** Splits `target#anchor|alias` (with `\|` used inside tables). */
export function parseWikiTarget(raw: string): { target: string; anchor: string; alias: string } {
  const unescaped = raw.replace(/\\\|/g, '|');
  const pipe = unescaped.indexOf('|');
  const main = pipe >= 0 ? unescaped.slice(0, pipe) : unescaped;
  const alias = pipe >= 0 ? unescaped.slice(pipe + 1).trim() : '';
  const hash = main.indexOf('#');
  const target = (hash >= 0 ? main.slice(0, hash) : main).trim();
  const anchor = hash >= 0 ? main.slice(hash + 1).trim() : '';
  return { target, anchor, alias };
}

/* ------------------------------------------------------------------------------------------ */
/* Extensions                                                                                  */
/* ------------------------------------------------------------------------------------------ */

export interface ObsidianSyntaxOptions {
  comments?: boolean;
  wikilinks?: boolean;
}

export function obsidianMicromark(options: ObsidianSyntaxOptions = {}): MicromarkExtension {
  const flow: Record<number, Construct[]> = { [DOLLAR]: [mathFlow] };
  const text: Record<number, Construct[]> = { [DOLLAR]: [mathText] };
  if (options.comments !== false) {
    flow[PERCENT] = [commentFlow];
    text[PERCENT] = [commentText];
  }
  if (options.wikilinks !== false) {
    text[BRACKET_OPEN] = [wikiLink];
    text[EXCLAMATION] = [wikiLink];
  }
  return { flow, text };
}

export function obsidianFromMarkdown(): FromMarkdownExtension {
  let fences = 0;

  function enterMathFlow(this: CompileContext, token: Token): undefined {
    fences = 0;
    this.enter({ type: 'math', value: '', meta: null, data: {} } as any, token);
  }
  function exitMathFlowFence(this: CompileContext): undefined {
    fences++;
    if (fences === 1) this.buffer();
  }
  function exitData(this: CompileContext, token: Token): undefined {
    this.config.enter.data!.call(this, token);
    this.config.exit.data!.call(this, token);
  }
  function exitMathFlow(this: CompileContext, token: Token): undefined {
    const value = this.resume().replace(/^(\r?\n|\r)|(\r?\n|\r)$/g, '');
    const node = this.stack[this.stack.length - 1] as unknown as MathNode;
    this.exit(token);
    node.value = value;
  }
  function enterMathText(this: CompileContext, token: Token): undefined {
    this.enter({ type: 'inlineMath', value: '', data: {} } as any, token);
    this.buffer();
  }
  function exitMathText(this: CompileContext, token: Token): undefined {
    const value = this.resume();
    const node = this.stack[this.stack.length - 1] as unknown as InlineMathNode;
    const raw = this.sliceSerialize(token);
    this.exit(token);
    node.value = value;
    node.data = { ...(node.data ?? {}), double: raw.startsWith('$$') };
  }
  function enterComment(this: CompileContext, token: Token): undefined {
    this.enter({ type: 'obsidianComment', value: '' } as any, token);
  }
  function exitComment(this: CompileContext, token: Token): undefined {
    this.exit(token);
  }
  function enterWikiLink(this: CompileContext, token: Token): undefined {
    this.enter({ type: 'wikiLink', value: '', embed: false, target: '', anchor: '', alias: '' } as any, token);
  }
  function exitWikiLink(this: CompileContext, token: Token): undefined {
    const raw = this.sliceSerialize(token);
    const node = this.stack[this.stack.length - 1] as unknown as WikiLinkNode;
    this.exit(token);
    const embed = raw.startsWith('!');
    const inner = raw.slice(embed ? 3 : 2, -2);
    const parsed = parseWikiTarget(inner);
    node.value = inner;
    node.embed = embed;
    node.target = parsed.target;
    node.anchor = parsed.anchor;
    node.alias = parsed.alias;
  }

  return {
    canContainEols: ['inlineMath', 'math'] as any,
    enter: {
      mathFlow: enterMathFlow,
      mathText: enterMathText,
      commentFlow: enterComment,
      commentText: enterComment,
      wikiLink: enterWikiLink
    },
    exit: {
      mathFlow: exitMathFlow,
      mathFlowFence: exitMathFlowFence,
      mathFlowValue: exitData,
      mathText: exitMathText,
      mathTextData: exitData,
      commentFlow: exitComment,
      commentText: exitComment,
      wikiLink: exitWikiLink
    }
  };
}

/** unified plugin registering the extensions above on remark-parse. */
export function remarkObsidianSyntax(this: Processor, options: ObsidianSyntaxOptions = {}): void {
  const data = this.data() as any;
  (data.micromarkExtensions ??= []).push(obsidianMicromark(options));
  (data.fromMarkdownExtensions ??= []).push(obsidianFromMarkdown());
}
