// What the HTML of every email shares. Emails use tables and inline styles, which mail clients understand.

const htmlEntities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** For text that goes into HTML, attributes included. */
export const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (character) => htmlEntities[character] as string);

export const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
export const monospace = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';
