import { z } from 'zod';

// Estimates (docs/product/estimates.md): how big an issue is, on a scale its team picks. The stored value is a small
// whole number; the scale decides which numbers can be picked and how they read.

/** A team's estimate scale. `none` is off: no estimate shows and none can be set. */
export const estimateScaleSchema = z.enum(['none', 'exponential', 'fibonacci', 'linear', 'tshirt']);

export type EstimateScale = z.infer<typeof estimateScaleSchema>;

/** The largest estimate any scale may hold. The database check is written from it. */
export const ESTIMATE_MAX = 100;

export const estimateSchema = z.int().min(1).max(ESTIMATE_MAX);

/** The values that can be picked on each scale, smallest first. */
export const ESTIMATE_SCALE_VALUES: Readonly<Record<EstimateScale, readonly number[]>> = {
  none: [],
  exponential: [1, 2, 4, 8, 16],
  fibonacci: [1, 2, 3, 5, 8],
  linear: [1, 2, 3, 4, 5],
  tshirt: [1, 2, 3, 5, 8],
};

const TSHIRT_SIZES: Readonly<Record<number, string>> = { 1: 'XS', 2: 'S', 3: 'M', 5: 'L', 8: 'XL' };

/** Whether the server takes `value` for an issue of a team with this scale. */
export function isEstimateOnScale(scale: EstimateScale, value: number): boolean {
  return ESTIMATE_SCALE_VALUES[scale].includes(value);
}

/**
 * How an estimate reads. A T-shirt team sees sizes. A value the scale doesn't have (set before the team changed its
 * scale, or in another team before a move) reads as its number.
 */
export function estimateLabel(scale: EstimateScale, value: number): string {
  return (scale === 'tshirt' ? TSHIRT_SIZES[value] : undefined) ?? String(value);
}
