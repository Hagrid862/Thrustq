# API

NestJS 12 (ADR 0003). Every route is under `/api`: the web app forwards `/api/*` here, so there is no CORS.

## Layout

One module per domain area, each in its own folder under `src/`:

| Folder      | What                                                                                                  |
| ----------- | ----------------------------------------------------------------------------------------------------- |
| `config/`   | The environment, validated with zod at start-up. Inject `CONFIG`; never read `process.env` elsewhere. |
| `database/` | The PostgreSQL connection. Drizzle and migrations go here.                                            |
| `common/`   | Cross-cutting pieces: the validation pipe, the error filter, request IDs and request logging.         |
| `health/`   | `GET /api/health`, used by Railway and the smoke test.                                                |
| `example/`  | A template route with a shared schema and the not-found rule. Delete it once real routes exist.       |

`app.module.ts` imports the modules. `app.ts` has the settings shared by the server and the tests, and the OpenAPI document. `main.ts` starts the server.

A new area (for example `issues/`) gets `issues.module.ts`, a controller and a service, and is imported in `app.module.ts`.

## Routes

- **Validation:** every `@Body`, `@Query` and `@Param` takes a zod schema from `packages/shared`: `@Body({ schema: createExampleSchema })`. A test fails when one is missing.
- **Responses:** describe the success response with its schema: `@ApiOkResponse({ standardSchema: exampleSchema })`. A test fails when one is missing.
- **OpenAPI:** `openapi.json` is generated from the code and committed. Update it with `pnpm --filter @thrustq/api test -u`. `pnpm build` fails when a schema can't be converted to OpenAPI (for example a `.transform()` or `z.date()`), so the contract is never silently incomplete.

## Errors

Every error has one body, `apiErrorSchema` in `packages/shared`:

```json
{
  "code": "validation_failed",
  "message": "The request is not valid",
  "issues": [{ "path": ["title"], "message": "Too small" }],
  "requestId": "…"
}
```

- Throw Nest's HTTP exceptions (`NotFoundException`, `ConflictException`, …). The filter in `common/errors.ts` picks the code from the status.
- **Something the caller can't see is not found.** Throw `NotFoundException`, never `ForbiddenException`: the answer must not reveal that it exists. Every 404 has the same body. Use 403 only for something the caller can see but may not change.
- Unexpected errors are logged with their stack and answered with a generic 500.

## Configuration

Environment variables are listed in `.env.example` at the repository root and checked by `src/config/config.ts`. Invalid values always stop the server; production also requires `DATABASE_URL`. Error messages name the variable, never its value.

## Logs

Nest's logger, as JSON lines in production. Each request gets an ID (kept from an incoming `x-request-id` header if it looks safe, otherwise generated), returned in the `x-request-id` header and in error bodies. One line per request has the method, the path, the status and the duration.

Never log headers, query strings, bodies, tokens or codes. Never put a secret in a path: paths are logged.
