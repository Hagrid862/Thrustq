'use client';

import '@fontsource-variable/inter/opsz.css';
import './globals.css';
import { AppError } from '../components/app-error';

/** Errors thrown by the root layout itself, so this brings its own document and styles. */
export default function GlobalError() {
  return (
    <html lang="en">
      <body>
        <AppError />
      </body>
    </html>
  );
}
