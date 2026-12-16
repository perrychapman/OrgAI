import { useViewMotion } from '../lib/useViewMotion'
import type { KeyboardEvent, ReactElement } from 'react'
import { useEffect, useRef, useState } from 'react'
import { Copy, Eye, MoreHorizontal, MoveRight, Trash2, Undo2, X } from 'lucide-react'
import type { ConnectionId, Project, Role, RunProviderModel } from '@shared/types'
import { runProviderModelId } from '@shared/projectRunProvider'
import RoleModelPicker, { RoleTierChoice } from './RoleModelPicker'
import RoleCapabilities from './team/RoleCapabilities'
import RoleStaffingControls, { RoleConcurrency } from './team/RoleStaffingControls'
import RoleDelegation from './team/RoleDelegation'
import RoleModelSentence from './team/RoleModelSentence'
import type { CapabilityKind } from './team/CapabilityBlock'
import { ROLE_COLORS, projectKindOf, slugify } from '@shared/defaults'
import { useAppStore } from '../store/useAppStore'
import { Avatar } from './ui/Avatar'
import { Button, buttonClass } from './ui/Button'
import { ChoiceCards } from './ui/ChoiceCards'
import { Icon } from './ui/Icon'
import { Input } from './ui/Input'
import { Popover } from './ui/Popover'
import { Switch } from './ui/Switch'
import { NoRepeat } from './team/NoRepeat'
import { TabPanel, Tabs } from './ui/Tabs'
import { Textarea } from './ui/Textarea'
import { initials } from '../lib/layout'
import { parentOptions, renamePatch, setReportsTo, settleRename, renameSnapshot, slugFieldEdit, withRequiredReport, type RenameStart } from '../lib/roleOps'
import { roleSubline, roleWorkPlaces } from '../lib/roleCapabilities'
import { ROLE_CONCURRENCY_SUPPORTED, ROLE_KNOWLEDGE_WRITE_SUPPORTED, canRequireReview, isRequiredByManager, roleKnowledgeWrite, withKnowledgeWrite } from '../lib/roleStaffing'
import { addResponsibility, ROLE_TABS, saveStatusText, type RoleTab } from './team/rolePanel'

/** The description a new role is seeded with (TeamView, the CLI). The editor shows it as a placeholder and treats it as empty. */
const SEEDED_DESCRIPTION = 'Describe when a manager should delegate to this role.'

interface Props {
  project: Project
  role: Role
  /** The model and connection for a new run through the app's selected provider. */
  runModel?: { project: Project; role: Role; provider: ConnectionId }
  /**
   * Reports to changed in this panel. `before` is the team just before the change; the view shows "{Role} now reports to
   * {Manager}." with Undo in the notice row.
   */
  onReportsToChanged?: (roleId: string, before: Role[]) => void
  /** A rename cleanup that failed (whether or not this panel still shows that role): the view's notice row shows it. */
  onSettleError?: (text: string) => void
  /** The ⋯ menu: the same Duplicate, Move and Remove as the node toolbar (Remove confirms when the role has reports). */
  onDuplicate: () => void
  onMove: () => void
  onRemove: () => void
  /** Escape inside the panel hands focus back to the node. */
  onEscape?: () => void
  /** Opens the Suggestions pop-up (the Team assistant). */
  onAskAssistant?: (scope: CapabilityKind) => void
  /** Opens the Add role popover with this role as the parent (the Teamwork tab's empty state). */
  onAddReport?: () => void
  /** The footer's Undo: the latest structural change's own Undo (the notice row's), null when nothing can be undone. */
  undo: { label: string; busy?: boolean; onUndo: () => void } | null
}

const sameIds = (a: readonly string[] | undefined, b: readonly string[] | undefined): boolean => {
  const x = a ?? []
  const y = b ?? []
  return x.length === y.length && x.every((v, i) => v === y[i])
}

