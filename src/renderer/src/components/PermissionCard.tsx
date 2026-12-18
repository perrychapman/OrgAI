import type { ReactElement } from 'react'
import { useId, useMemo, useState } from 'react'
import { FolderOpen, Lock, TriangleAlert } from 'lucide-react'
import type { PermissionRequest } from '@shared/types'
import { isVirtualProjectId, RUN_HARNESS_TOOLS } from '@shared/types'
import { Checkbox } from './ui/Checkbox'
import DecisionCard, { useDecisionAnswer } from './DecisionCard'
import { Button, buttonClass } from './ui/Button'
import { Badge } from './ui/Badge'
import { Icon } from './ui/Icon'
import { isHiddenCommand, permissionTitle, shellSegments } from '../lib/decisionTitle'
import { AUTO_DENIED_LABEL, AUTO_DENIED_ONCE, folderOfferCopy, folderOfferOf, noRuleLine, permissionLocation, permissionOffer, referenceEffect, referenceLocation, ruleChip, scopeCopy } from '../lib/permissionCopy'
import { projectKindOf } from '@shared/defaults'
import { useAnnounceOnce } from './layout/frameAnnounce'
import { chatLocationLine, chatPlace, quickReadOnlyLine, scopeLimit, sessionScopeCopy } from '../lib/chatPermissions'
import { PROJECT_SETTINGS_SECTIONS } from '../lib/settingsTarget'
import { openProjectSettings } from '../lib/openProjectSettings'
import { useAppStore } from '../store/useAppStore'
import { addedRules, folderOutcomeOf, priorAllowsLine, setAlwaysAllowReceipt } from '../lib/decisionCard'
import { FolderTrustCardLine } from './FolderTrustNotice'

/** The saved rules, or null when they cannot be read (then no receipt is offered). Never throws. */
async function listRulesQuietly(projectId: string): Promise<string[] | null> {
  try {
    const list = await window.orgai.permissions.list(projectId)
    return Array.isArray(list) ? list : null
  } catch {
    return null
  }
}

export type PermissionChoice = { behavior: 'allow'; scope: 'once' | 'session' | 'project' } | { behavior: 'deny'; message: string }

interface Props {
  runId: string
  request: PermissionRequest
  /** Display name of the asking agent. */
  who: string
  onDecide: (decision: PermissionChoice) => void | Promise<void>
}

/** Bidi, zero-width and control characters (other than tab and newline) that can disguise a command. */
const HIDDEN_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u034f\u115f\u1160\u180e\u200b-\u200f\u061c\u2060-\u2064\u3164\ufe00-\ufe0f\uffa0\ufeff\u202a-\u202e\u2066-\u2069]|[\u{e0000}-\u{e007f}]/u
const HIDDEN_ALL = new RegExp(HIDDEN_CHARS.source, 'gu')

/** Replaces hidden characters with visible \\uXXXX (or \\u{XXXXX}) escapes. */
function showHidden(s: string): string {
  return s.replace(HIDDEN_ALL, (c) => {
    const cp = c.codePointAt(0) ?? 0
    return cp > 0xffff ? `\\u{${cp.toString(16)}}` : `\\u${cp.toString(16).padStart(4, '0')}`
  })
}

/**
 * One scope sentence ("Allow for session: auto-accepts file edits until you end this session."). The words before the colon
 * name the button the sentence belongs to, so they are drawn as that button's name; the text reads the same as before.
 * Anything without such a lead passes through as plain text.
 */
function ScopeText({ text }: { text: string }): ReactElement {
  const m = /^((?:Allow|Always allow)[^:]{0,60}:)(\s+[\s\S]*)$/.exec(text)
  if (!m) return <>{text}</>
  return (
    <>
      <span className="perm-scope-name">{m[1]}</span>
      {m[2]}
    </>
  )
}

/**
 * A worktree is "its own copy of the project" for a first-time reader; the exact name stays as secondary text.
 * Anything else passes through unchanged.
 */
export function plainLocation(label: string): { label: string; exact?: string } {
  const m = /^(Starts in|In) worktree (.+?) \(inside the project\)$/.exec(label)
  return m ? { label: `${m[1]} its own copy of the project`, exact: `worktree ${m[2]}` } : { label }
}

