import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Every variable a deployment reads or sets has its name in `.env.example` and in the setup guide (#142). The names
// come from the three places that define them: the API's config schema, the Railway file, and the backup script.

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), 'utf8');

const config = read('apps/api/src/config/config.ts');
const schemaBody = config.slice(
  config.indexOf('const envSchema = z.object({'),
  config.indexOf('/** The validated environment'),
);
const fromConfig = [...schemaBody.matchAll(/^ {2}([A-Z][A-Z0-9_]+): /gm)].map((match) => match[1] as string);
const fromRailway = [...read('.railway/railway.ts').matchAll(/^ {6,}([A-Z][A-Z0-9_]+): /gm)].map(
  (match) => match[1] as string,
);
const fromBackup = [...read('scripts/db-backup/backup.sh').matchAll(/\$\{?((?:R2|BACKUP)_[A-Z0-9_]+)/g)].map(
  (match) => match[1] as string,
);
// Derived inside the script from R2_ACCOUNT_ID, and an optional override of it.
const names = [...new Set([...fromConfig, ...fromRailway, ...fromBackup])].sort();

const example = read('.env.example');
const guide = read('docs/guides/setup.md');

describe('the production variables', () => {
  it('are found in the sources', () => {
    // A rename of the patterns above would make the checks below pass on nothing.
    expect(names).toEqual(
      expect.arrayContaining(['DATABASE_URL', 'RESEND_API_KEY', 'TRUSTED_PROXY_HOPS', 'R2_BUCKET']),
    );
    expect(fromConfig.length).toBeGreaterThan(15);
    expect(fromRailway.length).toBeGreaterThan(10);
  });

  it.each(names)('%s is in .env.example', (name) => {
    expect(example).toMatch(new RegExp(`^#? ?${name}=`, 'm'));
  });

  it.each(names)('%s is in the setup guide', (name) => {
    expect(guide).toContain(`\`${name}\``);
  });
});
