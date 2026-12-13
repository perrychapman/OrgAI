import type { ReactElement, ReactNode, RefObject } from 'react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { FolderConfigFile, FolderConfigReview, Project } from '@shared/types'
import { FOLDER_CONFIG_FILE_TEXT_MAX } from '@shared/types'
import { Badge } from '../ui/Badge'
import { Banner } from '../ui/Banner'
import { Button, buttonClass } from '../ui/Button'
import '../../styles/onboarding.css'
import { Dialog } from '../ui/Dialog'
import { SettingRow, settingDescId } from '../ui/SettingRow'
import { SettingsRowsCard } from '../settingsFrame/SettingsBlocks'
import { useAppStore } from '../../store/useAppStore'
import { cleanIpcError } from '../../lib/ipcError'
import { showHidden } from '../../lib/hiddenChars'
import {
  FOLDER_TRUST_FRAMING,
  FOLDER_TRUST_OPEN_EVENT,
  FOLDER_TRUST_STALE,
  MASKED_BADGE,
  MASKED_BADGE_TITLE,
  canAccept,
  canRevoke,
  filesSummary,
  folderTrustSentence,
  folderTrustState,
  hiddenBadgeText,
  isLongText,
  itemBadges,
  reviewSections,
  sectionFiles,
  FILE_CHECKED_TEXT,
  FILE_UNCHECKED_TEXT,
  takeFolderTrustRequest,
  type ReviewSectionKey
} from '../../lib/folderTrust'
import type { FolderTrustReviewState } from './useFolderTrustReview'

/** Plain text only: hidden characters are written out, long text is clamped behind a toggle. */
function TrustText({ text, label, noClamp = false }: { text: string; label: string; noClamp?: boolean }): ReactElement {
  const [open, setOpen] = useState(false)
  const id = useId()
  const shown = showHidden(text)
  const long = !noClamp && isLongText(shown)
  return (
    <>
      <pre id={id} className={`trust-text${long && !open ? ' clamped' : ''}`}>
        {shown}
      </pre>
      {long && (
        <button type="button" className={buttonClass('ghost', 'sm')} aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
          {open ? 'Show less' : 'Show all'}
          <span className="sr-only"> of {label}</span>
        </button>
      )}
    </>
  )
}

function Badges({ item }: { item: { masked?: boolean; hiddenChar?: string } }): ReactElement | null {
  const b = itemBadges(item)
  if (!b.masked && !b.hidden) return null
  return (
    <>
      {b.masked && (
        <Badge tone="info" title={MASKED_BADGE_TITLE} testId="folder-trust-badge-masked">
          {MASKED_BADGE}
        </Badge>
      )}
      {b.hidden && (
        <Badge tone="attention" title="This text holds a character that cannot be seen. It is written out below." testId="folder-trust-badge-hidden">
          {hiddenBadgeText(b.hidden)}
        </Badge>
      )}
    </>
  )
}

function Item({ testId, head, source, badges, data, children }: { testId: string; head: ReactNode; source?: string; badges?: ReactNode; data?: Record<string, string>; children?: ReactNode }): ReactElement {
  const attrs: Record<string, string> = {}
  for (const [k, v] of Object.entries(data ?? {})) attrs[`data-${k}`] = v
  return (
    <li className="trust-item" data-testid={testId} {...attrs}>
      <div className="trust-item-head">
        <span className="trust-item-name">{head}</span>
        {badges}
        {source && <span className="trust-source">{showHidden(source)}</span>}
      </div>
      {children}
    </li>
  )
}

function FileRow({ file, open, team }: { file: FolderConfigFile; open: boolean; team: boolean }): ReactElement {
  const id = useId()
  const path = showHidden(file.path)
  return (
    <Item
      testId={team ? 'folder-trust-team-file' : 'folder-trust-file'}
      data={{ digested: String(file.digested) }}
      head={<span className="trust-mono">{path}</span>}
      badges={
        <>
          {!team && <Badge tone={file.digested ? 'neutral' : 'attention'}>{file.digested ? FILE_CHECKED_TEXT : FILE_UNCHECKED_TEXT}</Badge>}
          <Badges item={file} />
        </>
      }
    >
      <p className="trust-meta">
        {file.kind === 'link' ? `Link to ${showHidden(file.linkTarget ?? '')}` : file.kind === 'other' ? 'Not a regular file' : `${file.sizeBytes.toLocaleString('en-GB')} bytes`}
        {file.truncated && ` · Only the first ${Math.round(FOLDER_CONFIG_FILE_TEXT_MAX / 1024)} KB of text is shown.`}
      </p>
      {file.text !== undefined && (
        <div id={id} hidden={!open}>
          {open && <TrustText text={file.text} label={path} noClamp />}
        </div>
      )}
    </Item>
  )
}

