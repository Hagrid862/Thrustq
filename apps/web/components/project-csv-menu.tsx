'use client';

import { IconDots, IconFileExport, IconFileImport, IconFilter2 } from '@tabler/icons-react';
import type { SavedViewLayout, SyncRow } from '@thrustq/shared';
import { type ComponentType, useCallback, useMemo, useRef, useState } from 'react';
import type { CommandSource } from '../lib/command-menu/commands';
import { type CsvView, useExportCsv } from '../lib/csv/use-export-csv';
import { cx } from '../lib/cx';
import { safeReportError } from '../lib/report-error';
import { openViewDialog } from '../lib/saved-views/dialogs';
import type { SavedViewTarget } from '../lib/saved-views/model';
import { toast } from '../lib/toast';
import { useRegisterCommands } from './command-menu-provider';
import { IconButton } from './icon-button';
import type { ImportCsvDialogProps } from './import-csv-dialog';
import { DropdownMenu, type MenuItem } from './menu';

type Props = {
  project: Pick<SyncRow<'project'>, 'id' | 'name' | 'prefix' | 'archived_at'>;
  /** What the page lists, which is what an export holds. */
  view: Omit<CsvView, 'name'>;
  /** "Save view…": what a view of this page is of, and the layout on screen. Left out where there are no saved views. */
  saveAs?: SaveAs;
};

type SaveAs = { target: SavedViewTarget; layout: SavedViewLayout };

/**
 * The "⋯" menu of a project's header (#712): the issues as a CSV file, and new issues from one. Both are in the command
 * menu too. The import dialog's code is fetched when it is first asked for.
 */
export function ProjectCsvMenu({ project, view, saveAs }: Props) {
  return <CsvMenu label="Project menu" name={project.prefix} view={view} project={project} saveAs={saveAs} />;
}

/** The same menu on a list that is no one project's (#776): there is nothing to import into. */
export function ListCsvMenu({
  name,
  view,
  saveAs,
  className,
}: {
  name: string;
  view: Props['view'];
  saveAs?: SaveAs;
  className?: string;
}) {
  return <CsvMenu label="Page menu" name={name} view={view} saveAs={saveAs} className={className} />;
}

function CsvMenu({
  label,
  name,
  view,
  project,
  saveAs,
  className,
}: {
  label: string;
  name: string;
  view: Props['view'];
  project?: Props['project'];
  saveAs?: SaveAs;
  className?: string;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const [Dialog, setDialog] = useState<ComponentType<ImportCsvDialogProps> | null>(null);
  const [open, setOpen] = useState(false);
  const exportCsv = useExportCsv();
  const { scope, options, filters } = view;

  const exportNow = useCallback(
    () => void exportCsv({ name, scope, options, filters }),
    [exportCsv, name, scope, options, filters],
  );
  const importNow = useCallback(async () => {
    try {
      const module = await import('./import-csv-dialog');
      setDialog(() => module.ImportCsvDialog);
      setOpen(true);
    } catch (error) {
      safeReportError(error);
      toast('Couldn’t open the import. Check your connection and try again.');
    }
  }, []);

  const target = saveAs?.target;
  const layout = saveAs?.layout;
  // The page passes new objects on every render: the command below reads the latest one when it runs.
  const save = useRef(() => {});
  save.current = () => {
    if (!target || !layout) return;
    openViewDialog({ kind: 'create', seed: { target, layout, filters, display: options } }, button.current);
  };
  const saveable = saveAs !== undefined;

  const importable = project !== undefined && !project.archived_at;
  const items: MenuItem[] = [
    ...(saveable ? [{ id: 'save-view', label: 'Save view', icon: IconFilter2, onSelect: () => save.current() }] : []),
    { id: 'export', label: 'Export as CSV', icon: IconFileExport, onSelect: exportNow },
    ...(importable
      ? [{ id: 'import', label: 'Import CSV', icon: IconFileImport, onSelect: () => void importNow() }]
      : []),
  ];

  const source = useMemo<CommandSource>(
    () => ({
      id: 'project-csv',
      commands: [
        { id: 'export', title: 'Export as CSV', icon: IconFileExport, run: exportNow },
        ...(importable ? [{ id: 'import', title: 'Import CSV', icon: IconFileImport, run: importNow }] : []),
      ].map(({ id, title, icon, run }) => ({
        id: `project-csv:${id}`,
        title,
        icon,
        group: 'actions' as const,
        // Not found by "CSV" alone: it can be in issue titles, and Enter on those must open the issue.
        titleStartOnly: true,
        run: (menu) => {
          menu.close();
          void run();
        },
      })),
    }),
    [importable, exportNow, importNow],
  );
  useRegisterCommands(source);

  const saveSource = useMemo<CommandSource | null>(
    () =>
      saveable
        ? {
            id: 'save-view',
            commands: [
              {
                id: 'save-view',
                title: 'Save view…',
                group: 'actions',
                icon: IconFilter2,
                keywords: ['filters', 'layout', 'grouping'],
                run: (menu) => {
                  menu.afterClose(() => requestAnimationFrame(() => save.current()));
                  menu.close();
                },
              },
            ],
          }
        : null,
    [saveable],
  );
  useRegisterCommands(saveSource);

  return (
    <>
      <DropdownMenu
        label={label}
        align="end"
        items={items}
        trigger={
          <IconButton
            ref={button}
            icon={IconDots}
            label={label}
            aria-haspopup="menu"
            className={cx('max-md:size-11', className)}
          />
        }
      />
      {Dialog && project && <Dialog open={open} onOpenChange={setOpen} project={project} returnFocus={button} />}
    </>
  );
}
