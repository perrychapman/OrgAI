import type { ScheduleChip } from '@shared/view/schedules'
import type { StatusState } from '../ui/Status'

/** The kit's status dot for a schedule's state word (the word always shows; the dot never carries it alone). */
export function chipState(label: ScheduleChip['label']): StatusState {
  switch (label) {
    case 'Active':
      return 'done'
    case 'Needs attention':
      return 'needs'
    case 'Paused':
      return 'paused'
    default:
      return 'stopped'
  }
}