/** Files of one section behind a single "Show all text" toggle: one tab stop instead of one per file. */
function FilesList({ files, team }: { files: FolderConfigFile[]; team: boolean }): ReactElement {
  const [open, setOpen] = useState(false)
  const hasText = files.some((f) => f.text !== undefined)
  return (
    <>
      {hasText && (
        <button type="button" className={buttonClass('ghost', 'sm', 'trust-files-toggle')} aria-expanded={open} data-testid={team ? 'folder-trust-team-text-toggle' : 'folder-trust-text-toggle'} onClick={() => setOpen((o) => !o)}>
          {open ? 'Hide all text' : 'Show all text'}
          <span className="sr-only">{team ? ' of the OrgAI team files' : ' of these files'}</span>
        </button>
      )}
      <ul className="trust-list">
        {files.map((f, i) => (
          <FileRow key={i} file={f} open={open} team={team} />
        ))}
      </ul>
    </>
  )
}

function SectionList({ review, k }: { review: FolderConfigReview; k: ReviewSectionKey }): ReactElement {
  switch (k) {
    case 'commands':
      return (
        <ul className="trust-list">
          {review.commands.map((c, i) => (
            <Item key={i} testId="folder-trust-command" head={`${c.kind === 'hook' ? 'Hook' : 'Helper'}: ${showHidden(c.label)}`} source={c.source} badges={<Badges item={c} />}>
              <TrustText text={c.command} label={showHidden(c.label)} />
            </Item>
          ))}
        </ul>
      )
    case 'mcpServers':
      return (
        <ul className="trust-list">
          {review.mcpServers.map((m, i) => (
            <Item key={i} testId="folder-trust-mcp" head={showHidden(m.name)} source={m.source} badges={<Badges item={m} />}>
              <TrustText text={m.target} label={showHidden(m.name)} />
            </Item>
          ))}
        </ul>
      )
    case 'env':
      return (
        <ul className="trust-list">
          {review.env.map((e, i) => (
            <Item
              key={i}
              testId="folder-trust-env"
              data={{ routing: String(e.routing === true) }}
              head={<span className="trust-mono">{showHidden(e.name)}</span>}
              source={e.source}
              badges={
                <>
                  {e.routing && (
                    <Badge tone="attention" title="This name changes where requests go or which model or account is used.">
                      Redirects requests
                    </Badge>
                  )}
                  <Badges item={e} />
                </>
              }
            >
              <TrustText text={e.value} label={showHidden(e.name)} />
            </Item>
          ))}
        </ul>
      )
    case 'otherSettings':
      return (
        <ul className="trust-list">
          {review.otherSettings.map((s, i) => (
            <Item key={i} testId="folder-trust-setting" head={<span className="trust-mono">{showHidden(s.key)}</span>} source={s.source} badges={<Badges item={s} />}>
              <TrustText text={s.value} label={showHidden(s.key)} />
            </Item>
          ))}
        </ul>
      )
    case 'allowRules':
      return (
        <ul className="trust-list">
          {review.allowRules.map((r, i) => (
            <Item
              key={i}
              testId="folder-trust-rule"
              data={{ refused: String(!!r.refused) }}
              head={<span className="trust-mono">{showHidden(r.rule)}</span>}
              source={r.source}
              badges={
                <>
                  {r.refused && <Badge tone="danger">Refused</Badge>}
                  <Badges item={r} />
                </>
              }
            >
              {r.refused && <p className="trust-meta">OrgAI will not use this rule: {showHidden(r.refused)}</p>}
            </Item>
          ))}
        </ul>
      )
    default:
      return <FilesList files={sectionFiles(review, k === 'teamFiles' ? 'teamFiles' : 'files')} team={k === 'teamFiles'} />
  }
}

type Message = { kind: 'stale' } | { kind: 'error'; text: string } | null

function ReviewBody({ review, message, messageRef }: { review: FolderConfigReview | null; message: Message; messageRef: RefObject<HTMLParagraphElement | null> }): ReactElement {
  if (!review) return <p className="trust-meta">Reading the folder…</p>
  const sections = reviewSections(review)
  return (
    <>
      {message && (
        <p ref={messageRef} tabIndex={-1} className="trust-message" data-testid={message.kind === 'stale' ? 'folder-trust-stale' : 'folder-trust-error'}>
          {message.kind === 'stale' ? FOLDER_TRUST_STALE : message.text}
        </p>
      )}
      {review.unreviewable && (
        <Banner tone="warning" title="This can't be allowed" testId="folder-trust-unreviewable">
          {review.unreviewable}
        </Banner>
      )}
      {review.truncated && (
        <p className="trust-meta" data-testid="folder-trust-truncated">
          This review is incomplete: a list or some text was cut. Anything that would run is never cut and then allowed.
        </p>
      )}
      {sections.length === 0 && <p className="trust-meta">Nothing in this folder would run or change what agents do.</p>}
      {sections.length > 0 && <div className="trust-found-label">What it would set up</div>}
      {sections.map((s) => (
        <section key={s.key} className="trust-section" aria-labelledby={`trust-h-${s.key}`}>
          <h3 id={`trust-h-${s.key}`} className="trust-h">
            {s.title} <span className="trust-count">({s.count})</span>
          </h3>
          <p className="trust-meta" data-testid="folder-trust-section-summary">
            {s.summary}
            {s.key === 'files' && ` ${filesSummary(review)}`}
          </p>
          <SectionList review={review} k={s.key} />
        </section>
      ))}
    </>
  )
}

