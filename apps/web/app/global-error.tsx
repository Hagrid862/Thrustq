'use client';

import '@fontsource-variable/inter/opsz.css';
import './globals.css';
import { useEffect } from 'react';
import { AppError } from '../components/app-error';
import { safeReportError } from '../lib/report-error';
import { readThemeChoice } from '../lib/theme';

/** Errors thrown by the root layout itself, so this brings its own document and styles. */
export default function GlobalError({ error }: { error?: Error }) {
  useEffect(() => {
    if (error) safeReportError(error);
  }, [error]);
  const theme = typeof document === 'undefined' ? 'system' : readThemeChoice();
  return (
    <html lang="en" data-theme={theme === 'system' ? undefined : theme} suppressHydrationWarning>
      <body>
        <AppError />
      </body>
    </html>
  );
}
