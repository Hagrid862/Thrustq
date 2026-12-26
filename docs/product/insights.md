# Insights and dashboards

> Issue: [#711](https://github.com/Hagrid862/Thrustq/issues/711), part of the Linear parity work ([#717](https://github.com/Hagrid862/Thrustq/issues/717)).

Insights answers "how much, how fast and where is the work" with one chart at a time. A dashboard is a few of those charts side by side.

**Everything is worked out on the device, from the local copy** ([sync](../architecture/sync-protocol.md)). There is no endpoint: it works offline, and a chart counts only the issues the person can see, so no number says anything about a private project they are not in.

## A chart

| Setting | Choices |
| --- | --- |
| Measure | Issue count, Estimate points, Cycle time, Lead time, Issue age, Time in status, Throughput, Burn-up |
| Slice by | Status, Priority, Assignee, Creator, Label, Project, Team, Cycle, Milestone, Estimate |
| Segment by | Nothing, or any of the same but the slice |
| Status (time in status) | Backlog, Todo, In Progress, In Review: every status that isn't closed |
| Chart (the measures in days) | Bars, or a scatter plot |
| Range | Last 4 weeks, 12 weeks, 6 months, 12 months, All time |
| Filters | The filters of every list ([filters](../design/components.md)) |

All of it is in the address, so a chart can be reloaded and shared as a link.

## Overview

The Chart page draws four figures above the chart and two charts below it, for a look without setting anything up. They count the same issues as a chart, **under the filters of the page**, and do not follow the measure, slice or range of the chart. With no issue to count they are not drawn.

| Part | What it shows |
| --- | --- |
| Open now | Issues that are not Done, Canceled, Duplicate or archived, with a bar of their statuses. |
| Completed, 12 weeks | Issues finished in the last 84 days, the change against the 84 days before, and a line of the twelve weeks. |
| Created, 12 weeks | The same for issues made. |
| Median cycle time | Of the work finished in those 84 days that was ever started, against the 84 days before. |
| Created and completed | Both, week by week. |
| Age of open issues | The open issues by how long ago they were made: under a week, 1 to 4 weeks, 1 to 3 months, 3 to 6 months, longer. A column opens its issues. |

A week of the overview is seven days ending today, so the last one is never half empty. Throughput (below) counts calendar weeks, so its columns can differ from these.

## What the numbers mean

- **Which issues.** Every issue of the projects the person can see that passes the filters. Archived issues count. Deleted ones do not. The filters read issues as they are now, also for the past.
- **Dates** are whole days in UTC, as for [cycles](cycles.md). Weeks start on Monday.
- **Issue count.** All statuses, Canceled too (filter or segment by status to set them apart). The range is about the day the issue was made.
- **Estimate points.** The sum of the estimates; issues without one are left out and counted under the chart. Teams with different [scales](estimates.md) add up their raw numbers (a T-shirt size counts as the number it is stored as). While a team has estimates off, its issues have none here. The Estimate slice names each value as its team reads it ("M", "3 points").
- **Finished** means Done now. The moment is the last change to Done in the issue's Activity. An issue made as Done was finished when it was made; a change not sent yet counts from the issue's last update. Canceled is not finished.
- **Cycle time** is from the first time the issue was In Progress or In Review (or from when it was made that way) to when it was finished. Finished issues that never were are left out and counted under the chart. A reopened issue counts from its first start to its last finish.
- **Lead time** is from when the issue was made to when it was finished.
- **Issue age** is how long ago an open issue was made. Done, Canceled and archived issues have none. The range is about the day the issue was made.
- **Time in status** is all the time an issue was in the chosen status, every stay added up and the running one counted to now; for an archived issue it ends when the issue was archived. Only issues that were ever in it count. The range is about the last day it was there. **Time in triage** is time in status with the Triage status of the triage queue ([#708](https://github.com/Hagrid862/Thrustq/issues/708)): the choice appears with that status.
- A bar of cycle time, lead time, age or time in status is the **median**; the figures above add the average and the 75th percentile. The range of cycle and lead time is about the day of finishing.
- **Scatter plot.** One dot per issue: across the day (finished, made, or last in the status, as the range reads), up its number of days, with the median and the 75th percentile as dashed rules. It has no slice; a segment colours the dots, and an issue with two labels takes the first colour. At most 1,500 dots are drawn, on screen and in the image: of issue age the oldest, otherwise the latest. A click holds a dot, so the pointer can go to its link.
- **Throughput** is how many issues were finished each week, or each month for 12 months and All time. Every column is a whole week or month, so the range reaches back to the start of its first one; the last column is the current one. The average leaves the current one out.
- **Burn-up** is, at the end of each day, the scope (issues made by then and not Canceled), the started ones and the Done ones, as on a [cycle](cycles.md). All time goes back at most 1,100 days.
- **Labels.** An issue with several labels counts under each; the total counts it once, and in a bar segmented by label the segments share the length of that total.
- **Imported issues** are made on the day of the import and come with no history of their status: one imported as Done reads as finished that day, with a lead time of zero and no cycle time.
- **Colours.** Status and priority wear their own. Other segments have four colours for the largest ones; the rest is "Other". "Show numbers" lists every segment.
- **Ring.** A count or a sum of points sliced by status or priority, without a segment, also has a ring of the shares beside its bars.
- **Under the pointer** a bar, a column, a dot, a week or a ring segment says its figures.

## The issues behind a chart

A bar, a column, a piece of a stacked bar or a cell of "Show numbers" opens the issues it counts, the largest value first, each with a link to it. At most 200 are listed; "Export CSV" there has all of them, in the columns of the [CSV export](../guides/csv.md). The issues behind a burn-up are not listed.

## Export

"Export CSV" saves the numbers of the chart on screen: a line per bar, column, day or dot. "Export image" saves a PNG with the title, the legend and the drawing, in the colours of the theme on screen. Both are made on the device; nothing is sent to the server for them.

## Dashboard

Dashboards are a view of the Insights page (`/{workspace}/insights?view=dashboard`; `&d=` names one). A dashboard is a name and a list of charts, at most 12. Each chart is kept as its address: names of settings and the IDs of filters, never numbers or titles.

A person with no dashboard sees **My dashboard** with four charts (count by status, throughput, cycle time by project and burn-up); their first change to it makes it. "Add to dashboard" puts the chart on the person's dashboard, and asks which one when they have several.

- **Synced.** A dashboard is a [synced row](../architecture/data-model.md#dashboard): it follows its person to every device and changes offline.
- **Shared with a team.** Its creator shares it with a team they see, or stops sharing it, from the "⋯" menu. Everyone who sees the team opens it under "Shared with you": its members, the workspace's owners and, for a public team, everybody but guests. Only the creator renames it, changes its charts, shares or deletes it.
- **Numbers are the reader's.** Each person's charts are counted from the issues that person can see, so two people may read different numbers on the same shared dashboard.
- **The dashboard a browser kept** before dashboards were synced becomes one of the person's dashboards the first time they open the page (nothing is made when it held just the four usual charts).

## Not built

- Arranging the charts of a dashboard by hand: they show in the order they were added.
- Dashboards in the public API and the MCP server ([#713](https://github.com/Hagrid862/Thrustq/issues/713)).
- The issues behind a burn-up.
