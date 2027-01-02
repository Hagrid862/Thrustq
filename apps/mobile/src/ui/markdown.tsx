import { Markdown } from '@lurtia/lurt-native/markdown';

// Text that anyone with write access can put in an issue or a comment. An image in it would be fetched as soon as it
// is read, telling its server who opened it and when, so none is loaded: it becomes a link, as the web app does.
const noImages = () => false;

export function IssueMarkdown({ children }: { children: string }) {
  return <Markdown allowImage={noImages}>{children}</Markdown>;
}
