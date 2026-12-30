# Labels and label groups

> [#697](https://github.com/Hagrid862/Thrustq/issues/697). A label is a colored, workspace-wide tag (D14). The MVP could only create one.

## What a label has

A name (unique in the workspace, ignoring case), a color, an optional description of up to 255 characters, and at most one **group**.

A **label group** is a named set of labels, for example `Type` with `Bug`, `Feature` and `Chore`:

- **An issue has at most one label of a group.** Putting a second one on takes the first off, and the issue's Activity says so.
- A group is never on an issue itself, and it is not a filter value.
- A group holds labels only: there are no groups inside groups. Its name and the labels' names share one namespace.
- Where labels are picked or filtered, a grouped label reads **Type / Bug**. A row, a card and the issue's properties show its own name.
- A label can't be moved into a group while some issue would then have two labels of that group. Issues the person can't see and issues in the trash count too, so a refusal can tell a member that some issue has both.

## The Labels page

In the settings, under Workspace, and in `⌘K` as **Go to Labels** (`/{workspace}/settings/labels`). It lists the groups with their labels, then the labels in no group, with how many issues have each. The count is of the issues the person can see, archived ones included.

| Change | Who |
| --- | --- |
| Create a label or a group; change its name, color, description or group | Any member (D22) |
| Merge two labels; delete a label or a group | Owners |

Every change here needs a connection.

- **Merge into…** puts the chosen label on every issue and [issue template](../architecture/data-model.md#issue_template) that has this one, then deletes this one. An issue that already has the chosen label, or another label of its group, keeps what it has.
- **Delete…** of a label takes it off every issue and template. Deleting a group keeps its labels, on their issues, in no group.

Neither can be undone. Neither writes Activity on the issues: it is a change of the workspace's labels, not something done to one issue. So it sends no webhook event per issue and doesn't reset the [auto-close](issue-lifecycle.md) clock.

## What is left

- A saved view that filters by a deleted or merged label is not rewritten: the filter matches nothing until it is changed.
- A change queued offline that puts a since-deleted label on an issue is refused. An issue created offline with one is created without it.
- There are no REST or MCP routes to change, merge or delete labels, or to manage groups.
- There is no Figma frame for the page or its dialogs.
