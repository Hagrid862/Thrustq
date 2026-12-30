/** Enough for the widest row, and little enough to go through for every row drawn. */
const READ = 600;
const SHOWN = 240;

/** A comment as one line of plain text: mentions as `@name`, without pictures, link addresses and Markdown's marks. */
export function commentLine(markdown: string): string {
  const text = markdown
    .slice(0, READ)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[((?:\\.|[^\]\\])*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:```.*|>+|#{1,6}\s|[-*+]\s(?:\[[ xX]\]\s)?|\d+\.\s)/gm, '')
    .replace(/(\*\*|__|~~|`)(?=\S)(.+?)\1/g, '$2')
    .replace(/\\([\\[\]<|`*_~])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  const characters = [...text];
  return characters.length > SHOWN ? `${characters.slice(0, SHOWN).join('')}…` : text;
}
