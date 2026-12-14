# Architecture decision records

One decision per file, numbered in order: `0001-short-title.md`. See the [docs conventions](../../README.md#conventions).

## Index

| # | Decision | Status | Issue |
| --- | --- | --- | --- |
| [0001](0001-native-apps-approach.md) | Native apps approach | Accepted (2026-12-06) | [#11](https://github.com/Hagrid862/Thrustq/issues/11) |
| [0002](0002-offline-and-sync-model.md) | Offline and sync model | Accepted (2026-12-06), engine: own protocol (2026-12-07) | [#12](https://github.com/Hagrid862/Thrustq/issues/12) |
| [0003](0003-backend-and-database.md) | Backend framework and database | Accepted (2026-12-07) | [#30](https://github.com/Hagrid862/Thrustq/issues/30) |

## Status

| Status | Meaning |
| --- | --- |
| **Proposed** | Written and recommended, waiting for the owner. Not binding yet. |
| **Accepted** | Decided. Code and docs follow it. |
| **Superseded** | Replaced by a newer ADR (linked). Kept for history, not edited further. |

Only the status line and links change after an ADR is accepted. A changed decision is a new ADR that supersedes the old one.

## Template

```markdown
# NNNN. Title

> Issue: [#N Title](link) · **Status:** Proposed · **Date:** YYYY-MM-DD

## Context
What is going on, and which constraints apply.

## Decision drivers
What matters most, in order.

## Options considered
Each option with pros, cons and risks.

## Decision
What we do, and why. Proposed until the owner accepts it.

## Consequences
Good, bad, and when to revisit.
```
