import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { CSSProperties, ReactNode } from 'react';
import dark from '../../../tokens/dark.json';
import dimensions from '../../../tokens/dimensions.json';
import light from '../../../tokens/light.json';
import { listTokens, type Token } from '../../../tokens/list';
import motion from '../../../tokens/motion.json';
import type from '../../../tokens/type.json';

export const metadata: Metadata = { title: 'Design system · Thrustq' };

const modes = listTokens(dark);
const lightValues = new Map(listTokens(light).map((token) => [token.cssName, token.value]));
const inGroup = (tokens: Token[], group: string) => tokens.filter((token) => token.path[0] === group);
/** Lurt's own, not tokens of ours: the smallest marks, inner boxes, nested boxes, the outer cards, controls. */
const radii = ['rounded-xs', 'rounded-md', 'rounded-lg', 'rounded-xl', 'rounded-control'];
const shadows = ['shadow-soft-1', 'shadow-soft-4', 'shadow-soft-5', 'shadow-elevation-6'];
const sizes = listTokens(dimensions);
const textStyles = Object.keys(type.type);

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-border-default bg-surface-panel p-4 shadow-soft-1">
      <h2 className="mb-3 text-section text-text-primary">{title}</h2>
      {children}
    </section>
  );
}

/** One row per token: a sample, its Figma name, its CSS variable and its value. */
function Rows({ tokens, sample }: { tokens: Token[]; sample?: (token: Token) => CSSProperties }) {
  return (
    <ul className="flex flex-col gap-1">
      {tokens.map((token) => (
        <li key={token.cssName} className="flex flex-wrap items-center gap-3">
          {sample && <span aria-hidden className="shrink-0 bg-accent-focus" style={sample(token)} />}
          <span className="w-sidebar text-text-primary">{token.figmaName}</span>
          <code className="w-sidebar">{token.cssName}</code>
          <span className="text-text-tertiary">{token.value}</span>
        </li>
      ))}
    </ul>
  );
}

/** Tokens and, as they are built, the coded components. Not part of the production app. */
export default function DesignPage() {
  if (process.env.NODE_ENV === 'production') notFound();

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-2 p-2">
      <h1 className="p-2 text-issue-title text-text-primary">Design system</h1>

      <Section title="Colors">
        <p className="mb-3">The swatch follows the system theme. Values are dark, then light.</p>
        <ul className="flex flex-col gap-1">
          {modes.map((token) => (
            <li key={token.cssName} className="flex flex-wrap items-center gap-3">
              <span
                aria-hidden
                className="size-6 shrink-0 rounded-md border border-border-strong"
                style={{ background: `var(${token.cssName})` }}
              />
              <span className="w-sidebar text-text-primary">{token.figmaName}</span>
              <code className="w-sidebar">{token.cssName}</code>
              <span className="text-text-tertiary">
                {token.value} · {lightValues.get(token.cssName)}
              </span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Typography">
        <ul className="flex flex-col gap-3">
          {textStyles.map((style) => (
            <li key={style} className="flex flex-wrap items-baseline gap-3">
              <code className="w-sidebar">text-{style}</code>
              <span
                className="text-text-primary"
                style={{
                  fontSize: `var(--type-${style}-size)`,
                  lineHeight: `var(--type-${style}-line-height)`,
                  fontWeight: `var(--type-${style}-weight)`,
                  letterSpacing: `var(--type-${style}-tracking)`,
                }}
              >
                WEB-42 Fix the sync queue
              </span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Spacing">
        <Rows tokens={inGroup(sizes, 'space')} sample={(token) => ({ width: `var(${token.cssName})`, height: 12 })} />
      </Section>

      <Section title="Radii">
        <ul className="flex flex-wrap gap-3">
          {radii.map((radius) => (
            <li key={radius} className={`grid size-20 place-items-center border border-border-strong ${radius}`}>
              {radius.slice('rounded-'.length)}
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Sizes">
        <Rows tokens={inGroup(sizes, 'size')} sample={(token) => ({ width: `var(${token.cssName})`, height: 12 })} />
      </Section>

      <Section title="Shadows">
        <ul className="flex flex-wrap gap-6 p-3">
          {shadows.map((shadow) => (
            <li key={shadow} className={`rounded-lg bg-surface-overlay p-4 ${shadow}`}>
              {shadow}
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Motion">
        <Rows tokens={listTokens(motion)} />
      </Section>

      <Section title="Components">
        <p>
          The coded components are on <a href="/dev/components">/dev/components</a>.
        </p>
      </Section>
    </main>
  );
}
