import { cx } from '../lib/cx';
import { progressSentence } from '../lib/project/format';

type Props = {
  done: number;
  total: number;
  /** The accessible name ("Website progress"). Without one the bar is decoration: the words beside it say it all. */
  label?: string;
  /** What is read as its value ("3 of 5 done (60%)"), with `label`. */
  valueText?: string;
  className?: string;
};

/**
 * The one progress bar: how much of something is done, in the "done" status color on a quiet track. A native
 * `<progress>`, drawn the same in every engine. Always beside its words, so the bar is never the only signal.
 */
export function ProgressBar({ done, total, label, valueText, className }: Props) {
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <progress
      aria-hidden={label ? undefined : true}
      aria-label={label}
      aria-valuetext={label ? (valueText ?? progressSentence({ done, total })) : undefined}
      max={100}
      value={percent}
      className={cx(
        'h-6 shrink-0 appearance-none overflow-hidden rounded-full border border-transparent bg-surface-chip',
        '[&::-webkit-progress-bar]:bg-transparent [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-status-done [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-status-done',
        // Forced colors drops backgrounds: the track keeps its outline, the filled part a system color.
        'forced-colors:[&::-webkit-progress-value]:bg-[Highlight] forced-colors:[&::-webkit-progress-value]:[forced-color-adjust:none] forced-colors:[&::-moz-progress-bar]:bg-[Highlight] forced-colors:[&::-moz-progress-bar]:[forced-color-adjust:none]',
        className ?? 'w-88',
      )}
    />
  );
}
