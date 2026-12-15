import { useViewMotion } from '../lib/useViewMotion'
import type { KeyboardEvent, ReactElement } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MessageSquare, Plus } from 'lucide-react'
import { openNewChat, useAppStore } from '../store/useAppStore'
import { Button, buttonClass } from '../components/ui/Button'
import { Banner } from '../components/ui/Banner'
import { TopBar } from '../components/ui/TopBar'
import { Grid } from '../components/ui/Page'
import { forgetNoticeText } from '../lib/dashboard'
import { registerProjectHues } from '../lib/projectIdentity'
import { tokenMs } from '../lib/useExitPresence'
import { useReducedMotion } from '../lib/canvas'
import { usePageArrival } from '../lib/usePageArrival'
import { useNavButtons } from '../lib/useNavHistory'
import {
  FOCUS_TITLES,
  SECTION_TITLES,
  atEndText,
  moveSection,
  movedText,
  pruneLayoutPins,
  resetLayout,
  sectionSpans,
  setFocus,
  setHidden,
  setMotionPaused,
  togglePin as togglePinIn,
  PIN_LIMIT,
  type DashSectionId,
  type FocusFigure
} from '../lib/dashboardLayout'
import { hasParkedDraft } from '../components/dashboard/NewProjectForm'
import { DashboardContext, sectionHeadingId, type DashboardAnnouncement, type DashboardCtx } from '../components/dashboard/DashboardContext'
import { DashboardLive } from '../components/dashboard/DashboardLive'
import { useDashboardLayout } from '../components/dashboard/useDashboardLayout'
import { HomeContext } from '../components/dashboard/HomeContext'
import { HomeHero } from '../components/dashboard/HomeHero'
import { CustomiseBar } from '../components/dashboard/CustomiseBar'
import { NeedsYouCard } from '../components/dashboard/AttentionColumn'
import { useLastSeen } from '../components/dashboard/useLastSeen'
import { useArrivalSignature, useWaitingRuns } from '../components/dashboard/useDashboardData'
import { ProjectsGrid } from '../components/dashboard/ProjectsGrid'
import { RightNowBand } from '../components/dashboard/RightNowBand'
import { PickUpSection } from '../components/dashboard/PickUpSection'
import { UpNextSection } from '../components/dashboard/UpNextSection'
import { TodosSection } from '../components/dashboard/TodosSection'
import { WeekSection } from '../components/dashboard/WeekSection'
import { CommitsSection } from '../components/dashboard/CommitsSection'
import { useDashCaps } from '../components/dashboard/dashCaps'
import { NewProjectDialog } from '../components/dashboard/NewProjectDialog'
import { FirstLaunch } from '../components/dashboard/FirstLaunch'
import { SecretNotices } from '../components/dashboard/SecretNotices'
import { useTeamAttentionItems } from '../lib/menuActions'
import AppNavigateBanner from '../components/AppNavigateBanner'
import { focusLaterUnlessMoved, mayRestoreFocus } from '../lib/laterFocus'

/** The last openNewProject() request this view acted on, so a request is consumed once. */
let consumedNewProjectRequest = 0

const CONTROL = (id: DashSectionId, testId: string): string => `[data-testid=dash-section-controls][data-section="${id}"] [data-testid="${testId}"]`

/** Focus an element found after React has rendered (a moved card's DOM node may have been re-inserted), unless the person has moved on. */
function focusLater(selector: string): void {
  focusLaterUnlessMoved(() => document.querySelector<HTMLElement>(selector))
}

/** One `.motion-ring` on a card's slot after a move (restarts on a second move); none under reduced motion. */
function ringSection(id: DashSectionId): void {
  if (tokenMs('--dur-slow') < 1) return
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLElement>(`[data-testid=dash-section][data-section="${id}"]`)
    if (!el) return
    el.classList.remove('motion-ring')
    void el.offsetWidth
    el.classList.add('motion-ring')
    el.addEventListener('animationend', () => el.classList.remove('motion-ring'), { once: true })
  })
}

/**
 * Home (app redesign docs/design/app-design-system/pages/Main.md): the top bar, then one page frame (`.ui-page`) with the
 * context row (the status sentence, New chat, New project, Customise) and one 12-column grid in the fixed zone order:
 * the ask box; Needs you and Working now; the arrangeable cards in the person's order (Your week's four stat tiles and
 * activity grid, Commits this week, Pick up, To-dos, Up next, Projects). A card with nothing to show is not drawn and
 * the grid closes up. First launch (no projects) keeps the start choice under the sentence and shows no ask box.
 *
 * Kept from the old Dashboard: the layout store and Customise (move, hide, the focus figure, Reset, Pause motion), the
 * page's one live region, page arrival, focus return to Customise and Escape leaving it, the New project request, the
 * secret and forget notices.
 */
