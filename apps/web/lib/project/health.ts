import type { ProjectHealth } from '@thrustq/shared';

export const healthNames: Record<ProjectHealth, string> = {
  on_track: 'On track',
  at_risk: 'At risk',
  off_track: 'Off track',
};
