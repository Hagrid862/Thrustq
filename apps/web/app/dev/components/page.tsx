import { readdir } from 'node:fs/promises';
import path from 'node:path';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ComponentType } from 'react';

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

/** The coded components in their variants and states. Not part of the production app. */
export default async function ComponentsPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  const sections = await loadSections();

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-8 p-8">
      <h1 className="p-8 text-issue-title text-text-primary">Components</h1>
      <p className="px-8">
        Hover, press and Tab through them. Tokens are on <a href="/dev/design">/dev/design</a>.
      </p>
      {sections.map(({ name, Section }) => (
        <Section key={name} />
      ))}
    </main>
  );
}
