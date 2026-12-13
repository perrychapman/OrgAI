import type { CSSProperties, FocusEventHandler, ReactElement, ReactNode, Ref } from 'react'
import { createContext, useContext, useLayoutEffect } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { Button } from '../ui/Button'
import { Icon } from '../ui/Icon'
import { cardClass, type CardTone } from '../ui/Card'
import { DEFAULT_LAYOUT, SECTION_TITLES, type DashboardLayout, type DashSectionId, type SectionSpan } from '../../lib/dashboardLayout'
import { NARROW_CAPS, type DashCaps } from './dashCaps'

/**
 * What every Home card reads from the page (app redesign pages/Main.md): the person's layout, whether customise mode is
 * on, the caps for the current width, the page's one live region and the pin action. Provided by DashboardView.
 * `DashSection` is the frame every arrangeable card renders through: a kit card (`.ui-card`) in a grid cell.
 */

/** A message for the page's one live region; `seq` rises with every message so a repeated text still speaks. */
export interface DashboardAnnouncement {
  text: string
  seq: number
}

export interface DashboardCtx {
  layout: DashboardLayout
  customising: boolean
  caps: DashCaps
  /** Speak through `dashboard-live` (never for counts, costs, times or rows appearing). */
  announce: (text: string) => void
  /** Pin or unpin a project, announce the result and return whether the pin state changed (false at the limit). */
  togglePin: (projectId: string, name: string) => boolean
  /** Customise actions; they announce and move focus themselves. */
  move: (id: DashSectionId, dir: 'up' | 'down') => void
  setSectionHidden: (id: DashSectionId, hidden: boolean) => void
  /** Each card says whether it has something to show, so the page can give the visible ones their spans (`sectionSpans`). */
  reportEmpty: (id: DashSectionId, empty: boolean) => void
  /** The grid span of a card (`sectionSpans`); 12 while customising. */
  spanOf: (id: DashSectionId) => SectionSpan
  /** The page is staging its arrival (lib/usePageArrival): cards rise, charts draw, figures count up. */
  arriving: boolean
  /** Pause motion (layout.motionPaused) or reduced motion: loops show their static end state. */
  still: boolean
}

const noop = (): void => undefined

export const DashboardContext = createContext<DashboardCtx>({
  layout: DEFAULT_LAYOUT,
  customising: false,
  caps: NARROW_CAPS,
  announce: noop,
  togglePin: () => false,
  move: noop,
  setSectionHidden: noop,
  reportEmpty: noop,
  spanOf: () => 12,
  arriving: false,
  still: false
})

export function useDashboard(): DashboardCtx {
  return useContext(DashboardContext)
}

/** The heading id of a card, for `aria-labelledby` and for focus moves ("now" is Working now). */
export const sectionHeadingId = (id: DashSectionId | 'now' | 'needs'): string => `dash-h-${id}`

/** The class of a grid cell for a span (12 has none: a cell spans the row by default). */
export const spanClass = (span: SectionSpan | 3): string => (span === 12 ? '' : `c${span}`)

/** The arrival classes and stagger of a card: it rises in reading order, at most six steps (motion.css). */
export function arriveProps(arriving: boolean, index: number): { className: string; style?: CSSProperties } {
  return arriving ? { className: 'motion-arrive-band', style: { '--i': Math.max(0, Math.min(index, 5)) } as CSSProperties } : { className: '' }
}

export interface DashSectionProps {
  id: DashSectionId
  /** The card's own test id (`dash-resume`, `dash-todos`, ...), on the `section` element. */
  testId: string
  /** True when there is nothing to show: outside customise mode nothing renders. */
  empty: boolean
  /** A count next to the title (shown when above zero). */
  count?: number
  countTestId?: string
  /** The one control or link at the end of the title row. */
  action?: ReactNode
  /** A footer line (a "Show N more" link). */
  footer?: ReactNode
  tone?: CardTone
  /** The body is a list of rows that run to the card's edges (no body padding). */
  list?: boolean
  /** Extra class names for the `section`. */
  className?: string
  /**
   * Your week: the card frame is not drawn; the children are grid cells of their own (four stat tiles and the activity
   * card) and the section is `display: contents`, so they sit in the page grid. Its heading is for assistive tech only.
   */
  bare?: boolean
  sectionRef?: Ref<HTMLElement>
  headingRef?: Ref<HTMLHeadingElement>
  /** Extra attributes for the `section` (data-*). */
  sectionData?: Record<`data-${string}`, string | number | undefined>
  onFocus?: FocusEventHandler<HTMLElement>
  onBlur?: FocusEventHandler<HTMLElement>
  children?: ReactNode
}

