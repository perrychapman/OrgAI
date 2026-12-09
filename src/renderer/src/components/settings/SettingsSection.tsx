import type { ReactElement, ReactNode, Ref } from 'react'
import { createContext, useContext, useId } from 'react'

/** The active pane's label, provided by `SettingsPage`. A section titled the same as its pane hides its (h3) title visually. */
export const PaneTitleContext = createContext<string | null>(null)

/**
 * Heading level of a `SettingsGroup` title: h4 inside a `SettingsSection` (under its h3), h3 where a group sits
 * directly under the pane's h2 (the Advanced disclosure body). Keeps the outline without skipped levels (UI review L8).
 */
export const GroupHeadingLevelContext = createContext<3 | 4>(4)

/**
 * One settings section, the same on both pages: a title (h3, under the pane's h2; one tier above row labels), an
 * optional one-line lead, an optional actions slot (buttons that act on the whole section) and then its content
 * (usually `SettingsCard`s). `id` is the stable DOM id deep links and e2e use; `titleId` pins the heading's id
 * (default: generated). When the title repeats the pane heading it stays in the accessibility tree but is hidden.
 */
export function SettingsSection({
  id,
  title,
  titleId: pinnedTitleId,
  description,
  leadId,
  actions,
  testId,
  sectionRef,
  children
}: {
  id: string
  title: string
  titleId?: string
  /** One line under the title. */
  description?: ReactNode
  /** DOM id of the lead paragraph, so controls can reference it with aria-describedby. */
  leadId?: string
  /** Section-level buttons, right of the title (wraps below it when narrow). */
  actions?: ReactNode
  testId?: string
  sectionRef?: Ref<HTMLElement>
  children: ReactNode
}): ReactElement {
  const generated = useId()
  const titleId = pinnedTitleId ?? generated
  const paneTitle = useContext(PaneTitleContext)
  const repeats = paneTitle !== null && paneTitle.toLowerCase() === title.toLowerCase()
  return (
    <section id={id} ref={sectionRef} className="settings-section" aria-labelledby={titleId} data-testid={testId}>
      <header className="settings-section-head">
        <div className="settings-section-heading">
          <h3 id={titleId} className={`settings-section-title${repeats ? ' sr-only' : ''}`}>
            {title}
          </h3>
          {description && <p id={leadId} className="settings-section-lead">{description}</p>}
        </div>
        {actions && <div className="settings-section-actions">{actions}</div>}
      </header>
      <GroupHeadingLevelContext.Provider value={4}>{children}</GroupHeadingLevelContext.Provider>
    </section>
  )
}

/** Lower-tier heading (caption, sentence case) above a card or a run of rows inside a section. */
export function SettingsGroup({ title, id, testId, children }: { title: string; /** Stable DOM id for deep links (the heading is focused on landing). */ id?: string; testId?: string; children: ReactNode }): ReactElement {
  const titleId = useId()
  const Heading = useContext(GroupHeadingLevelContext) === 3 ? 'h3' : 'h4'
  return (
    <div id={id} className="settings-group" role="group" aria-labelledby={titleId} data-testid={testId}>
      <Heading id={titleId} className="settings-group-title" tabIndex={id ? -1 : undefined}>
        {title}
      </Heading>
      {children}
    </div>
  )
}
