import Link from 'next/link';
import { cx } from '../lib/cx';

/**
 * "Team / Team settings" or "Team / Project / Project settings": the header of a settings page names what it is the
 * settings of, as the other pages' breadcrumbs do. It is the page's `h1`; the ring of a link is inset, the `h1` clips,
 * and the link's 4 px of padding keep it off the letters. A project's team leaves below `md`.
 */
export function SettingsBreadcrumb({
  team,
  href,
  name,
  page,
}: {
  /** The team of a project, before the project. */
  team?: { href: string; name: string };
  href: string | null;
  name: string;
  page: string;
}) {
  const link =
    '-mx-4 -my-2 min-w-32 truncate rounded-4 px-4 py-2 text-text-tertiary -outline-offset-2 hover:text-text-secondary max-md:-mx-6 max-md:-my-12 max-md:px-6 max-md:py-12';
  const divider = 'shrink-0 px-6 text-text-tertiary';
  return (
    <span className="flex min-w-0 items-baseline">
      {team && (
        <>
          <Link href={team.href} className={cx(link, 'shrink-9999 max-md:hidden')}>
            {team.name}
          </Link>
          <span aria-hidden className={cx(divider, 'max-md:hidden')}>
            /
          </span>
        </>
      )}
      {href && (
        <>
          <Link href={href} className={link}>
            {name}
          </Link>
          <span aria-hidden className={divider}>
            /
          </span>
        </>
      )}
      <span className="min-w-0 truncate">{page}</span>
    </span>
  );
}