/**
 * The frame of one arrangeable card: a grid cell (`dash-section[data-section][data-state]`) holding, while customising,
 * the control row, and the kit card with its h2. Outside customise mode a hidden or empty card renders nothing and the
 * grid closes up.
 */
export function DashSection({ id, testId, empty, count, countTestId, action, footer, tone, list, className, bare, sectionRef, headingRef, sectionData, onFocus, onBlur, children }: DashSectionProps): ReactElement | null {
  const { layout, customising, reportEmpty, spanOf, arriving, move, setSectionHidden } = useDashboard()
  const hidden = layout.hidden.includes(id)
  useLayoutEffect(() => {
    reportEmpty(id, empty)
  }, [id, empty, reportEmpty])
  useLayoutEffect(() => () => reportEmpty(id, true), [id, reportEmpty])

  if (!customising && (hidden || empty)) return null
  const title = SECTION_TITLES[id]
  const state = hidden ? 'hidden' : empty ? 'empty' : 'shown'
  const index = layout.order.indexOf(id)
  const first = index <= 0
  const last = index >= layout.order.length - 1
  const shown = !hidden && !empty
  const head = (
    <div className="ui-card-h">
      <h2 id={sectionHeadingId(id)} ref={headingRef} tabIndex={-1} data-section-heading="">
        {title}
      </h2>
      {count !== undefined && count > 0 && (
        <span className={tone === 'needs' ? 'ui-count is-needs' : 'ui-count'} data-testid={countTestId}>
          {count}
        </span>
      )}
      {action && <div className="ui-card-act">{action}</div>}
    </div>
  )

  // Your week outside customise mode: its cells join the page grid directly.
  if (bare && !customising) {
    return (
      <section ref={sectionRef} className="hp-contents" data-testid={testId} data-section={id} aria-labelledby={sectionHeadingId(id)} onFocus={onFocus} onBlur={onBlur} {...sectionData}>
        <h2 id={sectionHeadingId(id)} ref={headingRef} tabIndex={-1} data-section-heading="" className="sr-only">
          {title}
        </h2>
        {children}
      </section>
    )
  }

  const span = customising ? 12 : spanOf(id)
  const arrive = arriveProps(arriving && shown, index + 2)
  return (
    <div
      className={['hp-slot', spanClass(span), arrive.className].filter(Boolean).join(' ')}
      style={arrive.style}
      data-testid="dash-section"
      data-section={id}
      data-state={state}
      data-span={span}
    >
      {customising && (
        <div className="hp-arrange motion-fade" role="group" aria-label={hidden ? `Arrange ${title}, hidden` : empty ? `Arrange ${title}, nothing to show right now` : `Arrange ${title}`} data-testid="dash-section-controls" data-section={id}>
          <span className="hp-arrange-title" aria-hidden="true">
            {hidden ? `${title}, hidden` : empty ? `${title}: nothing to show right now.` : title}
          </span>
          {/* Native buttons with the IconButton look: aria-disabled (not disabled) at the ends keeps focus and still announces. */}
          <button type="button" className="icon-btn size-sm" data-testid="dash-section-up" aria-label={`Move ${title} up`} title={`Move ${title} up`} aria-disabled={first ? 'true' : undefined} onClick={() => move(id, 'up')}>
            <Icon icon={ChevronUp} size="sm" />
          </button>
          <button type="button" className="icon-btn size-sm" data-testid="dash-section-down" aria-label={`Move ${title} down`} title={`Move ${title} down`} aria-disabled={last ? 'true' : undefined} onClick={() => move(id, 'down')}>
            <Icon icon={ChevronDown} size="sm" />
          </button>
          {hidden ? (
            <Button variant="ghost" size="sm" testId="dash-section-show" ariaLabel={`Show ${title}`} onClick={() => setSectionHidden(id, false)}>
              Show
            </Button>
          ) : (
            <Button variant="ghost" size="sm" testId="dash-section-hide" ariaLabel={`Hide ${title}`} onClick={() => setSectionHidden(id, true)}>
              Hide
            </Button>
          )}
        </div>
      )}
      {shown &&
        (bare ? (
          <section ref={sectionRef} className="hp-week-arrange" data-testid={testId} data-section={id} aria-labelledby={sectionHeadingId(id)} onFocus={onFocus} onBlur={onBlur} {...sectionData}>
            <h2 id={sectionHeadingId(id)} ref={headingRef} tabIndex={-1} data-section-heading="" className="sr-only">
              {title}
            </h2>
            <div className="ui-grid">{children}</div>
          </section>
        ) : (
          <section ref={sectionRef} className={cardClass(tone, ['hp-card', list ? 'hp-list-card' : '', className ?? ''].filter(Boolean).join(' '))} data-testid={testId} aria-labelledby={sectionHeadingId(id)} onFocus={onFocus} onBlur={onBlur} {...sectionData}>
            {head}
            {list ? children : <div className="ui-card-b">{children}</div>}
            {footer && <div className="ui-card-f">{footer}</div>}
          </section>
        ))}
    </div>
  )
}

