'use client';

import { Card, TabLink, TabLinks } from '@lurtia/lurt';
import Link from 'next/link';
import { themeIcons } from '../../../components/appearance-dialog';
import { SegmentedControl } from '../../../components/segmented-control';
import { setThemeChoice, themeChoices, themeNames } from '../../../lib/theme';
import { useThemeChoice } from '../../../lib/use-theme';

const pages = [
  { href: '/dev/components', label: 'Components' },
  { href: '/dev/design', label: 'Tokens' },
  { href: '/dev/issue-list', label: 'Issue list' },
  { href: '/dev/board', label: 'Board' },
];

const themes = themeChoices.map((value) => ({ value, label: themeNames[value], icon: themeIcons[value] }));

/** The header card of the catalog's pages: the title, the other development pages and the theme to look at them in. */
export function CatalogHeader({ title, current }: { title: string; current: string }) {
  const theme = useThemeChoice();
  return (
    <Card
      render={<header />}
      className="flex-row flex-wrap items-center gap-x-4 gap-y-2 bg-surface-panel p-3 shadow-soft-4"
    >
      <h1 className="m-0 mr-auto pl-1 text-issue-title text-text-primary">{title}</h1>
      <SegmentedControl label="Theme" options={themes} value={theme} onValueChange={setThemeChoice} iconOnly />
      <TabLinks
        variant="pill"
        aria-label="Development pages"
        className="max-w-full basis-full max-md:[&_a]:px-2.5 max-md:[&>div]:w-full max-md:[&>div]:gap-0 max-md:[&_a]:grow"
      >
        {pages.map(({ href, label }) => (
          <TabLink key={href} active={href === current} render={<Link href={href} />}>
            {label}
          </TabLink>
        ))}
      </TabLinks>
    </Card>
  );
}
