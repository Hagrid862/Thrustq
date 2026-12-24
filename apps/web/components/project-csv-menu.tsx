'use client';

import { IconDots, IconFileExport, IconFileImport } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { type ComponentType, useCallback, useMemo, useRef, useState } from 'react';
import type { CommandSource } from '../lib/command-menu/commands';
import { type CsvView, useExportCsv } from '../lib/csv/use-export-csv';
import { safeReportError } from '../lib/report-error';
import { toast } from '../lib/toast';
import { useRegisterCommands } from './command-menu-provider';
import { IconButton } from './icon-button';
import type { ImportCsvDialogProps } from './import-csv-dialog';
import { DropdownMenu, type MenuItem } from './menu';

type Props = {
  project: Pick<SyncRow<'project'>, 'id' | 'name' | 'prefix' | 'archived_at'>;
  /** What the page lists, which is what an export holds. */
  view: Omit<CsvView, 'name'>;
};

/**
 * The "⋯" menu of a project's header (#712): the issues as a CSV file, and new issues from one. Both are in the command
 * menu too. The import dialog's code is fetched when it is first asked for.
 */
export function ProjectCsvMenu({ project, view }: Props) {
  const button = useRef<HTMLButtonElement>(null);
  const [Dialog, setDialog] = useState<ComponentType<ImportCsvDialogProps> | null>(null);
  const [open, setOpen] = useState(false);
  const exportCsv = useExportCsv();
  const { scope, options, filters } = view;

  const exportNow = useCallback(
    () => void exportCsv({ name: project.prefix, scope, options, filters }),
    [exportCsv, project.prefix, scope, options, filters],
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

  const importable = project.archived_at === null || project.archived_at === undefined;
  const items: MenuItem[] = [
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

  return (
    <>
      <DropdownMenu
        label="Project menu"
        align="end"
        items={items}
        trigger={
          <IconButton
            ref={button}
            icon={IconDots}
            label="Project menu"
            aria-haspopup="menu"
            className="max-md:size-44"
          />
        }
      />
      {Dialog && <Dialog open={open} onOpenChange={setOpen} project={project} returnFocus={button} />}
    </>
  );
}