export default function DashboardView(): ReactElement {
  const projects = useAppStore((s) => s.projects)
  const appInfo = useAppStore((s) => s.appInfo)
  const loadAppInfo = useAppStore((s) => s.loadAppInfo)
  const loadAllHistory = useAppStore((s) => s.loadAllHistory)
  const newProjectRequest = useAppStore((s) => s.newProjectRequest)
  const forgetNotice = useAppStore((s) => s.forgetNotice)
  const setForgetNotice = useAppStore((s) => s.setForgetNotice)
  const nav = useNavButtons()
  const { lastSeen, firstVisit } = useLastSeen()
  // A form parked by its connection link comes back open.
  const [formOpen, setFormOpen] = useState(() => hasParkedDraft())
  const [announce, setAnnounce] = useState<DashboardAnnouncement | null>(null)
  const say = useCallback((text: string): void => setAnnounce((a) => ({ text, seq: (a?.seq ?? 0) + 1 })), [])

  useEffect(() => {
    void loadAppInfo()
    void loadAllHistory()
  }, [loadAppInfo, loadAllHistory])

  // openNewProject() opens the form once, whether it fired before or after this view mounted.
  useEffect(() => {
    if (newProjectRequest > consumedNewProjectRequest) {
      consumedNewProjectRequest = newProjectRequest
      setFormOpen(true)
    }
  }, [newProjectRequest])

  const mockAvailable = !!appInfo?.mockAdapter
  const empty = projects.length === 0
  // Project identity hues for this list, before any card renders (idempotent for the same ids; projectIdentity.ts).
  registerProjectHues(projects.map((p) => p.id))

  // ---- Layout and customise ----
  const [layout, updateLayout] = useDashboardLayout()
  const layoutRef = useRef(layout)
  layoutRef.current = layout
  const [customising, setCustomising] = useState(false)
  const caps = useDashCaps()
  const [emptyOf, setEmptyOf] = useState<Partial<Record<DashSectionId, boolean>>>({})
  const reportEmpty = useCallback((id: DashSectionId, isEmpty: boolean) => setEmptyOf((m) => (m[id] === isEmpty ? m : { ...m, [id]: isEmpty })), [])
  const customiseRef = useRef<HTMLButtonElement>(null)

  // Page arrival (lib/usePageArrival): staged once when the person arrives or the app opens here, and again only when what
  // the page shows has changed since they last saw it. Pause motion (saved) also stops the arrival, not only the loops.
  const signature = useArrivalSignature()
  const staged = usePageArrival('dashboard', signature)
  const arriving = staged && !layout.motionPaused
  const reduced = useReducedMotion()
  const still = layout.motionPaused || reduced
  const viewMotion = useViewMotion(still ? null : String(customising))

  // A deleted project's pin goes with it. Only once projects are known, so a load in progress never drops pins.
  useEffect(() => {
    if (projects.length > 0) updateLayout((l) => pruneLayoutPins(l, projects.map((p) => p.id)))
  }, [projects, updateLayout])

  const visible = layout.order.filter((id) => !layout.hidden.includes(id) && emptyOf[id] === false)
  const spans = sectionSpans(visible)
  const spanKey = visible.map((id) => `${id}:${spans[id]}`).join(',')

  // Needs you is drawn only while a decision is open; then Working now shares its row, else takes it.
  const waitingRuns = useWaitingRuns()
  const teamItems = useTeamAttentionItems()
  const needsShown = waitingRuns.length > 0 || teamItems.length > 0

  const move = useCallback(
    (id: DashSectionId, dir: 'up' | 'down') => {
      const next = moveSection(layoutRef.current, id, dir)
      if (next === layoutRef.current) {
        say(atEndText(id, dir))
        return
      }
      updateLayout(() => next)
      say(movedText(next, id, dir))
      focusLater(CONTROL(id, `dash-section-${dir}`))
      ringSection(id)
    },
    [say, updateLayout]
  )
  const setSectionHidden = useCallback(
    (id: DashSectionId, hide: boolean) => {
      updateLayout((l) => setHidden(l, id, hide))
      say(`${SECTION_TITLES[id]} ${hide ? 'hidden' : 'shown'}.`)
      focusLater(CONTROL(id, hide ? 'dash-section-show' : 'dash-section-hide'))
    },
    [say, updateLayout]
  )
  const togglePin = useCallback(
    (projectId: string, name: string): boolean => {
      const prev = layoutRef.current
      const next = togglePinIn(prev, projectId)
      if (next === prev) {
        say(`The pin limit is ${PIN_LIMIT}.`)
        return false
      }
      updateLayout(() => next)
      // Pins keep pin order, so a new pin is first only when it is the only one; otherwise say where it went.
      const at = next.pinned.indexOf(projectId)
      say(at < 0 ? `Unpinned ${name}.` : at === 0 ? `Pinned ${name}. It is now first.` : `Pinned ${name}. It is pin ${at + 1} of ${next.pinned.length}.`)
      return true
    },
    [say, updateLayout]
  )
  const reset = (): void => {
    updateLayout(resetLayout)
    say('Layout reset to the default.')
  }
  const chooseFocus = (focus: FocusFigure): void => {
    updateLayout((l) => setFocus(l, focus))
    say(`Your week now leads with ${FOCUS_TITLES[focus].toLowerCase()}.`)
  }
  const pauseMotion = (paused: boolean): void => {
    updateLayout((l) => setMotionPaused(l, paused))
    say(paused ? 'Motion paused.' : 'Motion resumed.')
  }
  // The button gets focus back a frame later, unless the person has already moved on (a busy window runs the frame late).
  const focusCustomise = (): void => {
    const from = document.activeElement
    requestAnimationFrame(() => {
      if (mayRestoreFocus(from, document.activeElement, document.body)) customiseRef.current?.focus({ preventScroll: true })
    })
  }
  const leaveCustomise = (): void => {
    setCustomising(false)
    focusCustomise()
  }
  const openCustomise = (): void => {
    setCustomising(true)
    focusCustomise()
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (!customising || e.key !== 'Escape' || e.defaultPrevented) return
    const t = e.target as HTMLElement
    // A popover, menu or dialog takes its own Escape first.
    if (t.closest('dialog, [role=dialog], [role=alertdialog], [role=menu], [role=listbox], [popover], .popover-panel')) return
    e.preventDefault()
    leaveCustomise()
  }

  const ctx = useMemo<DashboardCtx>(
    () => ({
      layout,
      customising,
      caps,
      announce: say,
      togglePin,
      move,
      setSectionHidden,
      reportEmpty,
      spanOf: (id) => spans[id] ?? 12,
      arriving,
      still
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layout, customising, caps, say, togglePin, move, setSectionHidden, reportEmpty, spanKey, arriving, still]
  )

  const sections: Record<DashSectionId, ReactElement> = {
    week: <WeekSection key="week" />,
    commits: <CommitsSection key="commits" />,
    pickup: <PickUpSection key="pickup" lastSeen={lastSeen} />,
    todos: <TodosSection key="todos" />,
    upnext: <UpNextSection key="upnext" />,
    projects: <ProjectsGrid key="projects" onAnnounce={say} onNewProject={() => setFormOpen(true)} />
  }

  const actions = empty ? undefined : (
    <>
      <Button variant="secondary" icon={MessageSquare} onClick={() => void openNewChat()} testId="projects-new-chat">
        New chat
      </Button>
      <Button variant="secondary" icon={Plus} onClick={() => setFormOpen(true)} testId="new-project">
        New project
      </Button>
      <button
        ref={customiseRef}
        type="button"
        className={buttonClass('ghost')}
        data-testid="dash-customise"
        aria-expanded={customising}
        aria-controls={customising ? 'dash-customise-bar' : undefined}
        onClick={() => (customising ? leaveCustomise() : setCustomising(true))}
      >
        {customising ? 'Done' : 'Customise'}
      </button>
    </>
  )

  return (
    <>
      <TopBar title="Home" back={nav.back} forward={nav.forward} testId="home-topbar" />
      <AppNavigateBanner />
      <div data-view-motion={viewMotion} className="dashboard hp-scroll" data-testid="dashboard" data-customising={customising ? '' : undefined} onKeyDown={onKeyDown}>
        <DashboardContext.Provider value={ctx}>
          <div className="ui-page hp-page" data-motion-paused={still ? '' : undefined} data-arriving={arriving ? '' : undefined}>
            <SecretNotices />
            {forgetNotice && (
              <Banner tone="success" testId="forget-notice" onDismiss={() => setForgetNotice(null)}>
                {forgetNoticeText(forgetNotice.name, forgetNotice.result)}
              </Banner>
            )}
            <HomeContext firstLaunch={empty} onAnnounce={say} actions={actions} lastSeen={lastSeen} firstVisit={firstVisit} />
            <DashboardLive announce={announce} />
            {!empty && customising && <CustomiseBar focus={layout.focus} onFocus={chooseFocus} onReset={reset} motionPaused={layout.motionPaused} onMotionPaused={pauseMotion} />}
            {empty ? (
              <FirstLaunch mockAvailable={mockAvailable} onAnnounce={say} />
            ) : (
              <Grid testId="dash-work">
                <HomeHero />
                {/* The two fixed regions, in reading order (board: Needs you left, Working now right): never hidden,
                    reordered or listed in Customise. Needs you is drawn only while a decision is open. */}
                <NeedsYouCard
                  cap={caps.needs}
                  onAnnounce={say}
                  span={6}
                  arrive={arriving ? 0 : undefined}
                  fallbackFocus={() => document.getElementById(sectionHeadingId('now')) ?? document.querySelector<HTMLElement>('[data-testid="dash-greeting-brief"]')}
                />
                <RightNowBand caps={caps} span={needsShown ? 6 : 12} arrive={arriving ? 1 : undefined} />
                {layout.order.map((id) => sections[id])}
                {!customising && layout.order.every((id) => layout.hidden.includes(id)) && (
                  <p className="ui-empty hp-all-hidden" data-testid="dash-all-hidden">
                    All sections are hidden.
                    <Button variant="ghost" size="sm" testId="dash-all-hidden-show" onClick={openCustomise}>
                      Show sections
                    </Button>
                  </p>
                )}
              </Grid>
            )}
          </div>
        </DashboardContext.Provider>
      </div>
      {!empty && <NewProjectDialog open={formOpen} onClose={() => setFormOpen(false)} mockAvailable={mockAvailable} />}
    </>
  )
}