/**
 * Settings > Permissions: the folder's own agent settings (hooks, env, MCP servers, allow rules). Agents ignore them until
 * the user reads the review and allows it. Hidden when the project carries no gate.
 */
export function FolderTrustSection({ project, trust }: { project: Project; trust: FolderTrustReviewState }): ReactElement | null {
  const { review, refresh, setReview } = trust
  const replaceProject = useAppStore((s) => s.replaceProject)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<Message>(null)
  const [live, setLive] = useState('')
  const messageRef = useRef<HTMLParagraphElement>(null)
  const [messageTick, setMessageTick] = useState(0)
  const rowId = useId()

  // The review the user is shown must be the one read since the dialog opened, so Accept waits for that read (M1).
  const [reading, setReading] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const framingRef = useRef<HTMLParagraphElement>(null)

  const load = useCallback(async () => {
    setReading(true)
    setLoadError(false)
    const fresh = await refresh()
    setReading(false)
    if (!fresh) {
      setLoadError(true)
      setLive('The folder could not be read.')
    }
  }, [refresh])

  const openDialog = useCallback(() => {
    setMessage(null)
    setLive('')
    setOpen(true)
    void load()
  }, [load])

  useEffect(() => {
    if (takeFolderTrustRequest(project.id)) openDialog()
    const onRequest = (): void => {
      if (takeFolderTrustRequest(project.id)) openDialog()
    }
    window.addEventListener(FOLDER_TRUST_OPEN_EVENT, onRequest)
    return () => window.removeEventListener(FOLDER_TRUST_OPEN_EVENT, onRequest)
  }, [project.id, openDialog])

  useEffect(() => {
    if (messageTick > 0) messageRef.current?.focus()
  }, [messageTick])

  const fail = async (sentDigest: string, error: unknown): Promise<void> => {
    const sentence = cleanIpcError(error)
    const fresh = await refresh()
    setMessage(fresh && fresh.digest !== sentDigest ? { kind: 'stale' } : { kind: 'error', text: sentence })
    setMessageTick((t) => t + 1)
    setLive('That did not go through.')
  }

  const decide = async (trustIt: boolean): Promise<void> => {
    if (!review || busy) return
    setBusy(true)
    setMessage(null)
    try {
      const res = await window.orgai.folderConfig.setTrust({ projectId: project.id, trust: trustIt, digest: review.digest })
      replaceProject(res.project)
      setReview(res.review)
      setLive(trustIt ? 'Allowed. Agents use this folder\'s own settings from the next run.' : 'Stopped. Agents ignore this folder\'s own settings from the next run.')
      // The clicked button unmounts: keep focus inside the dialog.
      setTimeout(() => framingRef.current?.focus(), 0)
    } catch (e) {
      await fail(review.digest, e)
    } finally {
      setBusy(false)
    }
  }

  const state = folderTrustState(project, review)
  if (state === 'none' && !open) return null
  const sentence = folderTrustSentence(state, project.folderConfigTrust?.decidedAt)

  return (
    <>
      <SettingsRowsCard id="settings-section-folder-trust" title="This folder's own agent settings" testId="folder-trust-section">
        <SettingRow
          id={rowId}
          title="This folder's own agent settings"
          description={
            <span data-testid="folder-trust-status" data-state={state}>
              {sentence}
            </span>
          }
          control={
            <Button testId="folder-trust-review-open" ariaDescribedBy={settingDescId(rowId)} onClick={openDialog}>
              Review
            </Button>
          }
        />
      </SettingsRowsCard>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="This folder comes with its own agent settings"
        size="lg"
        testId="folder-trust-dialog"
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Close</Button>
            {canRevoke(review) && (
              <Button variant="danger" loading={busy} testId="folder-trust-revoke" onClick={() => void decide(false)}>
                Stop using these settings
              </Button>
            )}
            {canAccept(review) && !reading && !loadError && (
              <Button variant="primary" loading={busy} testId="folder-trust-accept" onClick={() => void decide(true)}>
                Allow these settings
              </Button>
            )}
          </>
        }
      >
        <div className="trust-dialog trust-board">
          <p className="trust-path" data-testid="folder-trust-path" title={project.path}>
            {project.path}
          </p>
          <p ref={framingRef} className="trust-framing" data-autofocus tabIndex={-1}>
            {FOLDER_TRUST_FRAMING}
          </p>
          <p className="trust-state" data-testid="folder-trust-dialog-status" data-state={state}>
            {sentence}
          </p>
          <div className="sr-only" role="status" data-testid="folder-trust-live">
            {live}
          </div>
          {loadError ? (
            <p className="trust-message" data-testid="folder-trust-load-error">
              The folder could not be read.{' '}
              <Button size="sm" onClick={() => void load()}>
                Try again
              </Button>
            </p>
          ) : (
            <>
              {reading && review && <p className="trust-meta">Reading the folder again…</p>}
              <ReviewBody review={review} message={message} messageRef={messageRef} />
            </>
          )}
        </div>
      </Dialog>
    </>
  )
}