/** One row of a pane (`.og-trow`): the label and its hint on the left, the control on the right. */
function Trow({ label, hint, htmlFor, labelId, control, testId }: { label: string; hint?: string; htmlFor?: string; labelId?: string; control: ReactElement; testId?: string }): ReactElement {
  return (
    <div className="role-trow" data-testid={testId}>
      <span className="role-trow-text">
        {htmlFor ? (
          <label className="role-trow-label" htmlFor={htmlFor} id={labelId}>
            {label}
          </label>
        ) : (
          <span className="role-trow-label" id={labelId}>
            {label}
          </span>
        )}
        {hint && <span className="ui-hint">{hint}</span>}
      </span>
      {control}
    </div>
  )
}

/**
 * The role panel (TeamRole.md): a header (colour mark, Name, Reports to, a ⋯ menu with Duplicate / Move / Remove), four
 * tabs (About, Model, Access, Teamwork), one scrolling pane, and a footer with the save status and the latest change's
 * Undo. Every write goes through `updateRoles` and the debounced project save as before; connection grants go through the
 * mcp:* calls. Nothing here starts a run; a tier, effort or staffing change only changes later spend, and only by the
 * user's own choice.
 */
export default function RoleInspector({ project, role, runModel, onReportsToChanged, onSettleError, onDuplicate, onMove, onRemove, onEscape, onAskAssistant, onAddReport, undo }: Props): ReactElement {
  const updateRoles = useAppStore((s) => s.updateRoles)
  const replaceProject = useAppStore((s) => s.replaceProject)
  const saveStatus = useAppStore((s) => s.saveStatus)
  const isRoot = role.reportsTo === null
  const engagement = projectKindOf(project) === 'engagement'
  const id = (name: string): string => `role-${name}`
  // The instructions field shows a few lines; "Open full editor" grows it. It is the same textarea either way.
  const [fullPrompt, setFullPrompt] = useState(false)
  // The tab is remembered while the same role stays selected; a newly selected role opens on About.
  const [tab, setTab] = useState<RoleTab>('about')
  useEffect(() => setTab('about'), [role.id])
  const viewMotion = useViewMotion(role.id)
  const [newResp, setNewResp] = useState('')

  const patch = (p: Partial<Role>): void => updateRoles(project.id, (roles) => roles.map((r) => (r.id === role.id ? { ...r, ...p } : r)))

  const changeParent = (value: string): void => {
    const reportsTo = value || null
    const before = useAppStore.getState().projects.find((p) => p.id === project.id)?.roles ?? project.roles
    if (before.find((r) => r.id === role.id)?.reportsTo === reportsTo) return
    updateRoles(project.id, (roles) => setReportsTo(roles, role.id, reportsTo))
    onReportsToChanged?.(role.id, before)
  }

  // Review H1 / M3: a Name or Slug edit is computed against the role as it was when the edit began, and settled once
  // when it ends (blur, switching role or project, closing the panel). See renamePatch and settleRename in lib/roleOps.
  // `wrote` is the Role.mcpServers this edit last put in the store; anything else there means a change from outside.
  const renameStart = useRef<(RenameStart & { projectId: string; wrote: string[] | undefined }) | null>(null)
  // `project/role` the panel shows now; null once it closed.
  const shownKey = useRef<string | null>(`${project.id}/${role.id}`)
  const settleErrorRef = useRef(onSettleError)
  useEffect(() => {
    shownKey.current = `${project.id}/${role.id}`
    settleErrorRef.current = onSettleError
  })
  /**
   * Takes the start snapshot on focus, or on the first keystroke when no focus event came (autofocus, scripted input).
   * An open edit of another role or project, or one whose grants changed from outside (review L), is settled first and
   * a fresh snapshot taken, so a grant revoked elsewhere does not come back with the next keystroke.
   */
  const beginRename = (): RenameStart => {
    const open = renameStart.current
    // Security recheck (Medium): a re-snapshot of the same role and project keeps the slug the edit started from, so an
    // in-between slug never becomes the "own" slug that reservedSlugs exempts.
    if (open && (open.id !== role.id || open.projectId !== project.id || !sameIds(open.wrote, role.mcpServers))) endRename.current()
    if (!renameStart.current) {
      const start = renameSnapshot(open ? { ...open } : null, role, project.id)
      renameStart.current = { ...start, wrote: start.mcpServers }
    }
    return renameStart.current
  }
  /** Applies a rename patch and remembers the grants it wrote. */
  const renameApply = (start: RenameStart, p: Partial<Role>): void => {
    if (renameStart.current === start && 'mcpServers' in p) renameStart.current.wrote = p.mcpServers
    patch(p)
  }
  // A Slug value another role holds: shown with a field error, never applied (recheck M).
  const [slugDraft, setSlugDraft] = useState<{ roleId: string; text: string; error: string } | null>(null)
  const slugError = slugDraft && slugDraft.roleId === role.id ? slugDraft : null
  const endRename = useRef<() => void>(() => undefined)
  endRename.current = (): void => {
    const s = renameStart.current
    renameStart.current = null
    if (!s) return
    const projectOf = (): Project | undefined => useAppStore.getState().projects.find((p) => p.id === s.projectId)
    void settleRename(s.id, s.slug, {
      current: projectOf,
      // Awaited before any upsert: the save carries the id grants that keep the renamed role's access. Its result is not
      // put back in the store, so an edit typed meanwhile is not overwritten (the debounced save writes that edit).
      save: (p) => useAppStore.getState().trackSave(() => window.orgai.projects.save(p)),
      // Re-read after the save: main may already have dropped the old slug itself, and the spec sent must be current.
      servers: async () => (await window.orgai.mcp.list(s.projectId)).map((i) => i.spec),
      upsert: (spec) => window.orgai.mcp.upsert({ projectId: s.projectId, spec }),
      // Only the server list comes from main's answer; the roles stay the store's, which may be newer than main's copy.
      applied: (r) => {
        const cur = projectOf()
        if (cur) replaceProject({ ...cur, mcpServers: r.project.mcpServers })
      }
    }).then((res) => {
      if (!res.error) return
      const shown = shownKey.current === `${s.projectId}/${s.id}`
      // Named when the user has moved on, since the text then shows in the Team view rather than in this role's panel.
      const who = shown ? 'This role' : (projectOf()?.roles.find((r) => r.id === s.id)?.name ?? 'The renamed role')
      const text =
        res.error === 'save'
          ? `The project could not be saved, so connections still name the old slug "${s.slug}". ${who} keeps its connections.`
          : `${res.left === 1 ? '1 connection still names' : `${res.left} connections still name`} the old slug "${s.slug}". Remove and grant ${res.left === 1 ? 'it' : 'them'} again on ${shown ? 'this role' : who} to fix this.`
      // One place for the failure, whether or not the user switched role (or project): the view's notice row (review L).
      settleErrorRef.current?.(text)
    })
  }
  // Switching role or project, or closing the panel, ends an edit that had no blur.
  // The render after a switch sets shownKey again; after a close nothing does, so a late failure goes to the Team view.
  useEffect(
    () => () => {
      shownKey.current = null
      endRename.current()
    },
    [role.id, project.id]
  )

  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    // An Escape that closes a dialog or popover opened from the panel (the capability chooser, the ⋯ menu) belongs to it:
    // its own focus return wins.
    const inLayer = (e.target as HTMLElement | null)?.closest?.('dialog, [popover]')
    if (e.key === 'Escape' && !e.defaultPrevented && !inLayer && onEscape) {
      e.stopPropagation()
      onEscape()
    }
  }

  // The seeded sentence is a hint, not a description: shown as the placeholder and counted as empty.
  const seeded = role.description === SEEDED_DESCRIPTION
  const parents = isRoot ? [] : parentOptions(project.roles, role.id)
  const manager = isRoot ? undefined : project.roles.find((r) => r.id === role.reportsTo)
  const places = engagement ? roleWorkPlaces(project, role.tools) : []
  // "Every change must pass this role": the same fact as the manager's "Always" for this role, kept in the manager's requiredReports.
  const mustPass = canRequireReview(project.roles, role)
  const setMustPass = (on: boolean): void => {
    if (!manager) return
    updateRoles(project.id, (roles) => roles.map((r) => (r.id === manager.id ? { ...r, ...withRequiredReport(r, role.id, on) } : r)))
  }
  const subline = roleSubline(project.roles, role)
  const addResp = (): void => {
    const next = addResponsibility(role.responsibilities, newResp)
    if (next === role.responsibilities) return
    patch({ responsibilities: next })
    setNewResp('')
  }
  const status = saveStatusText(saveStatus)

  return (
    <div data-view-motion={viewMotion} className="role-panel" data-kind={engagement ? 'engagement' : 'code'} onKeyDown={onKeyDown} data-testid="role-panel">
      <header className="role-head">
        <Avatar initials={initials(role.name || 'Role')} hue={role.color} size={36} />
        <div className="role-head-main">
          <label className="sr-only" htmlFor="role-name-input">
            Name
          </label>
          <Input
            id="role-name-input"
            variant="title"
            size="sm"
            value={role.name}
            title={role.name}
            onFocus={() => void beginRename()}
            onBlur={() => endRename.current()}
            onChange={(v) => {
              const start = beginRename()
              renameApply(start, renamePatch(project, start, v))
            }}
          />
          <div className="role-head-line" data-testid="role-subline" title={subline}>
            {isRoot ? (
              <span data-testid="role-reports-to-root">Top of the team.</span>
            ) : (
              <>
                <label htmlFor={id('reports-to')}>Reports to</label>
                <select id={id('reports-to')} className="select role-inl" data-testid="role-reports-to" value={role.reportsTo ?? ''} onChange={(e) => changeParent(e.target.value)}>
                  {parents.map((o) => (
                    <option key={o.id} value={o.id} disabled={o.disabled}>
                      {`${' '.repeat(o.depth * 2)}${o.name}`}
                    </option>
                  ))}
                </select>
              </>
            )}
            <span className="sr-only">{subline}</span>
          </div>
        </div>
        <Popover
          label={`More for ${role.name || 'this role'}`}
          role="menu"
          placement="bottom-end"
          className="team-menu"
          triggerClassName={buttonClass('ghost', 'sm', 'role-more')}
          triggerLabel="More: duplicate, move, remove"
          triggerTestId="role-more"
          testId="role-more-menu"
          trigger={<Icon icon={MoreHorizontal} size="sm" />}
        >
          {({ close }) => (
            <div className="team-menu-list" role="presentation" onKeyDown={onMenuKey}>
              <MenuItem icon={Copy} label="Duplicate" testId="role-more-duplicate" reason={isRoot ? 'The root role cannot be duplicated.' : undefined} onSelect={() => { close(); onDuplicate() }} />
              <MenuItem icon={MoveRight} label="Move" testId="role-more-move" reason={isRoot ? 'The root role reports to no one.' : undefined} onSelect={() => { close(); onMove() }} />
              <div className="ctx-menu-sep" role="separator" />
              <MenuItem icon={Trash2} label="Remove" danger testId="role-more-remove" reason={isRoot ? 'The root role cannot be removed.' : undefined} onSelect={() => { close(); onRemove() }} />
            </div>
          )}
        </Popover>
      </header>
      <Tabs tabs={ROLE_TABS.map((t) => ({ id: t.id, label: t.label, testId: `role-tab-${t.id}` }))} value={tab} onChange={(t) => setTab(t as RoleTab)} label="Role settings" idPrefix="role-tabs" variant="fill" className="role-tabs" />
      <div className="role-scroll">
        <TabPanel idPrefix="role-tabs" id="about" value={tab} className="role-pane">
          <section className="role-group" aria-labelledby={id('description-title')} data-testid="role-section-job">
            <h3 className="ui-sect-h" id={id('description-title')}>
              What it does
            </h3>
            <label className="sr-only" htmlFor={id('description')}>
              What this role does
            </label>
            <Textarea id={id('description')} rows={2} value={seeded ? '' : role.description} placeholder={SEEDED_DESCRIPTION} aria-describedby={id('description-hint')} onChange={(v) => patch({ description: v })} />
            <span className="ui-hint" id={id('description-hint')}>
              Managers read this to decide when to hand it work.
            </span>
          </section>
          <section className="role-group" aria-labelledby={id('does-title')} data-testid="role-section-does">
            <div className="role-group-h">
              <h3 className="ui-sect-h" id={id('does-title')}>
                Instructions
              </h3>
              <button
                type="button"
                className={buttonClass('link', 'sm')}
                data-testid="role-prompt-expand"
                aria-expanded={fullPrompt}
                aria-controls={id('prompt')}
                onClick={() => {
                  setFullPrompt((v) => !v)
                  if (!fullPrompt) window.requestAnimationFrame(() => document.getElementById(id('prompt'))?.focus({ preventScroll: true }))
                }}
              >
                {fullPrompt ? 'Close full editor' : 'Open full editor'}
              </button>
            </div>
            <Textarea id={id('prompt')} mono rows={fullPrompt ? 14 : 5} value={role.prompt} aria-labelledby={id('does-title')} data-size={fullPrompt ? 'full' : 'preview'} onChange={(v) => patch({ prompt: v })} />
          </section>
          <section className="role-group" aria-labelledby={id('resp-title')} data-testid="role-responsibilities">
            <h3 className="ui-sect-h" id={id('resp-title')}>
              Responsibilities
            </h3>
            <ul className="role-list" aria-labelledby={id('resp-title')}>
              {role.responsibilities.map((r, i) => (
                // Keyed by place, so editing a line in place keeps its field (and focus).
                <li key={i} className="role-list-row" data-testid="role-responsibility">
                  <Input
                    value={r}
                    aria-label={`Responsibility ${i + 1}`}
                    data-testid="role-responsibility-text"
                    onChange={(v) => patch({ responsibilities: role.responsibilities.map((x, j) => (j === i ? v : x)) })}
                    onBlur={() => {
                      // A line emptied in place goes, as a blank line did in the old one-per-line field.
                      if (!role.responsibilities[i]?.trim()) patch({ responsibilities: role.responsibilities.filter((_, j) => j !== i) })
                    }}
                  />
                  <button
                    type="button"
                    className={buttonClass('ghost', 'sm', 'role-x')}
                    aria-label={`Remove responsibility: ${r}`}
                    data-testid="role-responsibility-remove"
                    onClick={() => patch({ responsibilities: role.responsibilities.filter((_, j) => j !== i) })}
                  >
                    <Icon icon={X} size="sm" />
                  </button>
                </li>
              ))}
              <li className="role-list-row is-add">
                <label className="sr-only" htmlFor={id('resp-new')}>
                  Add a responsibility
                </label>
                <Input
                  id={id('resp-new')}
                  value={newResp}
                  placeholder="Add a responsibility"
                  data-testid="role-responsibility-input"
                  onChange={setNewResp}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && !e.repeat) {
                      e.preventDefault()
                      addResp()
                    }
                  }}
                />
                <Button size="sm" disabled={!newResp.trim()} onClick={addResp} testId="role-responsibility-add">
                  Add
                </Button>
              </li>
            </ul>
          </section>
          <section className="role-group" aria-labelledby={id('color-title')} data-testid="role-section-color">
            <h3 className="ui-sect-h" id={id('color-title')}>
              Color
            </h3>
            <ChoiceCards variant="swatch" label="Role color" value={role.color} options={ROLE_COLORS.map((c) => ({ value: c, label: `Color ${c}`, color: c }))} onChange={(c) => patch({ color: c })} />
          </section>
          <details className="ui-det role-det" data-testid="role-details-fold">
            <summary>Advanced</summary>
            <div className="role-det-body">
              <label className="ui-label" htmlFor={id('slug')}>
                ID used in team files
              </label>
              <Input
                id={id('slug')}
                value={slugError ? slugError.text : role.slug}
                mono
                invalid={!!slugError}
                aria-describedby={slugError ? `${id('slug-help')} ${id('slug-error')}` : id('slug-help')}
                onFocus={() => void beginRename()}
                onBlur={() => {
                  setSlugDraft(null)
                  endRename.current()
                }}
                onChange={(v) => {
                  const start = beginRename()
                  const edit = slugFieldEdit(project, start, v)
                  if ('error' in edit) {
                    setSlugDraft({ roleId: role.id, text: slugify(v), error: edit.error })
                    return
                  }
                  setSlugDraft(null)
                  renameApply(start, edit.patch)
                }}
              />
              <span className="ui-hint" id={id('slug-help')}>
                Follows the name unless you edit it.
              </span>
              {slugError && (
                <span className="field-error" id={id('slug-error')} role="alert" data-testid="role-slug-error">
                  {slugError.error}
                </span>
              )}
              {/* Placeholder until main can hand the assembled prompt over. Stays focusable so its reason is read. */}
              <div className="ui-line">
                <Button size="sm" icon={Eye} inert ariaDescribedBy={id('preview-note')} testId="role-preview-prompt">
                  Preview final prompt
                </Button>
                <span className="ui-hint" id={id('preview-note')}>
                  Not available yet.
                </span>
              </div>
            </div>
          </details>
        </TabPanel>

        <TabPanel idPrefix="role-tabs" id="model" value={tab} className="role-pane">
          <ModelSection key={role.id} project={project} role={role} runModel={runModel} headingId={id('model-title')} onChange={patch} />
        </TabPanel>

        <TabPanel idPrefix="role-tabs" id="access" value={tab} className="role-pane">
          <RoleCapabilities project={project} role={role} onChange={patch} onAskAssistant={onAskAssistant} />
          {engagement && (
            <section className="role-group" aria-labelledby={id('where-title')} data-testid="role-section-where">
              <h3 className="ui-sect-h" id={id('where-title')}>
                Folders
              </h3>
              <ul className="role-list" aria-labelledby={id('where-title')}>
                {places.map((p, i) => (
                  <li key={`${i}:${p.name}`} className="role-list-row" data-testid="role-place" data-mode={p.mode === 'Can write' ? 'write' : 'read'}>
                    <span className="role-list-text mono" title={p.name}>
                      {p.name}
                    </span>
                    {/* A fact, not a control (NEW-FUNCTIONALITY B15): no field backs a choice here. */}
                    <span className="role-mode-tag">{p.mode}</span>
                  </li>
                ))}
              </ul>
              <span className="ui-hint">Reference folders are read only.</span>
            </section>
          )}
        </TabPanel>

        <TabPanel idPrefix="role-tabs" id="team" value={tab} className="role-pane">
          <RoleDelegation roles={project.roles} role={role} onChange={patch} onAddReport={onAddReport} headingId={id('delegate-title')} />
          {(mustPass || (engagement && ROLE_KNOWLEDGE_WRITE_SUPPORTED)) && (
            <section className="role-group" aria-labelledby={id('rules-title')} data-testid="role-section-rules">
              <h3 className="ui-sect-h" id={id('rules-title')}>
                Team rules
              </h3>
              <div className="role-rows">
                {mustPass && (
                  <Trow
                    label={manager ? `${manager.name} must always involve this role before finishing` : 'Its manager must always involve this role before finishing'}
                    hint={manager ? `Saved on ${manager.name}.` : undefined}
                    control={<NoRepeat><Switch checked={isRequiredByManager(project.roles, role)} onChange={setMustPass} testId="role-must-pass" label={manager ? `${manager.name} must always involve this role before finishing` : 'Its manager must always involve this role before finishing'} /></NoRepeat>}
                  />
                )}
                {engagement && ROLE_KNOWLEDGE_WRITE_SUPPORTED && (
                  <Trow label="Records what it learns in Knowledge" control={<NoRepeat><Switch checked={roleKnowledgeWrite(role)} onChange={(v) => patch(withKnowledgeWrite(v))} testId="role-knowledge-write" label="Records what it learns in Knowledge" /></NoRepeat>} />
                )}
              </div>
            </section>
          )}
        </TabPanel>
      </div>
      <footer className="role-foot">
        {/* The top bar's save indicator is the page's one live status; this mirrors it in words where the edits are. */}
        <span className={`role-foot-status is-${saveStatus.state}`} data-testid="role-save-status">
          {status}
        </span>
        <span className="role-foot-hint">Changes save as you edit</span>
        <Button variant="ghost" size="sm" icon={Undo2} disabled={!undo || undo.busy} title={undo?.label} ariaLabel={undo ? `Undo: ${undo.label}` : 'Undo: nothing to undo'} onClick={() => undo?.onUndo()} testId="role-undo">
          Undo
        </Button>
      </footer>
    </div>
  )
}

