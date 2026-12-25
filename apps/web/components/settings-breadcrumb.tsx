import Link from 'next/link';

/**
 * "Team / Team settings" or "Project / Project settings": the header of a settings page names what it is the settings
 * of, as the other pages' breadcrumbs do. It is the page's `h1`; the ring of the link is inset, the `h1` clips.
 */
export function SettingsBreadcrumb({ href, name, page }: { href: string | null; name: string; page: string }) {
  return (
    <span className="flex min-w-0 items-baseline">
      {href && (
        <>
          <Link
            href={href}
            className="min-w-24 truncate rounded-4 text-text-tertiary -outline-offset-2 hover:text-text-secondary max-md:-mx-6 max-md:-my-12 max-md:px-6 max-md:py-12"
          >
            {name}
          </Link>
          <span aria-hidden className="shrink-0 px-6 text-text-tertiary">
            /
          </span>
        </>
      )}
      <span className="min-w-0 truncate">{page}</span>
    </span>
  );
}
