import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// What is kept out of a page's first load (#609, docs/guides/performance.md, "Bundle budget"). A static import chain
// from any page or layout would put it back, and the route budget has room enough to let that pass. So the chains are
// followed here, from every file of `app/`, the way the build follows them: static imports and `require()`, not
// `import()`.

const root = path.join(import.meta.dirname, '..');
const ISSUE_PAGE = 'app/(app)/[workspace]/issue/[issue]/page.tsx';

/** What a file imports when it loads. An import of types only is gone from the build. */
function staticImports(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
  const typesOnly = (elements: ts.NodeArray<ts.ImportSpecifier | ts.ExportSpecifier>) =>
    elements.length > 0 && elements.every((element) => element.isTypeOnly);
  // `require()` is bundled like a static import, wherever in the file it is.
  const required: string[] = [];
  const findRequired = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'require') {
      const [specifier] = node.arguments;
      if (specifier && ts.isStringLiteralLike(specifier)) required.push(specifier.text);
    }
    ts.forEachChild(node, findRequired);
  };
  findRequired(source);
  const imported = source.statements.flatMap((statement) => {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      const named = clause?.namedBindings;
      const onlyTypes =
        clause?.isTypeOnly || (!clause?.name && named && ts.isNamedImports(named) && typesOnly(named.elements));
      return onlyTypes ? [] : [(statement.moduleSpecifier as ts.StringLiteral).text];
    }
    if (ts.isExportDeclaration(statement) && statement.moduleSpecifier) {
      const clause = statement.exportClause;
      const onlyTypes = statement.isTypeOnly || (clause && ts.isNamedExports(clause) && typesOnly(clause.elements));
      return onlyTypes ? [] : [(statement.moduleSpecifier as ts.StringLiteral).text];
    }
    return [];
  });
  return [...imported, ...required];
}

const resolve = (from: string, specifier: string) => {
  const base = path.resolve(path.dirname(from), specifier);
  // `./x.js` may be written for `x.ts`.
  const bare = base.replace(/\.jsx?$/, '');
  return [base, `${bare}.ts`, `${bare}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')].find(
    (candidate) => existsSync(candidate) && statSync(candidate).isFile(),
  );
};

/** The pages reach much the same files, and parsing them is the slow part: each one is parsed once. */
const parsed = new Map<string, string[]>();
const importsOf = (file: string) => {
  let imports = parsed.get(file);
  if (!imports) {
    imports = staticImports(file);
    parsed.set(file, imports);
  }
  return imports;
};

/** The files a file brings with it, each with the chain of files that leads to it, and their packages the same way. */
function reach(entry: string) {
  const chains = new Map([[path.join(root, entry), [entry]]]);
  const packages = new Map<string, string>();
  // A `Map` also visits what is added while it is walked.
  for (const [file, chain] of chains) {
    if (!/\.tsx?$/.test(file)) continue;
    for (const specifier of importsOf(file)) {
      if (!specifier.startsWith('.')) {
        if (!packages.has(specifier)) packages.set(specifier, chain.join(' → '));
        continue;
      }
      const next = resolve(file, specifier);
      // A generated file that is not there in a fresh clone has nothing of ours behind it.
      if (next && !chains.has(next)) chains.set(next, [...chain, path.relative(root, next)]);
    }
  }
  return { files: [...chains.keys()].map((file) => path.relative(root, file).split(path.sep).join('/')), packages };
}

const packagesOf = (entry: string) => reach(entry).packages;

/** Every file of the app that the build may start from, the development pages aside. */
const entries = readdirSync(path.join(root, 'app'), { recursive: true, encoding: 'utf8' })
  .map((file) => path.join('app', file).split(path.sep).join('/'))
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\./.test(file) && !file.startsWith('app/dev/'));

/** The pages and layouts whose first load has a package matching `heavy`, with the imports that bring it. */
const bringing = (heavy: RegExp, except: readonly string[] = []) =>
  entries
    .filter((entry) => !except.includes(entry))
    .flatMap((entry) => [...packagesOf(entry)].filter(([name]) => heavy.test(name)).map(([, chain]) => chain));

const renderer = /^(react-markdown|mdast-util-gfm|micromark-extension-gfm|remark-parse|unified)$/;
const dragLibrary = /^@dnd-kit\//;

describe('the walk', () => {
  it('reads `require()` and a `.js` name for a TypeScript file', () => {
    const fixture = path.join(mkdtempSync(path.join(tmpdir(), 'lazy-bundles-')), 'a.ts');
    writeFileSync(fixture, "export const b = () => require('./b.js');\nimport type { C } from './c';\n");
    expect(staticImports(fixture)).toEqual(['./b.js']);
    expect(resolve(path.join(root, 'components/x.ts'), './markdown.js')).toBe(
      path.join(root, 'components/markdown.tsx'),
    );
    rmSync(path.dirname(fixture), { recursive: true });
  });
});

describe('first load', () => {
  it('has the Markdown renderer only on the issue view', () => {
    expect(entries).toContain(ISSUE_PAGE);
    expect(bringing(renderer, [ISSUE_PAGE])).toEqual([]);
    // The walk finds it where it belongs, so an empty answer above means something.
    expect([...packagesOf(ISSUE_PAGE).keys()]).toContain('react-markdown');
  });

  it('has the code highlighter and the emoji list on no page', () => {
    for (const lazy of ['lib/markdown/highlight.ts', 'lib/editor/emoji-data.ts']) {
      expect(existsSync(path.join(root, lazy))).toBe(true);
      expect(entries.filter((entry) => reach(entry).files.includes(lazy))).toEqual([]);
    }
  });

  it('has the invite dialog on no page', () => {
    const lazy = 'components/invite-dialog.tsx';
    expect(existsSync(path.join(root, lazy))).toBe(true);
    expect(entries.filter((entry) => reach(entry).files.includes(lazy))).toEqual([]);
  });

  it('has the create project and create team dialogs on no page', () => {
    for (const lazy of ['components/create-project-dialog.tsx', 'components/create-team-dialog.tsx']) {
      expect(existsSync(path.join(root, lazy))).toBe(true);
      expect(entries.filter((entry) => reach(entry).files.includes(lazy))).toEqual([]);
    }
  });

  it('has the CSV import and export on no page', () => {
    for (const lazy of ['components/import-csv-dialog.tsx', 'lib/csv/import-issues.ts', 'lib/csv/export-issues.ts']) {
      expect(existsSync(path.join(root, lazy))).toBe(true);
      expect(entries.filter((entry) => reach(entry).files.includes(lazy))).toEqual([]);
    }
  });

  it('has no local database or sync engine on the sign-in pages', () => {
    const lazy = ['lib/local-db/open.ts', 'lib/sync/engine.ts'];
    for (const page of ['app/layout.tsx', 'app/sign-in/page.tsx', 'app/sign-in/confirm/page.tsx']) {
      expect(entries).toContain(page);
      expect(reach(page).files.filter((file) => lazy.includes(file))).toEqual([]);
      expect([...packagesOf(page).keys()]).not.toContain('dexie');
    }
    // The walk finds them behind the session gate, so an empty answer above means something.
    expect(reach('lib/auth/session-gate.tsx').files).toEqual(expect.arrayContaining(lazy));
  });

  it('has the board’s drag library on no page', () => {
    expect(bringing(dragLibrary)).toEqual([]);
    expect([...packagesOf('components/issue-board.tsx').keys()]).toContain('@dnd-kit/react');
  });
});
