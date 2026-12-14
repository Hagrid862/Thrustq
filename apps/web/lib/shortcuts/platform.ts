/** Whether `⌘` is the command key here (macOS, iOS, iPadOS). Elsewhere it is `Ctrl` (glossary, "IDs and shortcuts"). */
export function isApplePlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const { userAgentData } = navigator as { userAgentData?: { platform?: string } };
  return /mac|iphone|ipad|ipod|ios/i.test(userAgentData?.platform || navigator.platform || '');
}
