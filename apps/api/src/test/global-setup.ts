import { randomBytes } from 'node:crypto';
import type { TestProject } from 'vitest/node';
import { applyMigrations } from '../database/migrate.js';
import { databaseUrl, withAdminConnection } from './postgres.js';

/**
 * Runs once per `vitest` run: creates a template database and applies the migrations to it.
 * Each test file then copies the template into its own database (see `setupTestDatabase`).
 * DATABASE_URL is used only to create and drop these databases; its own data is never read or written.
 */
export default async function setup(project: TestProject) {
  const adminUrl = process.env.DATABASE_URL;
  if (!adminUrl) {
    if (process.env.CI) throw new Error('DATABASE_URL is required in CI: the database tests must run');
    console.warn('DATABASE_URL is not set: database tests are skipped. Start one with `docker compose up -d --wait`.');
    project.provide('testDatabase', null);
    return;
  }

  // Unique per run, so two runs against the same server (two worktrees, say) don't collide.
  const template = `thrustq_test_template_${randomBytes(6).toString('hex')}`;
  await withAdminConnection(adminUrl, (client) => client.query(`create database "${template}"`));
  try {
    await applyMigrations(databaseUrl(adminUrl, template));
  } catch (error) {
    await dropDatabase(adminUrl, template);
    throw error;
  }
  project.provide('testDatabase', { adminUrl, template });

  return () => dropDatabase(adminUrl, template);
}

function dropDatabase(adminUrl: string, name: string) {
  return withAdminConnection(adminUrl, (client) => client.query(`drop database if exists "${name}" with (force)`));
}

declare module 'vitest' {
  export interface ProvidedContext {
    /** Null when DATABASE_URL is not set locally: database tests are skipped. */
    testDatabase: { adminUrl: string; template: string } | null;
  }
}
