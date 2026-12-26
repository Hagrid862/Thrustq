'use client';

import { useMemo, useRef } from 'react';
import { projectLabel, sharedProjectNames } from '../lib/project/labels';
import type { MoveTargets } from '../lib/store';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import type { IssuePickerProps } from './issue-picker';
import { useMoveIssue } from './move-issue-dialog';
import { Picker, type PickerSection } from './picker';
import { ProjectGlyph } from './project-icon';

/**
 * The projects as picker sections, one per team. Every team has a Triage project, so a bare name can name two rows:
 * those get the team's name. Shared with the create issue form. `online` false disables every row.
 */
export function projectSections(targets: readonly MoveTargets[], online: boolean): PickerSection[] {
  const shared = sharedProjectNames(targets.flatMap(({ projects }) => projects));
  return targets.map(({ team, projects }) => ({
    id: team.id,
    items: projects.map((p) => ({
      value: p.id,
      label: projectLabel(p, shared, team.name),
      leading: <ProjectGlyph project={p} />,
      keywords: [p.prefix, team.name],
      disabled: !online,
    })),
  }));
}

/**
 * The project picker (F14): the projects the person can see, across teams, grouped by team, except the issue's own.
 * Picking one opens the confirmation of `useMoveIssue`; the server gives the new number, so moving is online-only:
 * offline the rows are disabled with "Needs a connection".
 */
export function ProjectPicker({ issueId, trigger, open, onOpenChange }: IssuePickerProps) {
  const needsConnection = useNeedsConnectionText();
  const returnFocus = useRef<HTMLElement | null>(null);
  const { targets, canEdit, online, request, dialog } = useMoveIssue(issueId, returnFocus);
  const sections = useMemo(() => projectSections(targets, online), [targets, online]);
  if (dialog === null) return trigger;

  return (
    <>
      <Picker
        label="Move to project"
        placeholder="Move to project…"
        items={sections}
        value={null}
        onValueChange={request}
        trigger={trigger}
        open={open}
        onOpenChange={(next) => {
          if (next) returnFocus.current = document.activeElement as HTMLElement | null;
          onOpenChange?.(next);
        }}
        footnote={online ? undefined : needsConnection}
        disabled={!canEdit}
      />
      {dialog}
    </>
  );
}