/** Arrow keys, Home and End move between a menu's items (a disabled item stays reachable to read its reason). */
function onMenuKey(e: KeyboardEvent<HTMLDivElement>): void {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role=menuitem]'))
  if (items.length === 0) return
  e.preventDefault()
  const at = items.indexOf(document.activeElement as HTMLButtonElement)
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : e.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length
  items[next]?.focus()
}

function MenuItem({ icon, label, danger, reason, testId, onSelect }: { icon: typeof Copy; label: string; danger?: boolean; reason?: string; testId: string; onSelect: () => void }): ReactElement {
  return (
    <button
      type="button"
      role="menuitem"
      className={danger ? 'ctx-menu-item is-danger' : 'ctx-menu-item'}
      aria-disabled={reason ? 'true' : undefined}
      title={reason}
      data-testid={testId}
      onClick={() => {
        if (!reason) onSelect()
      }}
    >
      <Icon icon={icon} size="sm" />
      <span>{label}</span>
      {reason && <span className="sr-only">: {reason}</span>}
    </button>
  )
}

/**
 * The Model tab: the tier cards, the sentence naming the resolved model and connection, then the rows (Model with
 * Inherit, Exact model, Runs on, Effort), How many at once and the Staffing details disclosure.
 */
function ModelSection({ project, role, runModel, headingId, onChange }: { project: Project; role: Role; runModel?: Props['runModel']; headingId: string; onChange: (p: Partial<Role>) => void }): ReactElement {
  const modelProject = runModel?.project ?? project
  const modelRole = runModel?.role ?? role
  const provider = runModel?.provider
  const updateRunModel = (patch: RunProviderModel): void => {
    if (!provider) return
    const store = useAppStore.getState()
    const current = store.projects.find((p) => p.id === project.id)
    if (!current?.roles.some((r) => r.id === role.id)) return
    const id = runProviderModelId(role.id, provider)
    const models = current.runProviderModels ?? []
    const previous = models.find((entry) => entry.id === id)
    const next = { id, roleId: role.id, connection: provider, ...previous, ...patch }
    store.updateProject({ ...current, runProviderModels: previous ? models.map((entry) => entry.id === id ? next : entry) : [...models, next] })
  }
  const setModel = (choice: Pick<Role, 'model' | 'tier'>): void => {
    if (provider) updateRunModel(choice)
    else onChange(choice)
  }
  return (
    <>
      <section className="role-group" aria-labelledby={headingId} data-testid="role-section-model">
        <h3 className="ui-sect-h" id={headingId}>
          How strong a model
        </h3>
        <RoleTierChoice project={modelProject} role={modelRole} onModelChange={setModel} />
        <RoleModelSentence project={modelProject} role={modelRole} />
      </section>
      <section className="role-group" aria-label="Model details">
        <div className="role-rows">
          <RoleModelPicker
            project={modelProject}
            role={modelRole}
            appProvider={!!provider}
            onModelChange={setModel}
            onEffortChange={(effort) => provider ? updateRunModel({ effort: effort ?? null }) : onChange({ effort })}
          />
          {ROLE_CONCURRENCY_SUPPORTED && (
            <div data-testid="role-section-count">
              <RoleConcurrency role={role} onChange={onChange} />
            </div>
          )}
        </div>
        <details className="ui-det role-det" data-testid="role-staffing-fold">
          <summary>Staffing details</summary>
          <div className="role-det-body">
            <RoleStaffingControls project={modelProject} role={modelRole} savedRole={role} onMaxEffortChange={provider ? (effort) => updateRunModel({ maxEffort: effort || null }) : undefined} />
          </div>
        </details>
      </section>
    </>
  )
}
