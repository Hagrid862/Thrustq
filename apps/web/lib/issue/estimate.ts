/** How estimates read on screen (#702). The scales themselves are in `@thrustq/shared`. */
import { ESTIMATE_SCALE_VALUES, type EstimateScale, estimateLabel } from '@thrustq/shared';

/** "M" for a T-shirt team, else "3 points". Where the number would stand alone and say nothing. */
export function estimateName(scale: EstimateScale, value: number): string {
  const label = estimateLabel(scale, value);
  if (label !== String(value)) return label;
  return value === 1 ? '1 point' : `${value} points`;
}

export function estimateChangeText(scale: EstimateScale, value: number | null): string {
  return value === null ? 'Estimate removed' : `Estimate set to ${estimateName(scale, value)}`;
}

/** What the scale offers, for its row in team settings: "XS, S, M, L, XL". */
export const scaleValuesText = (scale: EstimateScale): string =>
  ESTIMATE_SCALE_VALUES[scale].map((value) => estimateLabel(scale, value)).join(', ');
