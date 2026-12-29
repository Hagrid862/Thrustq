'use client';

import {
  IconArchive,
  IconArchiveOff,
  IconArrowsExchange,
  IconBell,
  IconBellOff,
  IconCopy,
  IconCopyPlus,
  IconDots,
  IconGitBranch,
  IconInbox,
  IconLink,
  IconMarkdown,
  IconSparkles,
  IconSquareRounded,
  IconTrash,
} from '@tabler/icons-react';
import { useRef, useState } from 'react';
import type { CommandStep } from '../lib/command-menu/commands';
import { relationActions } from '../lib/issue/relations';
import { useIssueCopy } from '../lib/issue/use-issue-copy';
import { useIssueLifecycle } from '../lib/issue/use-issue-lifecycle';
import { useIssueSubscription } from '../lib/notification/use-subscription';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { Button } from './button';
import { useOpenCommandStep } from './command-menu-provider';
import { DeleteIssueDialog } from './delete-issue-dialog';
import { IconButton } from './icon-button';
import { parentIcons, useParentSteps } from './issue-parent-commands';
import { relationIcons, useRelationSteps } from './issue-relation-commands';
import { DropdownMenu, type MenuItem, type MenuItems } from './menu';
import { useMoveIssue } from './move-issue-dialog';
import { projectSections } from './project-sections';

type Props = {
  issueId: string;
  /** `WEB-42`, or `WEB-?` before the server has numbered the issue. */
  issueKey: string;
  /** The workspace slug, for the address Copy link gives. */
  workspace: string;
};

/**
 * The row above the title (components.md, "Issue view blocks"): the issue ID in `text/tertiary`, the secondary "Subscribe" /
 * "Unsubscribe" button (#442: the person's own state, offline too) and the secondary "Copy
 * prompt" button and the "⋯" menu with Copy issue ID, Copy link and Copy prompt (F18, #127; the same three are in `⌘K`).
 * Each copy confirms with a polite toast, and a blocked clipboard says so. They read the local copy, so they work
 * offline; the ID can only be copied once the server has numbered the issue.
 */
