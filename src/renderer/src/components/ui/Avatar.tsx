import type { CSSProperties, ReactElement } from 'react'

export type AvatarSize = 16 | 18 | 20 | 22 | 24 | 28 | 36
export type AvatarKind = 'agent' | 'project'

/** Up to two initials from a name; empty names give an empty mark. Pure, so callers and tests share it. */
export function avatarInitials(name: string): string {
  const words = name.trim().split(/[\s\-_/]+/).filter(Boolean)
  if (words.length === 0) return ''
  if (words.length === 1) return Array.from(words[0]).slice(0, 2).join('').toUpperCase()
  return (Array.from(words[0])[0] + Array.from(words[1])[0]).toUpperCase()
}

/**
 * The mark of a person: an agent is initials on a tint of its role colour (`hue`, any CSS colour or `var(--role)`),
 * a project is a solid `var(--project-N)` with `--project-ink` initials. Decorative (aria-hidden): the name is always
 * printed next to it. `done` fades a finished agent toward grey. Size 28 is the default; 36 is the large one.
 */
export function Avatar({
  initials,
  hue,
  kind = 'agent',
  size = 28,
  done,
  testId
}: {
  initials: string
  hue?: string
  kind?: AvatarKind
  size?: AvatarSize
  done?: boolean
  testId?: string
}): ReactElement {
  return (
    <span
      className={['ui-avatar', kind === 'project' ? 'is-project' : '', done ? 'is-done' : ''].filter(Boolean).join(' ')}
      data-size={size === 28 ? undefined : size}
      style={hue ? ({ '--hue': hue } as CSSProperties) : undefined}
      aria-hidden="true"
      data-testid={testId}
    >
      {initials}
    </span>
  )
}
