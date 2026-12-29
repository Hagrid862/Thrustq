import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { Card } from '@lurtia/lurt';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ComponentType } from 'react';
import { buttonClass } from '../../../components/button';
import { CatalogHeader } from './catalog-header';

export const metadata: Metadata = { title: 'Components · Thrustq' };

/**
 * Every file in `./sections` is one component's specimen, shown in file name order. Adding a
 * component means adding a file there; nothing on this page changes, so parallel work doesn't conflict.
 */
async function loadSections() {
  const directory = path.join(process.cwd(), 'app/dev/components/sections');
  const files = (await readdir(directory)).filter((file) => /^[a-z0-9-]+\.tsx$/.test(file)).sort();
  return Promise.all(
    files.map(async (file) => {
      const name = file.replace(/\.tsx$/, '');
      const section: { default: ComponentType } = await import(`./sections/${name}.tsx`);
      return { name, Section: section.default };
    }),
  );
}

/** "filter-chip" → "Filter chip". */
const linkText = (name: string) => (name.charAt(0).toUpperCase() + name.slice(1)).replaceAll('-', ' ');

/** The coded components in their variants and states. Not part of the production app. */
export default async function ComponentsPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  const sections = await loadSections();

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-2 p-2 motion-safe:[html:has(&)]:scroll-smooth">
      <CatalogHeader title="Components" current="/dev/components" />
      <Card render={<nav aria-label="Components" />} className="bg-surface-panel p-3 shadow-soft-4">
        <p className="m-0 px-1 text-small text-text-tertiary">Hover, press and Tab through them.</p>
        <ul className="flex flex-wrap gap-1">
          {sections.map(({ name }) => (
            <li key={name}>
              <a href={`#${name}`} className={buttonClass('secondary', 'small')}>
                {linkText(name)}
              </a>
            </li>
          ))}
        </ul>
      </Card>
      {sections.map(({ name, Section }) => (
        <div key={name} id={name} className="scroll-mt-2">
          <Section />
        </div>
      ))}
    </main>
  );
}