export function IssueHeaderRow({ issueId, issueKey, workspace }: Props) {
  const needsConnection = useNeedsConnectionText();
  const [open, setOpen] = useState(false);
  const copy = useIssueCopy(issueId, workspace);
  const subscription = useIssueSubscription(issueId, issueKey);
  const { targets, canEdit, online, request, dialog } = useMoveIssue(issueId);
  const relationSteps = useRelationSteps(issueId);
  const parentSteps = useParentSteps(issueId);
  const openStep = useOpenCommandStep();
  const more = useRef<HTMLButtonElement>(null);
  // After the menu has closed. Its item keeps focus while the menu fades out, and the command menu gives focus back to
  // what has it now: that must be the button, which stays.
  const continueIn = (step: () => CommandStep) =>
    window.setTimeout(() => {
      more.current?.focus();
      openStep?.(step());
    }, 0);
  const lifecycle = useIssueLifecycle(issueId, workspace);
  const [deleting, setDeleting] = useState(false);
  const defaults = new Set(targets.map(({ team }) => team.default_project_id));
  const projectItems: MenuItem[] = projectSections(targets, online).flatMap(({ items }) =>
    items.map((item) => ({
      id: `move:${item.value}`,
      label: item.label,
      icon: defaults.has(item.value) ? IconInbox : IconSquareRounded,
      onSelect: () => request(item.value),
    })),
  );
  // Moving needs the server for the new number: offline it is disabled with the reason. Nowhere to go, no item.
  const move: MenuItem[] =
    projectItems.length > 0
      ? [
          {
            id: 'move',
            label: 'Move to project',
            icon: IconArrowsExchange,
            disabled: copy?.id == null || !canEdit || !online,
            disabledReason:
              copy?.id == null ? 'The ID comes when the issue has synced' : canEdit ? needsConnection : 'Sync stopped',
            submenu: projectItems,
          },
        ]
      : [];
  // Relating needs the issue picker of the command menu: each item continues there, in the step of its action.
  const relate: MenuItem[] =
    relationSteps && openStep
      ? relationActions.map(({ action, title }) => ({
          id: `relation:${action}`,
          label: title,
          icon: relationIcons[action],
          onSelect: () => continueIn(() => relationSteps(action)),
        }))
      : [];
  // The same for the place in the one-level tree: "Set parent…" continues in the command menu, "Remove parent" acts.
  const parent: MenuItem[] = [];
  if (parentSteps?.setParent && openStep) {
    const step = parentSteps.setParent;
    parent.push({
      id: 'set-parent',
      label: 'Set parent…',
      icon: parentIcons.setParent,
      onSelect: () => continueIn(step),
    });
  }
  if (parentSteps?.removeParent) {
    parent.push({
      id: 'remove-parent',
      label: 'Remove parent',
      icon: parentIcons.removeParent,
      onSelect: parentSteps.removeParent,
    });
  }
  const copyItems: MenuItem[] = [
    {
      id: 'copy-id',
      label: 'Copy issue ID',
      icon: IconCopy,
      disabled: copy?.id == null,
      disabledReason: 'The ID comes when the issue has synced',
      onSelect: () => copy?.copyId(),
    },
    { id: 'copy-link', label: 'Copy link', icon: IconLink, onSelect: () => copy?.copyLink() },
    {
      id: 'copy-branch',
      label: 'Copy git branch name',
      icon: IconGitBranch,
      shortcut: 'issue.copy-branch',
      disabled: copy?.id == null,
      disabledReason: 'The ID comes when the issue has synced',
      onSelect: () => copy?.copyBranch(),
    },
    { id: 'copy-markdown', label: 'Copy as Markdown', icon: IconMarkdown, onSelect: () => copy?.copyMarkdown() },
    { id: 'copy-prompt', label: 'Copy prompt', icon: IconSparkles, onSelect: () => copy?.copyPrompt() },
  ];
  // Duplicate, archive and delete (#697): not while the person can't change the issue.
  const life: MenuItem[] = lifecycle.canEdit
    ? [
        { id: 'duplicate', label: 'Duplicate', icon: IconCopyPlus, onSelect: () => lifecycle.duplicate(false) },
        ...(lifecycle.subIssues > 0
          ? [
              {
                id: 'duplicate-all',
                label: 'Duplicate with sub-issues',
                icon: IconCopyPlus,
                onSelect: () => lifecycle.duplicate(true),
              },
            ]
          : []),
        lifecycle.archived
          ? { id: 'unarchive', label: 'Unarchive', icon: IconArchiveOff, onSelect: lifecycle.unarchive }
          : { id: 'archive', label: 'Archive', icon: IconArchive, onSelect: lifecycle.archive },
        {
          id: 'delete',
          label: 'Delete…',
          icon: IconTrash,
          // After the menu has closed, so the dialog doesn't open while the menu still holds focus.
          onSelect: () => window.setTimeout(() => setDeleting(true), 0),
        },
      ]
    : [];
  const groups = [
    ...(move.length > 0 ? [{ id: 'move', items: move }] : []),
    ...(relate.length > 0 ? [{ id: 'relate', items: relate }] : []),
    ...(parent.length > 0 ? [{ id: 'parent', items: parent }] : []),
    ...(life.length > 0 ? [{ id: 'life', items: life }] : []),
  ];
  const items: MenuItems = groups.length > 0 ? [...groups, { id: 'copy', items: copyItems }] : copyItems;

  return (
    // On a narrow screen the buttons wrap under the ID; 20 px between the lines keeps their 44 px hit areas apart.
    <div className="flex min-h-6 flex-wrap items-center justify-end gap-x-2 gap-y-5">
      <p className="flex-1 whitespace-nowrap pl-2 text-small text-text-tertiary tabular-nums">{issueKey}</p>
      {subscription.subscribed !== null && (
        // The label is the action and changes with the state, so the button needs no pressed state of its own. It stays
        // the same element, so focus stays on it after it is pressed. Without a running sync it is `aria-disabled`.
        <Button
          variant="secondary"
          size="small"
          icon={subscription.subscribed ? IconBellOff : IconBell}
          aria-disabled={subscription.canEdit ? undefined : true}
          onClick={subscription.toggle}
        >
          {subscription.subscribed ? 'Unsubscribe' : 'Subscribe'}
        </Button>
      )}
      <Button variant="secondary" size="small" icon={IconSparkles} onClick={() => copy?.copyPrompt()}>
        Copy prompt
      </Button>
      <DropdownMenu
        label="Issue actions"
        open={open}
        onOpenChange={setOpen}
        align="end"
        items={items}
        trigger={<IconButton ref={more} icon={IconDots} label="More" size="small" data-issue-menu="" />}
      />
      {dialog}
      <DeleteIssueDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete ${issueKey}?`}
        count={1}
        subIssues={lifecycle.subIssues}
        onConfirm={lifecycle.remove}
      />
    </div>
  );
}
