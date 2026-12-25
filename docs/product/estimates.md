# Estimates

> Issue [#702](https://github.com/Hagrid862/Thrustq/issues/702).

An **estimate** is how big an issue is, on the scale its team uses. It is a number; a T-shirt scale only shows it as a size.

## Scales

| Scale | Values |
| --- | --- |
| No estimates (default) | none: estimates are off |
| Exponential | 1, 2, 4, 8, 16 |
| Fibonacci | 1, 2, 3, 5, 8 |
| Linear | 1, 2, 3, 4, 5 |
| T-shirt sizes | XS, S, M, L, XL (stored as 1, 2, 3, 5, 8) |

## Rules

- **The scale belongs to a team.** An owner picks it in team settings, online (`team.set_estimate_scale`). Every project of the team uses it.
- **An issue has at most one estimate.** Anyone who can see the issue sets or removes it (`issue.set_estimate`, offline; `issue.create` takes an `estimate` too). Zero is not a value: no estimate is `null`.
- **Only values of the scale can be set.** Another value, or any value while the team has estimates off, is refused. Removing an estimate is always allowed. One exception keeps an issue from being lost: if the scale changes while a new issue is waiting to be sent, the issue is created without its estimate and the person is told. The API and MCP refuse such a create instead.
- **Nothing is lost by changing the scale.** Estimates already set stay, when the scale changes and when an issue moves to another team. A value the scale lacks shows as its number ("4 points"). While the team has estimates off, estimates are not shown.
- **Activity** records who set, changed or removed an estimate. A change of the scale records nothing.

## Where they show

- **Rows and board cards**, when the issue has one. "Estimate" in the display options hides it.
- **The issue view**: the Estimate row of the properties.
- **The create dialog**: the Estimate chip.
- **The command menu and the context menu**: "Set estimate…", for one issue or for the marked ones. For several issues it is offered only when their teams use the same scale.

All of these are absent while the team has estimates off.

## Filtering, grouping and totals

- **Filter** by estimate, "No estimate" included. A filter holds the numbers, so it means the same on every scale.
- **Group** a list or a board by estimate, the largest first and "No estimate" last; dragging a board card to another column sets the estimate, where that value is on the scale of the issue's team. **Order** by estimate, largest or smallest first; issues without one stay last.
- **Point totals:** the sum of the estimates of the done issues out of the sum of all of them, canceled ones left out. A project's is on its overview; a cycle's is on the cycles page and in the cycle's details. Nothing shows where the team has estimates off or nothing is estimated.

## In the API, the export and webhooks

The [REST API](../guides/api.md) and the [MCP server](../guides/mcp.md) read and write `estimate` as the number, and list each team's scale. The [workspace export](../guides/workspace-export.md) carries both. A [webhook](../guides/webhooks.md) sends `issue.updated` with `estimate` among the changed fields.

## Not built

A zero or an extended scale, and importing estimates from other tools. [Insights](insights.md) sums estimates and slices its charts by them.
