# Cycles

> Epic [#147](https://github.com/Hagrid862/Thrustq/issues/147), first issue [#419](https://github.com/Hagrid862/Thrustq/issues/419). The rules are decisions P1 to P3 of the [post-MVP roadmap](../roadmap-post-mvp.md#cycles-147). The MVP scope had cycles as [Later](mvp-scope.md); they come after the MVP.

A **cycle** is a stretch of whole weeks in which a team plans its work: its sprint. Cycles start and end on their own, and issues that are not finished move on to the next one. The word was reserved in the [glossary](glossary.md); it now means only this.

## Rules

- **A cycle belongs to one team (P1).** An owner turns cycles on per team in team settings, with a length of 1 to 4 weeks and the day a cycle starts on. Cycles are off by default. Thrustq keeps the current cycle and the next two.
- **Numbers and names (P1).** Cycles are numbered per team from 1 ("Cycle 1", "Cycle 2", …) and the number never changes. A cycle may also have a name; without one it is shown as "Cycle {number}".
- **Days, not times (P1).** A cycle has a first and a last day, whole days in UTC. The last day belongs to the cycle, so a 2-week cycle that starts on Monday 14 December ends on Sunday 27 December, and the next one starts on Monday 28 December. A person in another time zone sees the same dates.
- **An issue is in at most one cycle (P2),** and only in a cycle of the team that owns its project. Any member who can see the issue sets it. The mutation is `issue.set_cycle` (offline; `issue.create` takes a `cycle_id` too), and a cycle of another team is refused with `invalid_cycle`. Moving the issue to a project of another team clears its cycle, recorded in Activity as a `cycle_changed` entry that names no cycle ([#421](https://github.com/Hagrid862/Thrustq/issues/421)).
- **Rollover (P3).** When a cycle ends, its issues that are not Done or Canceled move to the next cycle, by a background job ([#425](https://github.com/Hagrid862/Thrustq/issues/425)). Activity has a person on every entry, so the entry names the owner who last changed the team's cycle settings (`team.cycle_settings_by`). It has its own kind, `cycle_rollover`, and reads "Moved to Cycle 5 (rollover)", not as that owner's own change.
- **Turning cycles off (P3)** keeps the current and the past cycles readable, and any upcoming cycle that already has issues. It removes the upcoming cycles that have no issues.

## What the settings do

Only an owner changes them, and only while online (`team.set_cycle_settings`). A setting left out keeps its value; setting everything to what it already is changes nothing.

| Change | What happens |
| --- | --- |
| Turn on | The settings are stored, and Thrustq creates the **current cycle** and **the next two**. The current cycle starts on the latest start day on or before today and ends a full length after it (so a Wednesday that follows a Monday start day opens a cycle that began two days ago). If the last cycle that was kept ended after that start day, the new one starts the day after it instead and is shorter, so two cycles never overlap. Cycles that were kept from an earlier time are reused first and numbering goes on from the highest number. |
| New length | Applies from the next cycle that has not started. The running cycle keeps its dates. The cycles that have not started keep their numbers and their issues and get new dates. |
| New start day | Same rule. The next cycle that has not started begins on the first new start day after the running cycle ends, so a change can leave a few days between two cycles that belong to none. |
| Turn off | Cycles that have not started and have no issue are removed. Everything else stays and stays readable. The length and the start day stay stored for the next time. |

A cycle that has started is never changed by the settings, only by renaming it (`cycle.rename`, owners, online; `name: null` removes the name, an empty string is refused).

## Who sees cycles

Cycle rows are **team data**, delivered like the team itself ([sync scopes](../architecture/data-model.md#sync-scopes)): the members of the team and the owners of the workspace get them, nobody else. A person outside the team receives no cycle and no cycle name. The leak suite checks it.

## Open points

Decided in the first issue so that work could go on; Nikodem can change any of them:

1. A change of the start day can leave **days between two cycles** that belong to no cycle. The alternative is to shorten or stretch the running cycle, which would change dates people already planned by.
2. With no cycle running, the new current cycle starts on the **latest start day** on or before today, not on a fixed grid of cycles from the first one. A team that turns cycles on on a Friday with Monday starts opens a cycle that began four days ago.
3. **Turning off keeps the current cycle**, not only the past ones: it is running, and its issues still belong to it.
4. A new cycle takes **the highest existing number plus one**. A cycle that was removed before it started (turning off) leaves no trace, so its number can be used again by the next one. A cycle that started is never removed, so a number that was ever shown to a person as a running or past cycle stays with it.
5. A cycle made **shorter than its length** because a kept cycle ended after the latest start day (see the table). The alternative is to start it on the next start day and leave today in no cycle.

Decided in [#421](https://github.com/Hagrid862/Thrustq/issues/421), where P2 says nothing:

6. **An issue can be put in a cycle of a team that has cycles turned off,** and in **a cycle that has already ended.** P2 only requires the cycle to be the issue's team's. The cycle pages ([#427](https://github.com/Hagrid862/Thrustq/issues/427)) and the picker ([#426](https://github.com/Hagrid862/Thrustq/issues/426)) decide what to offer; the rule on the server stays this loose until you say otherwise.
7. **The entry for a cycle cleared by a move names no cycle** (`{ from: null, to: null, reason: 'moved' }`), so the new team's people never receive an id of a cycle of the old team. Earlier `cycle_changed` entries of the issue keep their cycle ids, which resolve to nothing for them: the sentence says "a cycle". The same is true today of `parent_changed`, whose ids of the old project's issues go along with a moved issue. The alternative is to leave those ids out of the history too, which would mean rewriting entries.
8. **A cycle of a team the person can't see is `not_found`,** not `invalid_cycle`: the same rule as a parent in a project they can't see.
9. **The [workspace export](../guides/workspace-export.md) does not carry `cycle_id` yet.** The file still has no cycles (the format needs a new `version`); a follow-up issue adds it.
10. **An issue created offline in a cycle can be lost with it.** `issue.create` with a `cycle_id` anchors on the cycle (the dangling rule, as for `parent_id`). If an owner turns cycles off before that create reaches the server and the cycle was an empty upcoming one, the cycle is deleted, the queued create is dropped, and the notice reads "you no longer have access". Cycles are removed more often than parents, so the wording or the rule (drop only the cycle, keep the issue) may be worth changing.

## Related

- Data: [`cycle`, `team` columns and `issue.cycle_id`](../architecture/data-model.md#cycle).
- Sync: decisions [47](../architecture/sync-protocol.md#decisions-made-here) and 49, vectors `18-cycles` and `20-issue-cycles`.
