import type { ReactElement } from 'react'
import { projectHue, projectMonogram } from '../../lib/projectIdentity'
import { Avatar, type AvatarSize } from '../ui/Avatar'

export type ProjectBadgeSize = 'xs' | 'sm' | 'md' | 'lg'

const SIZE: Record<ProjectBadgeSize, AvatarSize> = { xs: 16, sm: 20, md: 28, lg: 36 }

/**
 * A project's identity mark (FOUNDATIONS.md "Avatar", kind project): its monogram on its identity hue
 * (`var(--project-N)`), drawn by the kit's Avatar. Decorative (`aria-hidden`): the project's name is always in text or in
 * the accessible name of the control beside it, so colour and monogram are never the only signal. `projectId` empty
 * (Chat) draws the neutral mark. Project hues are for this mark only, never for bars (SPEC section 5).
 */
export function ProjectBadge({ projectId, name, size = 'sm' }: { projectId: string | null | undefined; name: string; size?: ProjectBadgeSize }): ReactElement {
  const hue = projectHue(projectId)
  return (
    <span className="hp-badge" data-testid="dash-project-badge" data-project={projectId ?? ''} data-hue={hue} title={size === 'xs' ? undefined : name}>
      <Avatar initials={size === 'xs' ? '' : projectMonogram(name)} hue={hue > 0 ? `var(--project-${hue})` : undefined} kind="project" size={SIZE[size]} />
    </span>
  )
}
