import { useColor } from '@lurtia/lurt-native';
import type { LabelColor } from '@thrustq/shared';

/** The colours of a label, from the theme. */
export function useLabelColors(): Record<LabelColor, string> {
  return {
    red: useColor('danger'),
    blue: useColor('avatar-blue-fg'),
    purple: useColor('avatar-violet-fg'),
    orange: useColor('warning'),
    green: useColor('success'),
  };
}
