import type { CSSProperties, ReactElement } from 'react'
import { BookOpen, CircleHelp, CornerDownRight, Eye, FileText, GitMerge, Globe, ListChecks, Pencil, Plug, Search, SquareTerminal } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Icon } from './Icon'

/** SPEC 6a: the kind of thing an agent is doing. */
export type ActivityKind = 'read' | 'search' | 'edit' | 'run' | 'merge' | 'skill' | 'service' | 'web' | 'handoff' | 'step' | 'decision' | 'watching'

export const ACTIVITY_ICONS: Record<ActivityKind, LucideIcon> = {
  read: FileText,
  search: Search,
  edit: Pencil,
  run: SquareTerminal,
  merge: GitMerge,
  skill: BookOpen,
  service: Plug,
  web: Globe,
  handoff: CornerDownRight,
  step: ListChecks,
  decision: CircleHelp,
  watching: Eye
}

/** The icon of a kind; an unknown kind (an unrecognised tool) gets the Run icon. */
export function activityIcon(kind: string): LucideIcon {
  return (ACTIVITY_ICONS as Record<string, LucideIcon | undefined>)[kind] ?? SquareTerminal
}

/**
 * A 20 px tile with a 12 px icon for an action in the stream, tinted with the acting agent's `hue`. `bare` drops the
 * tile (the activity line on an agent card); `failed` puts a danger rim on the tile. Decorative: the line beside it
 * always says what happened.
 */
export function ActivityIcon({ kind, hue, bare, failed, testId }: { kind: ActivityKind | string; hue?: string; bare?: boolean; failed?: boolean; testId?: string }): ReactElement {
  return (
    <span
      className={['ui-ico', bare ? 'is-bare' : '', failed ? 'is-failed' : ''].filter(Boolean).join(' ')}
      style={hue ? ({ '--hue': hue } as CSSProperties) : undefined}
      aria-hidden="true"
      data-kind={kind}
      data-testid={testId}
    >
      <Icon icon={activityIcon(kind)} size="xs" />
    </span>
  )
}
