import { useColor } from '@lurtia/lurt-native';
import type { IssuePriority, IssueStatus } from '@thrustq/shared';
import {
  Circle,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleDotDashed,
  CircleQuestionMark,
  CircleSlash,
  CircleX,
  Minus,
  SignalHigh,
  SignalLow,
  SignalMedium,
  TriangleAlert,
} from 'lucide-react-native';
import { View } from 'react-native';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';
import { PRIORITY_NAMES, STATUS_NAMES } from '../lib/issue-meta';

const STATUS_ICONS = {
  triage: CircleQuestionMark,
  backlog: CircleDashed,
  todo: Circle,
  in_progress: CircleDotDashed,
  in_review: CircleDot,
  done: CircleCheck,
  canceled: CircleX,
  duplicate: CircleSlash,
} as const;

const PRIORITY_ICONS = {
  urgent: TriangleAlert,
  high: SignalHigh,
  medium: SignalMedium,
  low: SignalLow,
  none: Minus,
} as const;

/** The status as a shape and a colour; a change swaps the shape in. */
export function StatusIcon({ status, size = 18 }: { status: IssueStatus; size?: number }) {
  const colors = {
    triage: useColor('warning'),
    backlog: useColor('text-subtle'),
    todo: useColor('text-muted'),
    in_progress: useColor('warning'),
    in_review: useColor('accent'),
    done: useColor('success'),
    canceled: useColor('text-subtle'),
    duplicate: useColor('text-subtle'),
  };
  const Icon = STATUS_ICONS[status];
  return (
    <View aria-label={STATUS_NAMES[status]} accessible role="img">
      <Animated.View key={status} entering={ZoomIn.duration(180)}>
        <Icon size={size} color={colors[status]} />
      </Animated.View>
    </View>
  );
}

export function PriorityIcon({ priority, size = 18 }: { priority: IssuePriority; size?: number }) {
  const danger = useColor('danger');
  const muted = useColor('text-muted');
  const subtle = useColor('text-subtle');
  const Icon = PRIORITY_ICONS[priority];
  return (
    <View aria-label={PRIORITY_NAMES[priority]} accessible role="img">
      <Animated.View key={priority} entering={FadeIn.duration(180)}>
        <Icon size={size} color={priority === 'urgent' ? danger : priority === 'none' ? subtle : muted} />
      </Animated.View>
    </View>
  );
}
