// Moves class names from Thrustq's old spacing scale (a bare number is a pixel: `p-16`) to Tailwind's and Lurt's
// (a bare number is 0.25rem: `p-4`). For branches that still have the old scale: run it on their own files before they
// merge `redesign/lurt`. It is not idempotent, so it asks for the files, and skips tests, whose ids look like classes.
//   node scripts/spacing-codemod.ts <file or folder>...            rewrites the files
//   node scripts/spacing-codemod.ts --check <file or folder>...    only compares, and lists what it would change
//
// Tailwind itself says what a class is: its scanner finds the candidates, and a candidate is on the scale when its CSS
// changes with `--spacing`. Each new class is compiled too, and must give the same pixels at a 16 px root font.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

type DesignSystem = { candidatesToCss: (candidates: string[]) => (string | null)[] };
type Scanner = {
  getCandidatesWithPositions: (input: { content: string; extension: string }) => {
    candidate: string;
    position: number;
  }[];
};

const root = path.join(import.meta.dirname, '..');
// Both are parts of `@tailwindcss/postcss`, which is what the app builds with.
const requireFromPostcss = createRequire(createRequire(import.meta.url).resolve('@tailwindcss/postcss'));
const { __unstable__loadDesignSystem } = (await import(requireFromPostcss.resolve('@tailwindcss/node'))) as {
  __unstable__loadDesignSystem: (css: string, options: { base: string }) => Promise<DesignSystem>;
};
const oxide = (await import(requireFromPostcss.resolve('@tailwindcss/oxide'))) as unknown as {
  Scanner: new (options: object) => Scanner;
};

const names = ['header', 'row', 'sidebar-item', 'sidebar', 'col-id', 'col-date', 'button', 'button-sm', 'input'];
const system = (spacing: string) =>
  __unstable__loadDesignSystem(
    `@import "tailwindcss"; @theme { --spacing: ${spacing}; ${names.map((name) => `--spacing-${name}: 1em;`).join('')} }`,
    { base: root },
  );
const [pixels, quarters] = await Promise.all([system('1px'), system('0.25rem')]);

/** The CSS with every multiple of `--spacing` written out in pixels, and without the selector, which names the class. */
const resolved = (css: string, unit: number) =>
  css
    .replace(/^\s*[^@\s].*\{$/gm, '')
    .replace(/calc\(var\(--spacing\) \* (-?[\d.]+)\)/g, (_, times) => `${Number(times) * unit}px`)
    .replace(/var\(--spacing\)/g, `${unit}px`);

const known = new Map<string, string | null>();
/** The class on the new scale, or `null` when the class has nothing to do with it. */
function moved(candidate: string): string | null {
  const cached = known.get(candidate);
  if (cached !== undefined) return cached;
  let next: string | null = null;
  const before = pixels.candidatesToCss([candidate])[0];
  if (before?.includes('var(--spacing)')) {
    // The number at the end, before an `!` of importance.
    const name = candidate.replace(
      /-(\d+(?:\.\d+)?)(!?)$/,
      (_, value, important) => `-${Number(value) / 4}${important}`,
    );
    const after = name === candidate ? null : quarters.candidatesToCss([name])[0];
    if (!after || resolved(after, 4) !== resolved(before, 1)) {
      throw new Error(`${candidate}: move it by hand (${name} does not give the same size).`);
    }
    next = name;
  }
  known.set(candidate, next);
  return next;
}

const isSource = (file: string) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file);
const filesIn = (target: string): string[] =>
  statSync(target).isDirectory()
    ? readdirSync(target, { recursive: true, encoding: 'utf8' })
        .map((file) => path.join(target, file))
        .filter(isSource)
    : [target];

const args = process.argv.slice(2);
const check = args.includes('--check');
const files = args.filter((arg) => arg !== '--check').flatMap(filesIn);
const scanner = new oxide.Scanner({});
const changes = new Map<string, number>();
let changedFiles = 0;

for (const file of files) {
  const source = readFileSync(file, 'utf8');
  // Positions are in bytes.
  let bytes = Buffer.from(source);
  const found = scanner
    .getCandidatesWithPositions({ content: source, extension: path.extname(file).slice(1) })
    .toSorted((a, b) => b.position - a.position);
  let touched = false;
  for (const { candidate, position } of found) {
    const next = moved(candidate);
    if (next === null) continue;
    const start = Buffer.byteLength(source.slice(0, position));
    const end = start + Buffer.byteLength(candidate);
    if (bytes.subarray(start, end).toString() !== candidate) throw new Error(`${file}: lost ${candidate}.`);
    bytes = Buffer.concat([bytes.subarray(0, start), Buffer.from(next), bytes.subarray(end)]);
    changes.set(`${candidate} -> ${next}`, (changes.get(`${candidate} -> ${next}`) ?? 0) + 1);
    touched = true;
  }
  if (!touched) continue;
  changedFiles += 1;
  if (!check) writeFileSync(file, bytes);
}

if (check)
  for (const [change, count] of [...changes].toSorted()) console.log(`${String(count).padStart(4)}  ${change}`);
const uses = [...changes.values()].reduce((sum, count) => sum + count, 0);
console.log(`${uses} uses of ${changes.size} classes in ${changedFiles} files${check ? ' would change' : ' changed'}.`);
