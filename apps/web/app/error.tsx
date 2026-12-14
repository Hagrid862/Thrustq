'use client';

import { AppError } from '../components/app-error';

/** Errors thrown below the root layout. It replaces the whole window, a nested app shell included. */
export default function RouteError() {
  return <AppError />;
}