/**
 * A fixed card of the page (Needs you, Working now, the project homes' cards): the same kit card with an h2 whose id
 * other rules can focus, outside the arrangeable list.
 */
export function HomeCard({
  title,
  headingId,
  testId,
  count,
  countTestId,
  countPing,
  onCountPingEnd,
  action,
  footer,
  tone,
  list,
  className,
  span,
  arrive,
  sectionRef,
  headingRef,
  onFocus,
  onBlur,
  sectionData,
  children
}: {
  title: string
  headingId: string
  testId: string
  count?: number | string
  countTestId?: string
  countPing?: boolean
  onCountPingEnd?: () => void
  action?: ReactNode
  footer?: ReactNode
  tone?: CardTone
  list?: boolean
  className?: string
  span: SectionSpan | 3 | 8
  /** Arrival stagger index, or undefined when the page is not arriving. */
  arrive?: number
  sectionRef?: Ref<HTMLElement>
  headingRef?: Ref<HTMLHeadingElement>
  onFocus?: FocusEventHandler<HTMLElement>
  onBlur?: FocusEventHandler<HTMLElement>
  sectionData?: Record<`data-${string}`, string | number | undefined>
  children?: ReactNode
}): ReactElement {
  const a = arriveProps(arrive !== undefined, arrive ?? 0)
  const cellClass = [span === 12 ? '' : `c${span}`, a.className].filter(Boolean).join(' ')
  return (
    <div className={cellClass || undefined} style={a.style}>
      <section ref={sectionRef} className={cardClass(tone, ['hp-card', list ? 'hp-list-card' : '', className ?? ''].filter(Boolean).join(' '))} data-testid={testId} aria-labelledby={headingId} onFocus={onFocus} onBlur={onBlur} {...sectionData}>
        <div className="ui-card-h">
          <h2 id={headingId} ref={headingRef} tabIndex={-1} data-section-heading="">
            {title}
          </h2>
          {count !== undefined && count !== 0 && count !== '' && (
            <span
              className={tone === 'needs' ? 'ui-count is-needs' : 'ui-count'}
              data-testid={countTestId}
              data-ping={countPing ? '' : undefined}
              onAnimationEnd={onCountPingEnd}
            >
              {count}
            </span>
          )}
          {action && <div className="ui-card-act">{action}</div>}
        </div>
        {list ? children : children !== undefined && children !== null && <div className="ui-card-b">{children}</div>}
        {footer && <div className="ui-card-f">{footer}</div>}
      </section>
    </div>
  )
}
