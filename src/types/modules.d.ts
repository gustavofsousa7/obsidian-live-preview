declare module 'hyphen/pt' {
  interface HyphenOptions {
    hyphenChar?: string;
    minWordLength?: number;
    debug?: boolean;
  }
  const hyphen: {
    hyphenateSync(text: string, options?: HyphenOptions): string;
    hyphenate(text: string, options?: HyphenOptions): Promise<string>;
  };
  export default hyphen;
}
