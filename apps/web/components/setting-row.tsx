import type { ReactNode } from 'react';

/** The width of a setting's value picker, so the values of a section stand in one column. */
export const settingValue = 'w-176 shrink-0 max-md:w-144';

/**
 * One setting of a settings page: what it is on the left, the control that shows its value at the right edge of the
 * column, as the members' roles and the statuses' actions stand.
 */
export function SettingRow({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-32 items-center justify-between gap-16 max-md:min-h-44">
      <div className="flex min-w-0 flex-col">
        <span className="text-body text-text-primary">{label}</span>
        {hint && <span className="text-small text-text-tertiary">{hint}</span>}
      </div>
      {children}
    </div>
  );
}
