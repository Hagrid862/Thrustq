'use client';

import { useEffect } from 'react';
import { AppError } from '../components/app-error';
import { safeReportError } from '../lib/report-error';

/** Errors thrown below the root layout. It replaces the whole window, a nested app shell included. */
export default function RouteError({ error }: { error?: Error }) {
  // A boundary keeps the error from `window`, where the error tracker listens.
  useEffect(() => {
    if (error) safeReportError(error);
  }, [error]);
  return <AppError />;
}
