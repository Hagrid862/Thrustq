/** One document as a Markdown file (#710). The links to its attached files stay as they are in the text. */
export function downloadMarkdown(title: string, content: string): void {
  const name = title.replace(/[/\\:*?"<>|\p{Cc}]+/gu, ' ').trim() || 'document';
  const url = URL.createObjectURL(new Blob([`# ${title}\n\n${content}\n`], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name.slice(0, 80)}.md`;
  link.click();
  URL.revokeObjectURL(url);
}
