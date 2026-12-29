import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { describeViolation, failingViolations, type Theme } from './axe-report';

/** Both colour modes of the app, which follows `prefers-color-scheme` (docs/design/tokens.md). */
export const themes: readonly Theme[] = ['light', 'dark'];

// WCAG 2.2 AA is the target (docs/design/accessibility.md). `best-practice` is left out: it holds advice, not criteria.
const wcagTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/**
 * Resolves when every finite animation and transition has ended, so axe reads the colours a person sees. Switching
 * the colour mode starts a colour transition on most elements, and a route change starts one on the sidebar's current
 * item; the transitions begin on the next frame, so it waits for two frames before it looks for them.
 */
async function settle(page: Page): Promise<void> {
  await page.evaluate(() =>
    new Promise<void>((frame) => requestAnimationFrame(() => requestAnimationFrame(() => frame()))).then(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((animation) => animation.effect?.getComputedTiming().iterations !== Number.POSITIVE_INFINITY)
          .map((animation) => animation.finished.catch(() => undefined)),
      ),
    ),
  );
}

/** How often a screen is scanned again because something moved during the scan. The last scan counts either way. */
const SCANS = 5;

/**
 * Settles the page and runs `scan`. When a fade starts during the scan (the "Syncing…" line comes in a moment after a page
 * load), axe reads a half-faded text as too faint, so the scan is thrown away and done again on the settled page. What is
 * too faint at rest is found by every scan.
 */
async function scanAtRest<Result>(page: Page, scan: () => Promise<Result>): Promise<Result> {
  for (let attempt = 1; ; attempt += 1) {
    await settle(page);
    const moved = await page.evaluateHandle(() => {
      const seen = { moved: false };
      const note = () => {
        seen.moved = true;
      };
      document.addEventListener('transitionrun', note, { capture: true, once: true });
      document.addEventListener('animationstart', note, { capture: true, once: true });
      // What began after the page had settled and before these listeners were there sends them no event.
      seen.moved = document
        .getAnimations()
        .some((animation) => animation.effect?.getComputedTiming().iterations !== Number.POSITIVE_INFINITY);
      return seen;
    });
    const result = await scan();
    const again = await moved.evaluate((seen) => seen.moved);
    await moved.dispose();
    if (!again || attempt === SCANS) return result;
  }
}

/**
 * Runs axe on what the page shows now, once in the light mode and once in the dark mode, and answers every serious or
 * critical finding as text, `screen` naming the screen so a finding says where to look. Leaves the page in the colour
 * mode it had before. Pass `include` to scan one part of the page, such as an open dialog.
 */
export async function seriousAxeFindings(
  page: Page,
  screen: string,
  options: { include?: string } = {},
): Promise<string[]> {
  const before = await page.evaluate(() => (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  const findings: string[] = [];
  try {
    for (const theme of themes) {
      await page.emulateMedia({ colorScheme: theme });
      let builder = new AxeBuilder({ page }).withTags(wcagTags);
      if (options.include) builder = builder.include(options.include);
      const scan = builder;
      const results = await scanAtRest(page, () => scan.analyze());
      for (const violation of failingViolations(results)) findings.push(describeViolation(screen, theme, violation));
    }
  } finally {
    await page.emulateMedia({ colorScheme: before });
  }
  return findings;
}

/**
 * Fails the test on any serious or critical axe finding of the screen as it is now, in either colour mode (#217).
 * Call it at the end of a step, when the screen is in the state to check (a dialog open, a list loaded): it does not
 * wait for the app, only for animations. The failure is soft: the test goes on to the next screen, so one run lists
 * the findings of every screen.
 */
export async function expectNoSeriousAxeViolations(
  page: Page,
  screen: string,
  options: { include?: string } = {},
): Promise<void> {
  const findings = await seriousAxeFindings(page, screen, options);
  expect.soft(findings, `Serious or critical axe findings:\n${findings.join('\n')}`).toEqual([]);
}
