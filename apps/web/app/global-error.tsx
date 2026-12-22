'use client';

import '@fontsource-variable/inter/opsz.css';
import './globals.css';
import { useEffect } from 'react';
import { AppError } from '../components/app-error';
import { safeReportError } from '../lib/report-error';

/** Errors thrown by the root layout itself, so this brings its own document and styles. */
export default function GlobalError({ error }: { error?: Error }) {
  useEffect(() => {
    if (error) safeReportError(error);
  }, [error]);
  return (
    <html lang="en">
      <body>
        <AppError />
      </body>
    </html>
  );
}
