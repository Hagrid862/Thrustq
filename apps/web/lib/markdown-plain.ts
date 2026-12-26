/**
 * Markdown as plain words, for a line that only quotes a text (a search snippet): the marks go, the words stay. It is
 * not a parser: what it misses stays as written, which a snippet can live with. Every pattern is bounded, as a
 * description may be 100,000 characters.
 */
export function plainMarkdown(text: string): string {
  return (
    text
      // Code fences with their language, rules and table separator rows: nothing to read in them.
      .replace(/^[ \t]{0,8}(?:```|~~~)[^\n]*$/gm, '')
      .replace(/^[ \t]{0,3}(?:[-*_][ \t]{0,2}){3,}$/gm, '')
      .replace(/^[ \t]{0,8}\|?[ \t]{0,8}:?-{3,}[-| :\t]*$/gm, '')
      // Images and links keep their text; a mention is a link too.
      .replace(/!?\[([^[\]\n]{0,1000})\]\([^)\n]{0,2000}\)/g, '$1')
      .replace(/<\/?(?:details|summary|br|sub|sup|kbd)\b[^<>\n]{0,100}>/gi, ' ')
      // What starts a line: quote marks, a heading, a list marker and its checkbox.
      .replace(/^[ \t]{0,3}(?:>[ \t]?){1,16}/gm, '')
      .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '')
      .replace(/^[ \t]{0,16}(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, '')
      .replace(/^[ \t]{0,8}\|[^\n]*$/gm, (row) => row.replace(/\|/g, ' '))
      // Emphasis and code marks. `_` and a lone `*` stay inside a word or between spaces.
      .replace(/~~|\*\*|(?<![\p{L}\p{N}_])__|__(?![\p{L}\p{N}_])|`/gu, '')
      .replace(/(?<![\p{L}\p{N}*])\*(?=[^\s*])|(?<=[^\s*])\*(?![\p{L}\p{N}*])/gu, '')
      .replace(/\\([\\*_{}[\]()#+\-.!>~|])/g, '$1')
  );
}
