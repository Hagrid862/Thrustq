import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { describeViolation, failingViolations, type Theme } from './axe-report';

/** Both colour modes of the app, which follows `prefers-color-scheme` (docs/design/tokens.md). */
export const themes: readonly Theme[] = ['light', 'dark'];

// WCAG 2.2 AA is the target (docs/design/accessibility.md). `best-practice` is left out: it holds advice, not criteria.
const wcagTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

// `label-content-name-mismatch` (WCAG 2.5.3, an experimental axe rule) is off. It compares the whole visible text with the
// accessible name, so it flags a decorative shortcut hint ("P" after "No priority", `aria-hidden`, exposed through
// `aria-keyshortcuts`) and a count after a name ("In Progress 0" for "In Progress, 0 issues"), where the visible *label*
// is in the name. Label in name is reviewed by hand instead (the testing checklist in docs/design/accessibility.md).
const disabledRules = ['label-content-name-mismatch'];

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
      await settle(page);
      let builder = new AxeBuilder({ page }).withTags(wcagTags).disableRules(disabledRules);
      if (options.include) builder = builder.include(options.include);
      const results = await builder.analyze();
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
