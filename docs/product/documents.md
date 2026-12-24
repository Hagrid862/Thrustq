# Documents

Markdown pages for what isn't an issue: specs, notes, how-tos (#710, Linear parity).

## Where a document lives

Every document has one place: the **workspace**, a **team** or a **project**. Whoever sees the place reads and writes the document; there is no separate permission. A document of a private project is seen by the project's members and the owners. A [guest](../architecture/permissions.md) sees the documents of their teams and projects, and none of the workspace itself.

Documents nest under a document of the same place, 10 levels at most. Moving one takes everything under it along, the sub-documents in the trash included: whoever sees the new place finds them there. Nothing of an archived project's documents can be changed.

## Icon and reactions

A document can carry one of the icons of a project, in one of the label colors; it shows wherever the document is listed. Anyone who sees the document changes them and reacts to it with an emoji, offline too. The last change of the icon wins. Neither counts as an edit of the document: "edited" and the history stay as they were.

## Editing, and two people at once

The text is Markdown, edited with the editor issue descriptions use, offline too. There is no live co-editing.

**An edit never silently overwrites another:**

- The text has a version number. A save names the version it was written on. A save on an older version is refused (`description_conflict`), the text is kept on the device as a draft, and the person chooses: compare, use mine, or discard. "Use mine" is a new save on the current version, and what it replaces stays in the history.
- A rename names the title it replaced. If someone renamed the document meanwhile, it is refused and the person is told.
- A delete wins over an edit made meanwhile: the edit is refused (`not_found`). Restoring brings the document back as it was.

## Version history

Each save is kept. Saves of one person from one device made within 10 minutes of the first and of the one before are one version, except a save that cuts more than 200 characters and a save asked to stand apart ("Use mine", restoring a version). Restoring a version saves its title and text again, so nothing in the history is lost. A document keeps its last 200 versions. The history is read online.

## Comments

Threads, one level deep, with reactions and "resolve", as on issues. Anyone who sees the document comments and resolves; only the author edits or deletes. Comments work offline. A document's comments send no notifications.

## Trash

Deleting a document takes everything under it to the trash. For 30 days, anyone who sees its place restores it, online; a document whose parent is gone, or has been moved so deep that the tree would pass 10 levels, comes back at the top of its place. After that an hourly job removes it with its comments, history and files. Documents of an archived project are not purged.

## In the web app

"Documents" in the sidebar lists them by place, each place's as a tree; a team's header links to its own, and a project's overview lists the project's. A document has its icon, title and text, its reactions, sub-documents, comments and a menu: new sub-document, move, copy link, download, version history, delete. The deleted ones are behind "Deleted" on the list.

## With the rest of the app

- **Attachments:** files and images go on a document as on an issue, and are read by whoever sees the document.
- **Favorites:** a document can be a favorite.
- **Search:** the search page and the command menu find documents by title and text, in the local copy.
- **Export:** the workspace export includes documents and their comments ([workspace export](../guides/workspace-export.md)); one document downloads as a Markdown file.

## Not included

Templates for documents, subscriptions and notifications (mentions included), live co-editing, and documents in the public API, MCP and webhooks.
