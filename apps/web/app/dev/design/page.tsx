import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { CSSProperties } from 'react';
import dark from '../../../tokens/dark.json';
import dimensions from '../../../tokens/dimensions.json';
import light from '../../../tokens/light.json';
import { listTokens, type Token } from '../../../tokens/list';
import motion from '../../../tokens/motion.json';
import type from '../../../tokens/type.json';
import { CatalogHeader } from '../components/catalog-header';
import { Specimen } from '../components/specimen';

export const metadata: Metadata = { title: 'Design system · Thrustq' };

const modes = listTokens(dark);
const lightValues = new Map(listTokens(light).map((token) => [token.cssName, token.value]));
const inGroup = (tokens: Token[], group: string) => tokens.filter((token) => token.path[0] === group);
/** Lurt's own, not tokens of ours: the smallest marks, inner boxes, nested boxes, the outer cards, controls. */
const radii = ['rounded-xs', 'rounded-md', 'rounded-lg', 'rounded-xl', 'rounded-control'];
const shadows = ['shadow-soft-2', 'shadow-soft-4', 'shadow-soft-5', 'shadow-elevation-6'];
const sizes = listTokens(dimensions);
const textStyles = Object.keys(type.type);

/** One row per token: a sample, its Figma name, its CSS variable and its value. */
function Rows({ tokens, sample }: { tokens: Token[]; sample?: (token: Token) => CSSProperties }) {
  return (
    <ul className="flex flex-col gap-1 max-md:gap-3">
      {tokens.map((token) => (
        <li key={token.cssName} className="flex flex-wrap items-center gap-x-3 gap-y-1 wrap-anywhere">
          {sample && <span aria-hidden className="shrink-0 bg-accent-focus" style={sample(token)} />}
          <span className="w-sidebar text-text-primary">{token.figmaName}</span>
          <code className="w-sidebar">{token.cssName}</code>
          <span className="text-text-tertiary">{token.value}</span>
        </li>
      ))}
    </ul>
  );
}

/** The design tokens; the coded components are on `/dev/components`. Not part of the production app. */
export default function DesignPage() {
  if (process.env.NODE_ENV === 'production') notFound();

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-2 p-2">
      <CatalogHeader title="Design system" current="/dev/design" />

      <Specimen title="Colors">
        <p className="mb-3">The swatch is in the theme of the page. Values are dark, then light.</p>
        <ul className="flex flex-col gap-1 max-md:gap-3">
          {modes.map((token) => (
            <li key={token.cssName} className="flex flex-wrap items-center gap-x-3 gap-y-1 wrap-anywhere">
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
      </Specimen>

      <Specimen title="Typography">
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
      </Specimen>

      <Specimen title="Spacing">
        <Rows tokens={inGroup(sizes, 'space')} sample={(token) => ({ width: `var(${token.cssName})`, height: 12 })} />
      </Specimen>

      <Specimen title="Radii">
        <ul className="flex flex-wrap gap-3">
          {radii.map((radius) => (
            <li key={radius} className={`grid size-20 place-items-center bg-surface-group-header ${radius}`}>
              {radius.slice('rounded-'.length)}
            </li>
          ))}
        </ul>
      </Specimen>

      <Specimen title="Sizes">
        <Rows tokens={inGroup(sizes, 'size')} sample={(token) => ({ width: `var(${token.cssName})`, height: 12 })} />
      </Specimen>

      <Specimen title="Shadows">
        <ul className="flex flex-wrap gap-6 p-3">
          {shadows.map((shadow) => (
            <li key={shadow} className={`rounded-lg bg-surface-overlay p-4 ${shadow}`}>
              {shadow}
            </li>
          ))}
        </ul>
      </Specimen>

      <Specimen title="Motion">
        <Rows tokens={listTokens(motion)} />
      </Specimen>
    </main>
  );
}
