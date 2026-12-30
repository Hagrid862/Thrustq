# Cycles

> Epic [#147](https://github.com/Hagrid862/Thrustq/issues/147), first issue [#419](https://github.com/Hagrid862/Thrustq/issues/419). The rules are decisions P1 to P3 of the [post-MVP roadmap](../roadmap-post-mvp.md#cycles-147). The MVP scope had cycles as [Later](mvp-scope.md); they come after the MVP.

A **cycle** is a stretch of whole weeks in which a team plans its work: its sprint. Cycles start and end on their own, and issues that are not finished move on to the next one. The word was reserved in the [glossary](glossary.md); it now means only this.

## Rules

- **A cycle belongs to one team (P1).** An owner turns cycles on per team in team settings, with a length of 1 to 8 weeks and the day a cycle starts on, and can add a cooldown of 1 to 4 weeks after each cycle ([#705](https://github.com/Hagrid862/Thrustq/issues/705)). Cycles are off by default. Thrustq keeps the current cycle and the next two.
- **Numbers and names (P1).** Cycles are numbered per team from 1 ("Cycle 1", "Cycle 2", …) and the number never changes. A cycle may also have a name; without one it is shown as "Cycle {number}".
- **Days, not times (P1).** A cycle has a first and a last day, whole days in UTC. The last day belongs to the cycle, so a 2-week cycle that starts on Monday 14 December ends on Sunday 27 December, and the next one starts on Monday 28 December. A person in another time zone sees the same dates.
- **An issue is in at most one cycle (P2),** and only in a cycle of the team that owns its project. Any member who can see the issue sets it. The mutation is `issue.set_cycle` (offline; `issue.create` takes a `cycle_id` too), and a cycle of another team is refused with `invalid_cycle`. Moving the issue to a project of another team clears its cycle, recorded in Activity as a `cycle_changed` entry that names no cycle ([#421](https://github.com/Hagrid862/Thrustq/issues/421)).
- **Rollover (P3).** When a cycle ends, its issues that are not Done or Canceled move to the next cycle (archived and deleted ones stay, [issue lifecycle](issue-lifecycle.md)), by a background job ([#425](https://github.com/Hagrid862/Thrustq/issues/425)). Activity has a person on every entry, so the entry names the owner who last changed the team's cycle settings (`team.cycle_settings_by`). It has its own kind, `cycle_rollover`, and reads "Moved to Cycle 5 (rollover)", not as that owner's own change. The job runs hourly ([setup](../guides/setup.md#the-cycle-job)); it also creates the missing upcoming cycles, so a team always has the current cycle and the next two.
- **Cooldown.** Weeks without a cycle after each one. The next cycle starts on the first start day after them. During a cooldown no cycle is current, and unfinished issues move to the next cycle, as between any two cycles.
- **Auto-add.** When an owner turns it on, an issue that gets an active status (In progress or In review) and is in no cycle joins the running one, with a `cycle_changed` entry. So does an issue created with such a status and no cycle, and one the [GitHub automation](../guides/github.md) starts.
- **Turning cycles off (P3)** keeps the current and the past cycles readable, and any upcoming cycle that already has issues. It removes the upcoming cycles that have no issues.

## What the settings do

Only an owner changes them, and only while online (`team.set_cycle_settings`). A setting left out keeps its value; setting everything to what it already is changes nothing.

| Change | What happens |
| --- | --- |
| Turn on | The settings are stored, and Thrustq creates the **current cycle** and **the next two**. The current cycle starts on the latest start day on or before today and ends a full length after it (so a Wednesday that follows a Monday start day opens a cycle that began two days ago). If the last cycle that was kept ended after that start day, the new one starts the day after it instead and is shorter, so two cycles never overlap. Cycles that were kept from an earlier time are reused first and numbering goes on from the highest number. |
| New length | Applies from the next cycle that has not started. The running cycle keeps its dates. The cycles that have not started keep their numbers and their issues and get new dates. |
| New start day | Same rule. The next cycle that has not started begins on the first new start day after the running cycle ends, so a change can leave a few days between two cycles that belong to none. |
| New cooldown (`team.set_cycle_options`) | Same rule as a new length. |
| Auto-add on or off (`team.set_cycle_options`) | Applies to statuses changed from now on. Issues that are already in progress stay where they are. |
| Turn off | Cycles that have not started and have no issue are removed. Everything else stays and stays readable. The length and the start day stay stored for the next time. |

**On a day between two cycles** (see open point 1; with a cooldown, every day of it) a change of the length, the start day or the cooldown does what the job does on such a day: the planned cycles keep their dates and no cycle is made for that day; only missing upcoming cycles are added at the end, with the new settings ([#504](https://github.com/Hagrid862/Thrustq/issues/504)). The cycles already planned after the next one take the new settings when the next one starts. Turning cycles on is not affected: it always gives a current cycle (the "Turn on" row).

A cycle that has started is never changed by the settings. A cycle that turning cycles on makes the current one takes the new dates even if an owner had set its dates by hand, and they are then no longer hand-set.

## What an owner does with one cycle

All of these are online.

| Action | What happens |
| --- | --- |
| Rename (`cycle.rename`) | `name: null` removes the name, an empty string is refused. |
| Describe (`cycle.set_description`) | Markdown, on any cycle, over ones too. Empty removes it. |
| New dates (`cycle.set_dates`) | For a cycle that has not started, of a team with cycles on. The first day is after today (at most two years ahead) and after the cycle before; the cycle is at most 8 weeks. The dates are then kept when the settings change. The cycles after it move along; one with dates set by hand moves only when the cycle before it grows into it, then to the next day without a cooldown, and stays as long as it was. |
| End early (`cycle.end`) | For the running cycle of a team with cycles on, from its second day. Yesterday becomes its last day and its unfinished issues move on at once, each with a `cycle_rollover` entry by the person who ended it. Without a cooldown the next cycle starts today and runs to the end of a full length from the next start day; with 8-week cycles, where that would be more than 56 days, it ends a week sooner. One with dates set by hand keeps its last day, or its length where keeping the day would make it more than 56 days. With a cooldown the next one comes after it. |

## Who sees cycles

Cycle rows are **team data**, delivered like the team itself ([sync scopes](../architecture/data-model.md#sync-scopes)): the members of the team and the owners of the workspace get them, nobody else. A person outside the team receives no cycle and no cycle name. The leak suite checks it.

## Open points

Decided in the first issue so that work could go on; Nikodem can change any of them:

1. A change of the start day can leave **days between two cycles** that belong to no cycle. The alternative is to shorten or stretch the running cycle, which would change dates people already planned by. A settings change made on such a day does not move the planned cycles ([#504](https://github.com/Hagrid862/Thrustq/issues/504)), so the next cycle keeps its old length and start day; the alternative is to give the planned cycles new dates from their new start days, still without making a cycle for that day.
2. With no cycle running, the new current cycle starts on the **latest start day** on or before today, not on a fixed grid of cycles from the first one. A team that turns cycles on on a Friday with Monday starts opens a cycle that began four days ago.
3. **Turning off keeps the current cycle**, not only the past ones: it is running, and its issues still belong to it.
4. A new cycle takes **the highest existing number plus one**. A cycle that was removed before it started (turning off) leaves no trace, so its number can be used again by the next one. A cycle that started is never removed, so a number that was ever shown to a person as a running or past cycle stays with it.
5. A cycle made **shorter than its length** because a kept cycle ended after the latest start day (see the table). The alternative is to start it on the next start day and leave today in no cycle.

Decided in [#421](https://github.com/Hagrid862/Thrustq/issues/421), where P2 says nothing:

6. **An issue can be put in a cycle of a team that has cycles turned off,** and in **a cycle that has already ended.** P2 only requires the cycle to be the issue's team's. The cycle pages ([#427](https://github.com/Hagrid862/Thrustq/issues/427)) and the picker ([#426](https://github.com/Hagrid862/Thrustq/issues/426)) decide what to offer; the rule on the server stays this loose until you say otherwise.
7. **The entry for a cycle cleared by a move names no cycle** (`{ from: null, to: null, reason: 'moved' }`), so the new team's people never receive an id of a cycle of the old team. Earlier `cycle_changed` entries of the issue keep their cycle ids, which resolve to nothing for them: the sentence says "a cycle". The same is true today of `parent_changed`, whose ids of the old project's issues go along with a moved issue. The alternative is to leave those ids out of the history too, which would mean rewriting entries.
8. **A cycle of a team the person can't see is `not_found`,** not `invalid_cycle`: the same rule as a parent in a project they can't see.
9. **The [workspace export](../guides/workspace-export.md) carries cycles ([#473](https://github.com/Hagrid862/Thrustq/issues/473)).** Each team's cycle settings, the `cycles` list (every stored cycle of a team the person sees, so the ids in `cycle_changed` and `cycle_rollover` entries resolve) and each issue's `cycleId`. This made the format `version` `2`, although the guide's rule is that adding a member does not bump it: a version 1 file has no `cycleId`, and that must not read as "in no cycle". The alternative is to keep `version` at 1 and let a reader tell by the presence of `cycles`.
10. **An issue created offline in a cycle can be lost with it.** `issue.create` with a `cycle_id` anchors on the cycle (the dangling rule, as for `parent_id`). If an owner turns cycles off before that create reaches the server and the cycle was an empty upcoming one, the cycle is deleted, the queued create is dropped, and the notice reads "you no longer have access". Cycles are removed more often than parents, so the wording or the rule (drop only the cycle, keep the issue) may be worth changing. The create issue form's Cycle chip ([#426](https://github.com/Hagrid862/Thrustq/issues/426)) is the first screen where a person can reach this, because it offers the upcoming cycles too; the alternative is to offer only the running cycle in the chip while offline.

Decided in [#426](https://github.com/Hagrid862/Thrustq/issues/426) (team settings and the picker), where P1 and P2 say nothing about the screens. There is no Figma frame: the screens follow [components](../design/components.md) and the existing settings pages and pickers.

11. **The picker offers the running and the upcoming cycles of a team that has cycles on,** nothing else. An over cycle is not offered, and a team with cycles off offers none (point 6 is only what the server accepts). An issue that is already in an over cycle, or in a cycle of a team that has since turned cycles off, still shows it in the Cycle row and in the picker's checked row, and can leave it ("No cycle", "Remove from cycle"). The alternative is to offer every cycle of the team, over ones too.
12. **The Cycle row is there while the team has cycles on or the issue is in a cycle.** An issue in no cycle of a team with cycles off has no Cycle row, no "Add to cycle…" and no chip in the create issue form. From the keyboard: Enter on the row, or `⌘K` → "Add to cycle…" (`⇧C`, as in Linear) and "Remove from cycle".
13. **Team settings keep the length and the start day editable while cycles are off.** They stay stored for the next time cycles are turned on (see "What the settings do"), and the list shows the running and upcoming cycles that remain after turning off.
14. **Moving the create issue form to a project of another team drops its cycle,** with a line under the form that says so, as it does for an assignee who can't see the new project.
15. **Renaming from the list** (`cycle.rename`, online): an empty field takes the name off (`name: null`), so the cycle reads "Cycle {number}" again. Only the running and upcoming cycles are listed.

Decided in [#425](https://github.com/Hagrid862/Thrustq/issues/425) (the job), where P3 says nothing:

16. **After downtime an issue moves straight to the next cycle,** the first one that has not ended, with one entry, from the cycle it was in. The alternative is to hop cycle by cycle, one entry for each cycle that ended in between, which is what a job that never stopped would have written. On a day that belongs to no cycle (open point 1) that cycle is the next to start, and the job does not turn it into a cycle for that day.
17. **Issues in an archived project are not rolled over,** because an archived project is read-only: they stay in the ended cycle. The alternative is to move them too.
18. **A team with cycles off is not rolled over,** and its ended cycles keep their issues. A team that turns cycles on again has them moved by the first run.
19. **The entry's person is whoever last changed the settings,** even if they have left the workspace or are no longer an owner (the entry then reads like any entry of a former member; the web line shows no name for a rollover anyway).
20. **Cycles end at 00:00 UTC,** so people in other time zones see the move at a different local hour, up to an hour late.

Decided in [#427](https://github.com/Hagrid862/Thrustq/issues/427) (the cycle pages), where P1 to P3 say nothing about the screens. There is no Figma frame: the pages follow [components](../design/components.md#cycle-pages-427) and the project and team pages.

21. **The addresses are `/{workspace}/team/{teamId}/cycle/{number}` and `/{workspace}/team/{teamId}/cycles`.** The number is the team's own (P1). A team the person is not in, and a number the team has no cycle for, are the same Not found as for a team list (D3), once the copy has had its first pull.
22. **The pages open whatever cycles the team has, whether cycles are on or not,** because P3 keeps the current and the past cycles readable after turning cycles off. Only the sidebar entries need cycles on, so with cycles off a past cycle is reached by its address (or from a link, such as the Cycle row's). The alternative is to keep "Cycles" in the sidebar while the team has any cycle.
23. **"Current cycle" in the sidebar is left out on a day no cycle runs** (point 1 allows days between two cycles), and "Cycles" stays. The alternative is a row that opens the list under the name "Current cycle".
24. **Progress is the project's rule over the cycle's issues** (F20, #205): Done out of every issue except the Canceled ones, counting only issues in projects the person can see. A private project they are not in adds nothing to either number, so two people can read different progress for one cycle (an owner sees every project). It is counted from the local copy, so it moves the moment an issue is finished, and again if the server refuses the change. The server already sends only visible issues; the page checks again, as a team's list does.
25. **Create issue and a group's "+" on a cycle page start in the team's Triage project and in that cycle,** unless the cycle is over: nothing says an issue should join a cycle that has ended, so the form opens with no cycle. The person can still choose one (point 6). The alternative is to prefill every cycle, or none.
26. **There is no "Save view" on a cycle page,** and the filters are those of the team's page without Cycle. Saved views have no cycle scope; adding one changes the saved view's contract (API and MCP), which is not in this issue. Since [#433](https://github.com/Hagrid862/Thrustq/issues/433) a cycle page also has Creator, Due date, Created and Updated filters, and a **Cycle filter exists** (`current`, `upcoming`, none, or a cycle) on a team's list, a project's list and My issues, so "my team's issues in the current cycle" can be saved as a team view. It is a filter, not a scope: there is still no view that is *of* one cycle, and a cycle page has no Cycle filter (its list is one cycle).
27. **The List | Board choice is remembered per team in this browser,** not per cycle: a team that works on the board sees every cycle as a board. A phone has no board, as for a project.
28. **The Cycles page lists the running cycle, the upcoming ones soonest first and the past ones newest first.** Only the cycles the copy holds are listed: Thrustq keeps the current and the next two, so the past list is the cycles that were kept and the ones that have run since, not a promise of every cycle ever.

Decided in [#705](https://github.com/Hagrid862/Thrustq/issues/705) (parity with Linear), where the issue only names the features:

29. **Length 1 to 8 weeks, cooldown 0 to 4 weeks, a cycle with hand-set dates 1 to 56 days.** A cooldown is not a cycle: it has no row and no page, and unfinished issues move past it to the next cycle.
30. **Only owners** set the description and dates and end a cycle, as they rename one. The alternative is to let every team member write the description.
31. **Auto-add looks at a change into an active status,** not at the status: moving a started issue from In progress to In review does not put back a cycle somebody took it out of. It adds to the running cycle only, so nothing is added during a cooldown, and moving a started issue to another team adds it to no cycle there. It is off by default, and turning it on adds no issue that had already started.
32. **A cycle can't be ended on its first day,** which would leave it with no day. The next cycle after an early end is never shorter than the team's length, unless its dates were set by hand or a full length would pass 56 days.
33. **Charts, velocity and capacity count issues,** not estimates ([#702](https://github.com/Hagrid862/Thrustq/issues/702) is built separately).
34. **Nothing is stored for a chart.** It is read back from the issues and their Activity in the local copy, so it works offline and counts only what the person can see (P2). **Scope** is the issues in the cycle at the end of a day, Canceled ones left out (archived ones count, as in the progress; deleted ones don't); **started** those in progress or in review; **completed** those done. A finished cycle reads as it was at the end of its last day; an issue that is still in it also counts what happened the day after, so that work finished on the day an owner ended the cycle is completed there. An issue that was created in a cycle and then moved to another team is in no entry and drops out of that cycle's history. The alternative is daily snapshots written by the job, which would be the same for everyone and would count private projects for people who can't open them.
35. **Capacity is the velocity:** the mean number of issues completed by the last three finished cycles (fewer while there are fewer), rounded. It is shown for the running and upcoming cycles with how much of it their scope takes. There is no capacity set by hand and none per person.

## Where people use cycles

- **Team settings, "Cycles" section** (owners; a member gets the same Not found as for any team settings page): a switch "Use cycles", the length (1 to 8 weeks), the start day, the cooldown, the switch "Add started issues to the current cycle", and the list of the running and upcoming cycles. Each has Rename; the running one "End" (from its second day, asked first) and an upcoming one "Edit dates". Every change is one online mutation: offline the controls are disabled with "Needs a connection". The switch shows the new value at once and the list fills in with the pull that follows.
- **Sidebar, under a team with cycles on:** "Current cycle" (the running cycle's page) and "Cycles" ([#427](https://github.com/Hagrid862/Thrustq/issues/427)).
- **Cycle page** (`/{workspace}/team/{teamId}/cycle/{number}`): the team's issues in the cycle as the list or the board, with the usual filters, the dates and the progress, done out of total, in the header.
- **Cycles page** (`/{workspace}/team/{teamId}/cycles`): the past, current and upcoming cycles with their dates and progress. Once a cycle has finished, the velocity is above the list and the running and upcoming cycles with issues say how much of the capacity they take.
- **Cycle details** (a button in the cycle page's header): scope, started, completed and capacity, the burn-up chart (scope, started, completed and the even pace to the last day; the pointer or the arrow keys read a day), the breakdown, and the description, which owners edit there. It is fetched on the first click.
- **Breakdown** (in Cycle details): the scope by person, label, priority or project, each with a bar, done of total and how many are in progress. A finished cycle reads as it ended, so what rolled over is counted as not done; who has an issue and its labels are as they are now.
- **Add issues** (a cycle page's header, its empty page and `⌘K`, for a running or upcoming cycle of a team with cycles on): the team's open issues that are not in the cycle, those in no cycle first, to pick several of. Each is the ordinary `issue.set_cycle`, so it works offline; one that is in another cycle moves. Below 400 px the header has no room for the button.
- **Issue view, "Cycle" row:** a picker with "No cycle", then the cycles with their dates; the running cycle says "Current".
- **Create issue form, "Cycle" chip** (full form, team with cycles on).
- **`⌘K`:** "Add to cycle…" (a step with the cycles the issue is not in) and "Remove from cycle". `⇧C` opens that step at once, for the selected or open issue or for the marked ones.
- **API and MCP:** the cycles, their progress and the breakdown ([API](../guides/api.md#cycles), [MCP](../guides/mcp.md)).

## Related

- Data: [`cycle`, `team` columns and `issue.cycle_id`](../architecture/data-model.md#cycle).
- Sync: decisions [47](../architecture/sync-protocol.md#decisions-made-here) and 49, vectors `18-cycles`, `20-issue-cycles` and `35-cycle-parity`; decision [71](../architecture/sync-protocol.md#decisions-made-here).
