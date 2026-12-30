# Issue templates and recurring issues

> [#703](https://github.com/Hagrid862/Thrustq/issues/703). A template is a preset of an issue and its sub-issues. With a schedule it makes that issue by itself.

## What a template has

A name, and any of:

- a title and a description;
- a status, a priority, an estimate (team templates only), an assignee and labels;
- a project (team templates only);
- "due in N days", counted from the day the issue is made;
- up to 20 sub-issues, each with a title, a status, a priority, an estimate, an assignee and labels;
- a schedule: every 1 to 99 days, weeks, months or years, from a day.

What it leaves empty is not preset. A workspace holds at most 200 templates.

## The Templates page

In the settings, under Workspace, and in `⌘K` as **Go to Templates** (`/{workspace}/settings/templates`). It lists the workspace's templates and then each team's, with what repeats and when the next issue comes.

| Template | Who sees it | Who changes it |
| --- | --- | --- |
| Of the workspace | Every member | Owners |
| Of a team | Members of the team, and owners | The same people |
| Of a team, naming a project | People who see that project | The same people |

Making and changing templates needs a connection.

## Making an issue from one

The create form (`C`) has a **Template** chip once there is a template to use. Picking one fills in the form; what the template leaves empty keeps what was there. Picking another, or **No template**, takes back what the first one filled in and you have not changed since. **Create issue** then makes the issue and its sub-issues. This works offline.

- The issue goes to the template's project, or else to a project of the template's team.
- "Due in N days" fills in the due date, counted from your today, and can be changed before creating. A repeat counts from its day in UTC.
- An issue made under a parent gets no sub-issues: a sub-issue can't have its own.
- With **Create more** on, the next issue is made without the template.
- An assignee who can't see the project is left out, and so are a label deleted since and an estimate the team's [scale](estimates.md) doesn't have. A repeat does the same. The editor drops such an assignee when the template is next saved.
- If the template is deleted while the form is open, the form says so before it makes anything.

## Repeating

A schedule needs a project. A job makes the issue and its sub-issues at the start of the day (UTC), as the person who saved the template last. With no title of its own the issue takes the template's name.

- After downtime **one** issue is made, not one for each date missed.
- A schedule is paused while its project is archived, or while the person who saved it can't see the project. In the second case, saving the template takes it over. A template that names an archived project can be saved only with another project or none.
- Deleting a template keeps the issues it made.

How the job is safe to run twice: [data model, `issue_template`](../architecture/data-model.md#issue_template).

## What is left

- There are no REST or MCP routes for templates, and the workspace export leaves them out.
- A template can't be made from an existing issue.
- A sub-issue's description is stored but the editor has no field for it.
- A template can't be moved to another team or to the workspace.
- There is no Figma frame for the page or its dialogs.