/** The glance sentence for Always allow, worded for the button that sits under it ("Always allow in this project"). */
export function projectEffectText(text: string): string {
  return text.replace(/^Always allow for project:/, 'Always allow in this project:').replace(/ in this project\.$/, '.')
}

const MAX_LINES = 8
const MAX_LINE_CHARS = 200

interface PreviewLine {
  text: string
  kind?: 'add' | 'del' | 'more'
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined
}

function clip(s: string): string {
  return s.length > MAX_LINE_CHARS ? `${s.slice(0, MAX_LINE_CHARS)}…` : s
}

function linesOf(text: string, prefix: string, kind?: 'add' | 'del', clipLines = true): PreviewLine[] {
  return text.split(/\r?\n/).map((l) => ({ text: clipLines ? clip(prefix + l) : prefix + l, kind }))
}

/** The shell command exactly as sent, or undefined for any other tool. Never clipped: it is what the user approves. */
function bashCommand(toolName: string, input: unknown): string | undefined {
  if ((toolName !== 'Bash' && toolName !== 'PowerShell') || !input || typeof input !== 'object') return undefined
  return str((input as Record<string, unknown>).command)
}

function cap(lines: PreviewLine[]): PreviewLine[] {
  if (lines.length <= MAX_LINES) return lines
  return [...lines.slice(0, MAX_LINES), { text: `… ${lines.length - MAX_LINES} more lines`, kind: 'more' }]
}

/** A readable rendering of a tool input: capped for JSON and file content, never for a Bash command. Never throws. */
export function previewLines(toolName: string, input: unknown): PreviewLine[] {
  try {
    const o = input && typeof input === 'object' ? (input as Record<string, unknown>) : undefined
    if (o) {
      const edits = Array.isArray(o.edits) ? o.edits : [o]
      const hasEdit = edits.some((e) => e && typeof e === 'object' && (e as Record<string, unknown>).old_string !== undefined)
      if (hasEdit && (toolName === 'Edit' || toolName === 'MultiEdit')) {
        const out: PreviewLine[] = []
        const file = str(o.file_path)
        if (file) out.push({ text: clip(file) })
        for (const e of edits) {
          const r = (e ?? {}) as Record<string, unknown>
          out.push(...linesOf(str(r.old_string) ?? '', '- ', 'del'), ...linesOf(str(r.new_string) ?? '', '+ ', 'add'))
        }
        return cap(out)
      }
      if ((toolName === 'Bash' || toolName === 'PowerShell') && str(o.command) !== undefined) return linesOf(str(o.command) as string, '', undefined, false)
      if (toolName === 'Write' && str(o.file_path)) {
        return cap([{ text: clip(str(o.file_path) as string) }, ...linesOf(str(o.content) ?? '', '')])
      }
    }
    const json = JSON.stringify(input, null, 2)
    return cap(linesOf(json ?? String(input), ''))
  } catch {
    return [{ text: 'The input cannot be shown.', kind: 'more' }]
  }
}

/** Files whose preview opens by default, like a shell command (ux-review-permissions L2). */
const OPEN_PREVIEW = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])

/** The header badge for a shell command: steps, lines, a clipped line, or just "Command". */
function commandBadge(command: string, hidden: boolean): string {
  const lines = command.split(/\r?\n/).filter((l) => l.trim())
  if (lines.length > 1) return `${lines.length} lines`
  const steps = shellSegments(lines[0] ?? '').length
  if (steps > 1) return `${steps} steps`
  return hidden ? 'Long command' : 'Command'
}

/**
 * Open project Settings > Permissions with "Rules and folders you allowed" open and the rules heading focused: the user
 * came to cut prompts (ux-review-config-2 N11).
 */
function openPermissionSettings(projectId: string, folder = false): void {
  openProjectSettings(projectId, folder ? PROJECT_SETTINGS_SECTIONS.allowedFolders : PROJECT_SETTINGS_SECTIONS.rules)
}

