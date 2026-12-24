import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import type { Processor } from 'unified';

/**
 * GitHub's Markdown (autolinks, footnotes, strikethrough, tables, task lists), for reading only. This is `remark-gfm`
 * without its serializer: the app never writes a tree back as Markdown, and the package brings one with it, which was
 * about 5 kB of the issue page's first load (#774).
 */
export function remarkGfmParse(this: Processor): void {
  const data = this.data();
  data.micromarkExtensions ??= [];
  data.micromarkExtensions.push(gfm());
  data.fromMarkdownExtensions ??= [];
  data.fromMarkdownExtensions.push(gfmFromMarkdown());
}
