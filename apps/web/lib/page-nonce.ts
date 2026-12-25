/**
 * The nonce of this page's Content Security Policy (proxy.ts), for a library that adds a `<style>` element of its own:
 * without it the policy refuses the element. The browser hides the attribute from selectors and `getAttribute`, the
 * `nonce` property still answers. Undefined on the server, and in development, where the policy asks for none.
 */
export function pageNonce(): string | undefined {
  if (typeof document === 'undefined') return undefined;
  return document.querySelector<HTMLScriptElement>('script[nonce]')?.nonce || undefined;
}