/**
 * A tool call the policy did not pre-approve (docs/design/permissions.md). The glance block (where the agent works,
 * what Always allow stops asking for, the rules it saves) stays visible in compact mode; the command and the scope
 * list sit behind Details there. One click allows it once; scope buttons appear when rules can be saved.
 */
export default function PermissionCard({ runId, request, who, onDecide }: Props): ReactElement {
  const { busy, error, submit } = useDecisionAnswer()
  const projectId = useAppStore((st) => st.runs[runId]?.summary.projectId)
  // A folder offer only counts when no guard rules it out (reference folder, auto mode, a maxScope, no matching suggestion).
  const folderOffer = folderOfferOf(request)
  const send = (d: PermissionChoice): void => {
    if (busy) return
    const saves = d.behavior === 'allow' && d.scope === 'project' && !!projectId && !isVirtualProjectId(projectId)
    void submit(async () => {
      // Always allow saves rules: remember which ones this answer added, for the one real undo (the receipt line).
      const before = saves ? await listRulesQuietly(projectId as string) : null
      await onDecide(d)
      // The folder offer's receipt points to Settings > Allowed folders, where the folder can be removed.
      if (showFolderOffer && folderOffer && saves) setAlwaysAllowReceipt({ runId, projectId: projectId as string, rules: [], folder: folderOffer.folder, requestId: request.id, saved: folderOutcomeOf(request.id) })
      else if (before) {
        const after = await listRulesQuietly(projectId as string)
        const added = after ? addedRules(before, after) : []
        if (added.length > 0) setAlwaysAllowReceipt({ runId, projectId: projectId as string, rules: added, requestId: request.id })
      }
    })
  }
  const project = useAppStore((st) => (projectId && !isVirtualProjectId(projectId) ? st.projects.find((p) => p.id === projectId) : undefined))
  const agentCwd = useAppStore((st) => st.runs[runId]?.agents[request.agentId]?.worktree?.path)
  // A command that touches a reference folder offers Allow once and Deny only; main sends no suggestions, and any that
  // arrive anyway are ignored so the card never synthesizes an Always allow.
  const offer = permissionOffer(request)
  const { referenceFolder, autoDenied } = offer
  const autoId = useId()
  // Each scope sentence is the description of its own button (aria-describedby), so it is heard on that button, not only read above.
  const onceId = useId()
  const sessionId = useId()
  const projectScopeId = useId()
  const chipsId = useId()
  const limit = scopeLimit(request)
  const canScope = offer.canScope && limit !== 'once'
  const sessionOnly = canScope && limit === 'session'
  const showSettingsLink = offer.showSettingsLink && limit === 'project'
  const showFolderOffer = !!folderOffer && canScope && limit === 'project'
  const offerCopy = showFolderOffer && folderOffer ? folderOfferCopy(folderOffer, { engagement: projectKindOf(project) === 'engagement' }) : null
  // The card's one live region is the frame's announcer: the offer is said once per request, never again on a re-render.
  useAnnounceOnce(request.id, offerCopy && folderOffer ? `${offerCopy.headline} ${folderOffer.shortFolder}. ${offerCopy.effect}` : null)
  const [fullFolder, setFullFolder] = useState(false)
  const place = referenceFolder || autoDenied ? null : chatPlace(request)
  const quickLine = place ? quickReadOnlyLine(request) : null
  const lines = previewLines(request.toolName, request.input)
  const command = bashCommand(request.toolName, request.input)
  const hidden = isHiddenCommand(request.toolName, request.input)
  const commandLines = command ? command.split(/\r?\n/).filter((l) => l.trim()).length : 0
  const longCommand = !!command && (commandLines > 6 || command.length > 400)
  const isShell = request.toolName === 'Bash' || request.toolName === 'PowerShell'
  const hasHidden = command !== undefined && HIDDEN_CHARS.test(command)
  const [full, setFull] = useState(false)
  const location = useMemo(
    () =>
      referenceFolder
        ? referenceLocation(referenceFolder)
        : project
          ? permissionLocation(request.toolName, request.input, { projectPath: project.path, allowedDirectories: project.allowedDirectories, referenceDirectories: project.referenceDirectories, agentCwd })
          : null,
    [project, referenceFolder, request.toolName, request.input, agentCwd]
  )
  const copy = useMemo(() => {
    if (sessionOnly) return sessionScopeCopy(request.suggestions, !!place)
    // A real project that is not in the store: its mode is unknown, so a mode-only card keeps its project button.
    const modeUnknown = !project && !!projectId && !isVirtualProjectId(projectId)
    return scopeCopy(canScope ? request.suggestions : undefined, project?.permissionMode, modeUnknown)
  }, [canScope, sessionOnly, place, request.suggestions, project, projectId])
  const chips = canScope ? [...new Set(request.ruleLabels ?? [])].map(ruleChip).filter((c) => c.text) : []
  const projectText = (copy as { project?: string }).project
  // With no project button there is no project sentence, so the glance carries the session sentence (compact hides the helper).
  const sessionGlance = sessionOnly || !projectText
  const effectText = sessionGlance ? copy.session : projectEffectText(projectText as string)
  const place2 = location ? plainLocation(location.label) : null
  const showEffect = canScope && !!effectText
  // "Always allow in this project" only when it saves something (scopeCopy leaves `project` out otherwise).
  const showProjectButton = !!projectText
  // A call the provider's auto mode blocked was never allowed before: no count, whatever main put in the field.
  const prior = autoDenied ? null : priorAllowsLine(request.priorAllows)
  const noRule = referenceFolder || autoDenied ? null : noRuleLine(request.toolName, canScope)
  const [reviewedId, setReviewedId] = useState('')
  if (request.toolName === RUN_HARNESS_TOOLS.close || request.toolName === RUN_HARNESS_TOOLS.cleanup) {
    const close = request.toolName === RUN_HARNESS_TOOLS.close
    const reviewed = reviewedId === request.id
    const title = request.summary.split('?')[0] + '?'
    return (
      <DecisionCard kind="permission" runId={runId} who={who} agentId={request.agentId}
        title={title} waitingSince={request.requestedAt} inline noAutoFocus error={error}
        primary={<Button variant="primary" size="sm" disabled={busy || !reviewed} ariaDescribedBy={onceId}
          onClick={() => reviewed && send({ behavior: 'allow', scope: 'once' })}>Allow once</Button>}
        deny={<Button variant="danger" size="sm" disabled={busy}
          onClick={() => send({ behavior: 'deny', message: 'The user declined.' })}>Deny</Button>}>
        <div id={onceId} className="perm-summary">{showHidden(request.summary)}</div>
        <Checkbox checked={reviewed} disabled={busy} onChange={v => setReviewedId(v ? request.id : '')}
          label={close ? 'I reviewed the session to end' : 'I reviewed the branches and worktrees to delete'} />
      </DecisionCard>
    )
  }
  return (
    <DecisionCard
      kind="permission"
      error={error}
      runId={runId}
      who={who}
      agentId={request.agentId}
      waitingSince={request.requestedAt}
      title={permissionTitle(request.toolName, request.input)}
      focusDetails={isShell && command !== undefined}
      headerExtra={
        hasHidden || isShell ? (
          <>
            {isShell && <Badge tone="attention">{command !== undefined ? commandBadge(command, hidden) : request.toolName}</Badge>}
            {hasHidden && <Badge tone="attention">Hidden characters</Badge>}
          </>
        ) : undefined
      }
      helper={
        <>
          <ul className="decision-scopes" data-testid="perm-scopes">
            {/* The session line carries the extra fact; with no scope buttons, "this call only" is the only line. */}
            {/* When the glance already shows the session sentence, it is not repeated here. */}
            {showFolderOffer ? (
              <>
                {/* Honest about what the session answer grants: with a mode switch or rule beside the folder, the full sentence. */}
                <li>
                  <ScopeText text={folderOffer?.extras && copy.session ? copy.session : 'Allow for this run: this folder, until the run ends. Nothing is saved.'} />
                </li>
                <li id={onceId}>
                  <ScopeText text={copy.once} />
                </li>
              </>
            ) : canScope && copy.session && !sessionGlance ? (
              <>
                <li id={onceId}>
                  <ScopeText text={copy.once} />
                </li>
                <li id={sessionId}>
                  <ScopeText text={copy.session} />
                </li>
              </>
            ) : (
              <li id={onceId}>
                <ScopeText text={autoDenied ? AUTO_DENIED_ONCE : copy.once} />
              </li>
            )}
            {/* The project effect is the glance sentence above the buttons (read once, not three times). */}
          </ul>
          {project && showSettingsLink && (
            <button type="button" className={buttonClass('link', 'sm', 'perm-settings-link')} data-testid="perm-settings-link" onClick={() => openPermissionSettings(project.id, showFolderOffer)}>
              {showFolderOffer ? 'Allowed folders in settings' : 'Fewer prompts: permission settings'}
            </button>
          )}
        </>
      }
      primary={
        // Allow once keeps the card's focus and primary look: Enter must never be a lasting, project-wide grant.
        <Button variant="primary" size="sm" disabled={busy} testId={offerCopy ? 'perm-allow-once' : undefined} ariaDescribedBy={autoDenied ? autoId : onceId} onClick={() => send({ behavior: 'allow', scope: 'once' })}>
          Allow once
        </Button>
      }
      secondary={
        offerCopy ? (
          <>
            <Button size="sm" disabled={busy} testId="perm-allow-folder" onClick={() => send({ behavior: 'allow', scope: 'project' })}>
              {offerCopy.allowProject}
            </Button>
            <Button size="sm" disabled={busy} testId="perm-allow-folder-run" onClick={() => send({ behavior: 'allow', scope: 'session' })}>
              {offerCopy.allowRun}
            </Button>
          </>
        ) : canScope && !!copy.session ? (
          <>
            <Button size="sm" disabled={busy} ariaDescribedBy={sessionId} onClick={() => send({ behavior: 'allow', scope: 'session' })}>
              Allow for session
            </Button>
            {!sessionOnly && showProjectButton && (
              <Button size="sm" disabled={busy} ariaDescribedBy={projectScopeId} onClick={() => send({ behavior: 'allow', scope: 'project' })}>
                Always allow in this project
              </Button>
            )}
          </>
        ) : undefined
      }
      deny={
        <Button variant="danger" size="sm" disabled={busy} onClick={() => send({ behavior: 'deny', message: 'The user declined this action. Find another way or ask.' })}>
          Deny
        </Button>
      }
    >
      {(location || place || showEffect || showFolderOffer || noRule || referenceFolder || autoDenied || prior) && (
      <div className="perm-glance">
        {prior && (
          <p className="perm-prior" data-testid="perm-prior-allows">
            {prior}
          </p>
        )}
        {place && !location && (
          <p className="perm-location" data-testid="perm-location" data-kind="chat" title={place.full}>
            <Icon icon={FolderOpen} size="xs" />
            <span className="perm-location-label">{chatLocationLine(place)}</span>
          </p>
        )}
        {quickLine && (
          <p className="perm-no-rule" data-testid="perm-quick-readonly">
            {quickLine}
          </p>
        )}
        {location && (
          <p className="perm-location" data-testid="perm-location" data-kind={location.kind} data-attention={location.attention ? 'true' : undefined} title={location.full}>
            <Icon icon={location.attention ? TriangleAlert : location.kind === 'reference' ? Lock : FolderOpen} size="xs" />
            <span className="perm-location-label">{place2?.label ?? location.label}</span>
            {(place2?.exact || location.detail) && <span className="perm-location-detail">{[place2?.exact, location.detail].filter(Boolean).join(' · ')}</span>}
          </p>
        )}
        {/* Right under the location so it stays in the compact glance; renders nothing unless the folder's settings are ignored. */}
        {project && <FolderTrustCardLine project={project} />}
        {showFolderOffer && offerCopy && folderOffer && (
          // Untrusted folder text: React text only, hidden and bidi characters already made visible, long paths cut from the middle.
          <div className="perm-folder-offer" data-testid="perm-folder-offer" data-access={folderOffer.access}>
            <p className="perm-folder-offer-head">{offerCopy.headline}</p>
            <p className="perm-folder-offer-path">
              <code dir="ltr" title={folderOffer.folder} data-testid="perm-folder-path">
                {/* One isolated run per path segment, so right-to-left letters cannot reorder the folder hierarchy. */}
                {(fullFolder ? folderOffer.folder : folderOffer.shortFolder).split(/([\\/])/).map((part, i) => (i % 2 ? part : <bdi key={i}>{part}</bdi>))}
              </code>
              {folderOffer.shortFolder !== folderOffer.folder && (
                <button type="button" className={buttonClass('link', 'sm')} aria-expanded={fullFolder} data-testid="perm-folder-expand" onClick={() => setFullFolder((v) => !v)}>
                  {fullFolder ? 'Show less' : 'Show full path'}
                </button>
              )}
            </p>
            <p className="perm-effect-text" data-testid="perm-folder-effect">
              {offerCopy.effect} {offerCopy.undo}
            </p>
          </div>
        )}
        {/* Other suggestions beside the folder (a mode switch, a rule) are saved by the same answer: their sentence stays. */}
        {showEffect && (!showFolderOffer || folderOffer?.extras) && (
          <div className="perm-effect">
            <p className="perm-effect-text" id={sessionGlance ? sessionId : projectScopeId} data-testid={sessionGlance ? 'perm-scope-session' : 'perm-scope-project'} title={effectText}>
              <ScopeText text={effectText as string} />
            </p>
            {chips.length > 0 && (
              // The rule is its own labelled line under the sentence, never beside it: "session" and "project" in one line read as one promise.
              <div className="perm-rules-row">
                <span className="perm-rules-label" id={chipsId}>
                  {sessionGlance ? 'Rule used for this session' : 'Rule Always allow would save'}
                </span>
                <ul className="perm-rules" aria-labelledby={chipsId}>
                  {chips.map((c) => (
                    <li
                      key={c.text}
                      className="perm-rule"
                      data-testid="perm-rule-chip"
                      data-whole-tool={c.wholeTool ? 'true' : undefined}
                      data-broad={c.broad ? 'true' : undefined}
                      title={c.wholeTool ? `Approves every ${c.text} call, whatever its input` : c.broad ? 'Approves every tool of this server, including tools it adds later' : undefined}
                    >
                      <code>{c.text}</code>
                      {c.wholeTool && <span className="perm-rule-whole">whole tool</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
        {autoDenied && (
          // Untrusted text (it quotes the provider): React text only, hidden characters made visible. Allow once points
          // here with aria-describedby, so the full reason is read even where the compact card clamps it.
          <p id={autoId} className="perm-auto-denied" data-testid="perm-auto-denied">
            <span className="perm-auto-denied-label">{AUTO_DENIED_LABEL}.</span> <span className="perm-auto-denied-reason">{showHidden(autoDenied)}</span>
          </p>
        )}
        {referenceFolder && (
          <p className="perm-no-rule" data-testid="perm-reference-effect">
            {referenceEffect(request.toolName)}
          </p>
        )}
        {noRule && (
          <p className="perm-no-rule" data-testid="perm-no-rule">
            {noRule}
          </p>
        )}
      </div>
      )}
      <div className="perm-detail">
        {/* The command block shows the command itself; the summary would repeat it (L1). */}
        {command === undefined && <p className="perm-summary">{request.summary}</p>}
        <details className="perm-preview" open={command !== undefined || OPEN_PREVIEW.has(request.toolName) || undefined}>
          <summary>{command !== undefined ? 'Command' : 'Tool input'}</summary>
          <pre className={`perm-input${command !== undefined ? ' perm-command' : ''}${full ? ' full' : ''}`} tabIndex={command !== undefined ? 0 : undefined}>
            {lines.map((l, i) => (
              <span key={i} className={l.kind === 'add' ? 'diff-add' : l.kind === 'del' ? 'diff-del' : l.kind === 'more' ? 'perm-more' : undefined}>
                {command !== undefined ? showHidden(l.text) : l.text}
                {'\n'}
              </span>
            ))}
          </pre>
          {longCommand && (
            <button type="button" className="perm-expand" aria-expanded={full} onClick={() => setFull((v) => !v)}>
              {full ? 'Show less' : 'Show full command'}
            </button>
          )}
        </details>
      </div>
    </DecisionCard>
  )
}
