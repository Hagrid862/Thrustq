# Initiatives and timeline

> Issues: [#709](https://github.com/Hagrid862/Thrustq/issues/709), [#810](https://github.com/Hagrid862/Thrustq/issues/810) (sub-initiatives, favorites, following). Builds on the project overview, milestones and updates ([#696](https://github.com/Hagrid862/Thrustq/issues/696)). Tables and rules: [data model](../architecture/data-model.md#initiative-initiative_project-initiative_update); messages: [sync protocol](../architecture/sync-protocol.md#decisions-made-here) (decision 76).

An **initiative** is a goal of the workspace that groups projects: a name, a description, an icon and color, a status (planned, active, completed), an owner, a target date and updates.

## Who sees what

- Every member of the workspace sees every initiative: its name, description, properties and updates. There are no private initiatives. **Guests** see none of them ([permissions](../architecture/permissions.md), #715).
- A **project of an initiative** is seen only by the people who can see the project. Everything an initiative shows about its projects is counted from those alone: the list and the number of projects, progress, health, dates, milestones and the timeline. Two people can see different numbers for one initiative.
- Nothing about a hidden project reaches a device: not its link to the initiative, not its id. Adding or removing one changes nothing anybody else can see.
- What a person writes in a name, a description or an update is read by the whole workspace, like anything written there.

## Who changes what

| Action | Who |
| --- | --- |
| Create, edit, post an update | Every member but a guest |
| Add or remove a project | A member but a guest who can see that project; an archived one too |
| Delete the initiative | Its creator, an owner or an admin. Its projects stay; its updates go; its sub-initiatives move up a level |
| Make it part of another one, or take it out | Every member but a guest |
| Subscribe, unsubscribe, add to favorites | Every member but a guest, for themselves |
| Edit an update | Its author |
| Delete an update | Its author, an owner or an admin |

The owner is a current member of the workspace and not a guest; removing them, or making them a guest, leaves the initiative without one. A project can belong to several initiatives.

## Sub-initiatives

An initiative can be part of one other initiative, so goals form a tree of at most **five levels**. It can't be part of itself or of one under it. Pick the parent in "Part of" on its page, or make one under it with "New sub-initiative". The list indents sub-initiatives under their parent, and a parent's page lists its own.

A parent's **progress and number of projects** include the projects of everything under it, each project once, and like all project numbers only the ones the reader sees. Its project list, timeline and health stay its own. Deleting an initiative moves its sub-initiatives to its parent (or to the top).

## Favorites and following

The star on an initiative's page adds it to your [favorites](../architecture/data-model.md#favorite) in the sidebar.

You **follow** an initiative that you created, own or posted an update of, and any you pressed "Subscribe" on; "Unsubscribe" stops it, and your own choice wins over the rest. Followers are told in the Inbox when somebody posts a status update (the type "Initiative updates": in-app on, email off by default), never of their own. Guests follow nothing and hear of nothing.

## On a project

A project's overview lists the initiatives it is in, and adds it to one or takes it out. On an archived project the list is read-only there; the initiative's page still adds and removes it.

## Health and progress

- An initiative's **health** is the health of its newest update, as for a project. The list of its projects shows each project's own health.
- **Progress** of a project is the share of its issues that are done, out of those not canceled; of an initiative, the same over the issues of its projects and those of its sub-initiatives.

## Timeline

A time axis with one bar per project, from its start date to its target date, and a mark for each milestone with a date. The workspace's timeline groups the projects by initiative, with the projects in none last; an initiative's page shows its own. A project with one date only shows as a mark on it, one with none is listed as unscheduled, and an archived one is left out. Dates are changed on the project.

## In the web app

**Initiatives** in the sidebar (also "Go to Initiatives" in the command menu) lists them: active, then planned, then completed. **Timeline** is the tab beside the list ("Go to Timeline"). "New initiative" on the list, or "Create initiative" in the command menu, makes one. An initiative's page holds its properties, description, projects, timeline and updates. Reading works offline; every change needs a connection.

## Not built

Private initiatives, initiatives in the MCP server, subscribing through the REST API, and dragging bars on the timeline to change dates.
