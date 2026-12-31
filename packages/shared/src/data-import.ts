// Import of issues from GitHub and Linear in the app (docs/guides/import-in-app.md): the contract of `/api/imports`.
import { z } from 'zod';
import { labelColorSchema } from './issue.js';
import { issuePrioritySchema } from './issue-priority.js';
import { issueStatusSchema } from './issue-status.js';
import { uuidSchema } from './sync/types.js';

export const importSourceSchema = z.enum(['github', 'linear']);
export type ImportSourceKind = z.infer<typeof importSourceSchema>;

/**
 * `connected`: the token is checked and a repository or team is to be picked. `scanning`: the source is being read for
 * the preview. `ready`: the preview waits for the mapping. `importing`: the issues are being made. The last three are
 * final, and an import in one of them holds no token.
 */
export const importStatusSchema = z.enum(['connected', 'scanning', 'ready', 'importing', 'done', 'failed', 'canceled']);
export type ImportStatus = z.infer<typeof importStatusSchema>;

export const FINAL_IMPORT_STATUSES = ['done', 'failed', 'canceled'] as const satisfies readonly ImportStatus[];
export const isFinalImportStatus = (status: ImportStatus): boolean =>
  (FINAL_IMPORT_STATUSES as readonly ImportStatus[]).includes(status);

/** Why an import failed. Never carries anything the source sent. */
export const importErrorCodeSchema = z.enum([
  'token_rejected',
  'no_access',
  'not_found',
  'rate_limited',
  'source_unavailable',
  'too_large',
  'not_allowed',
  'project_unavailable',
  'expired',
  'internal',
]);
export type ImportErrorCode = z.infer<typeof importErrorCodeSchema>;

export const IMPORT_TOKEN_MAX_LENGTH = 512;
export const IMPORT_MAX_ISSUES = 10_000;
export const IMPORT_MAX_COMMENTS = 50_000;
export const IMPORT_MAX_LABELS = 1000;
export const IMPORT_MAX_PEOPLE = 1000;
export const IMPORT_MAX_STATES = 200;

const sourceKeySchema = z.string().min(1).max(200);

/** A repository (GitHub) or a team (Linear) to import from. */
export const importContainerSchema = z.object({ id: sourceKeySchema, name: z.string(), private: z.boolean() });
export type ImportContainer = z.infer<typeof importContainerSchema>;

export const importPreviewSchema = z.object({
  counts: z.object({
    issues: z.number().int(),
    comments: z.number().int(),
    subIssues: z.number().int(),
    alreadyImported: z.number().int(),
    pullRequestsSkipped: z.number().int(),
  }),
  states: z.array(
    z.object({ key: sourceKeySchema, name: z.string(), count: z.number().int(), suggested: issueStatusSchema }),
  ),
  labels: z.array(
    z.object({ key: sourceKeySchema, name: z.string(), color: labelColorSchema, count: z.number().int() }),
  ),
  /** The assignees of the source. `suggestedUserId`: the member whose email or name matches. */
  people: z.array(
    z.object({
      key: sourceKeySchema,
      name: z.string(),
      count: z.number().int(),
      suggestedUserId: uuidSchema.nullable(),
    }),
  ),
  /** The first issues, as the source has them. */
  sample: z.array(
    z.object({
      ref: z.string(),
      title: z.string(),
      stateKey: sourceKeySchema,
      assigneeKey: sourceKeySchema.nullable(),
      labelKeys: z.array(sourceKeySchema),
      priority: issuePrioritySchema.nullable(),
      imported: z.boolean(),
    }),
  ),
});
export type ImportPreview = z.infer<typeof importPreviewSchema>;

export const importPhaseSchema = z.enum(['queued', 'reading', 'labels', 'issues', 'relations']);
export type ImportPhase = z.infer<typeof importPhaseSchema>;

export const importProgressSchema = z.object({
  phase: importPhaseSchema,
  /** Of the phase `issues`: issues handled and in all. While reading, `done` counts what was read and `total` is 0. */
  done: z.number().int(),
  total: z.number().int(),
});
export type ImportProgress = z.infer<typeof importProgressSchema>;

export const IMPORT_FAILURE_LIMIT = 50;

export const importReportSchema = z.object({
  issuesCreated: z.number().int(),
  issuesSkipped: z.number().int(),
  commentsCreated: z.number().int(),
  labelsCreated: z.number().int(),
  /** Assignees left out because they can't see the destination project. */
  unassigned: z.number().int(),
  failed: z.number().int(),
  /** The first failures: the source's own ID of the issue (`#12`, `ENG-12`) and a code. */
  failures: z.array(z.object({ ref: z.string(), reason: z.string() })),
});
export type ImportReport = z.infer<typeof importReportSchema>;

export const dataImportSchema = z.object({
  id: uuidSchema,
  source: importSourceSchema,
  status: importStatusSchema,
  /** Whether the person asking made it: only they can continue it, as it works with their token. */
  mine: z.boolean(),
  containers: z.array(importContainerSchema),
  container: z.string().nullable(),
  projectId: uuidSchema.nullable(),
  preview: importPreviewSchema.nullable(),
  progress: importProgressSchema.nullable(),
  report: importReportSchema.nullable(),
  error: importErrorCodeSchema.nullable(),
  createdAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});
export type DataImport = z.infer<typeof dataImportSchema>;

export const dataImportSummarySchema = dataImportSchema.pick({
  id: true,
  source: true,
  status: true,
  mine: true,
  container: true,
  report: true,
  error: true,
  createdAt: true,
  finishedAt: true,
});
export type DataImportSummary = z.infer<typeof dataImportSummarySchema>;

export const dataImportListSchema = z.object({ imports: z.array(dataImportSummarySchema) });
export type DataImportList = z.infer<typeof dataImportListSchema>;

export const createDataImportSchema = z.strictObject({
  source: importSourceSchema,
  /** A personal access token of GitHub or a personal API key of Linear. Stored encrypted until the import ends. */
  token: z
    .string()
    .trim()
    .min(10)
    .max(IMPORT_TOKEN_MAX_LENGTH)
    .regex(/^[\x21-\x7e]+$/, 'A token has no spaces or special characters'),
});
export type CreateDataImport = z.infer<typeof createDataImportSchema>;

export const scanDataImportSchema = z.strictObject({ containerId: sourceKeySchema });
export type ScanDataImport = z.infer<typeof scanDataImportSchema>;

export const startDataImportSchema = z.strictObject({
  /** The project the issues are made in. */
  projectId: uuidSchema,
  /** A state left out takes the suggested status. `statusId`: a status of the project's team. */
  statuses: z
    .array(z.strictObject({ key: sourceKeySchema, status: issueStatusSchema, statusId: uuidSchema.optional() }))
    .max(IMPORT_MAX_STATES),
  /** A label left out is matched by name, or made when the workspace has none of that name. */
  labels: z
    .array(
      z.discriminatedUnion('action', [
        z.strictObject({ key: sourceKeySchema, action: z.literal('map'), labelId: uuidSchema }),
        z.strictObject({ key: sourceKeySchema, action: z.literal('skip') }),
      ]),
    )
    .max(IMPORT_MAX_LABELS),
  /** A person left out is assigned to nobody. */
  people: z.array(z.strictObject({ key: sourceKeySchema, userId: uuidSchema })).max(IMPORT_MAX_PEOPLE),
});
export type StartDataImport = z.infer<typeof startDataImportSchema>;

export const dataImportParamsSchema = z.object({ importId: uuidSchema });
export type DataImportParams = z.infer<typeof dataImportParamsSchema>;
