import { UnreadableSecretsNote } from './UnreadableSecretsNote'
import type { ReactElement } from 'react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ChevronDown, Ellipsis, KeyRound, Library, Pencil, Plus, Package, ShieldOff, Sparkles, Trash2, TriangleAlert, Users } from 'lucide-react'
import type { McpLibraryInfo, McpTestResult } from '@shared/types'
import { HARNESS_PROJECT_ID } from '@shared/types'
import { secretEnvClashes, type McpSecretClash } from '@shared/mcpSecretClash'
import { useAppStore } from '../../store/useAppStore'
import { focusPaneHeading } from '../../lib/settingsTarget'
import { scrollWithin } from '../../lib/scrollWithin'
import { useAssistantRunsOn } from '../../lib/assistantModels'
import { projectSecretsOf, scopeFields } from '../../lib/mcpScope'
import { Badge } from '../ui/Badge'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { ConfirmDialog } from '../ui/Dialog'
import { Icon } from '../ui/Icon'
import { IconButton } from '../ui/IconButton'
import { SecretField } from '../ui/SecretField'
import { SettingsSection } from '../settings/SettingsSection'
import { AuthChip, AuthorizeControl, SourceBadge } from './McpAuth'
import McpServerForm from './McpServerForm'
import RegistryDialog from './RegistryDialog'
import TestResultPanel from './TestResultPanel'
import { errMessage, launchTarget, secretClashLine, secretStatuses } from './mcpHelpers'
import { infoFromLibrary, transportWords } from './mcpLibraryHelpers'
import { libraryWriter } from './mcpWriter'
import { useMcpLibrary } from './useMcpLibrary'
import { deviceHostOf } from '../../lib/connectorFlow'

type Modal = { kind: 'registry' } | { kind: 'form'; editing?: McpLibraryInfo } | null

/** App settings: the MCP library. Servers are defined here once and linked by projects. */
export default function McpLibrarySection(): ReactElement {
  const { library, error, refresh, setLibrary } = useMcpLibrary()
  const [modal, setModal] = useState<Modal>(null)
  const focus = useAppStore((s) => s.mcpFocus)
  const clearMcpFocus = useAppStore((s) => s.clearMcpFocus)
  const section = useRef<HTMLElement>(null)
  const assistRun = useAppStore((s) =>
    Object.values(s.runs).find(
      (r) => r.summary.projectId === HARNESS_PROJECT_ID && r.summary.kind === 'mcp-assist' && ['starting', 'running', 'idle'].includes(r.summary.status)
    )
  )
  const assistModel = useAssistantRunsOn('mcpAssistModel').label
  const writer = useMemo(() => libraryWriter(setLibrary), [setLibrary])

  // A deep link ("Open in library") lands here: scroll to the section or the entry and move focus into it.
  useEffect(() => {
    if (focus?.kind !== 'library') return
    if (focus.libraryId && library === null) return
    const row = focus.libraryId ? section.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(focus.libraryId)}"]`) : null
    if (row) {
      scrollWithin(row, 'start')
      row.querySelector<HTMLElement>('button')?.focus()
    } else {
      focusPaneHeading()
    }
    clearMcpFocus()
  }, [focus, library, clearMcpFocus])


  // Services from the Connectors gallery live there; this list is for servers added by hand, from the registry or by an agent.
  const infos = (library ?? []).filter((i) => !i.entry.connectorId)
  // Any project linking two entries that need the same secret env name may clash on the OpenAI connection (one Codex
  // run passes one value per name), so warn whatever the adapter. Library entries have no enabled flag of their own.
  const clashes = useMemo(() => secretEnvClashes((library ?? []).map((i) => ({ ...i.entry, enabled: true }))), [library])
  return (
    <SettingsSection
      id="appsettings-section-mcp-library"
      title="Your own tools (advanced)"
      description="For a tool not in the list above. Set up once, usable by any project."
      testId="mcp-library-section"
      sectionRef={section}
      actions={
        <>
          <Button icon={Plus} testId="mcp-library-add-manual" onClick={() => setModal({ kind: 'form' })}>
            Add manually
          </Button>
          <Button icon={Sparkles} testId="mcp-library-assist" title={`Uses the Tools helper model (${assistModel}); counts toward your usage`} onClick={() => void useAppStore.getState().openAssistant('harness', { fresh: true })}>
            Ask the Tools helper
          </Button>
          <Button variant="ghost" icon={Package} testId="mcp-library-add-registry" onClick={() => setModal({ kind: 'registry' })}>
            Browse community tools (unverified)
          </Button>
        </>
      }
    >
      <div className="mcp-body">
        <p className="muted" data-testid="mcp-library-assist-cost">
          The Tools helper sets a tool up with you. It uses {assistModel} and counts toward your usage.
        </p>
        {assistRun && (
          <p className="muted" data-testid="mcp-library-assist-banner">
            The Tools helper is setting up your tools.{' '}
            <button type="button" className="link-btn" onClick={() => void useAppStore.getState().openAssistant('harness')}>
              Open the Tools helper
            </button>
          </p>
        )}
        {error ? (
          <Banner
            tone="danger"
            title="Could not load custom servers"
            actions={
              <Button size="sm" onClick={refresh}>
                Retry
              </Button>
            }
          >
            {error}
          </Banner>
        ) : library === null ? (
          <div className="card-block mcp-list" aria-busy="true" aria-label="Loading the MCP library">
            {[0, 1].map((i) => (
              <div key={i} className="card-sec">
                <div className="skeleton mcp-sk" />
              </div>
            ))}
          </div>
        ) : infos.length === 0 ? (
          <div className="card-block mcp-empty">
            <Icon icon={Library} size="lg" />
            <strong>No custom servers</strong>
            <p className="muted">Add one by hand only when a service is not in Connectors.</p>
          </div>
        ) : (
          <ul className="card-block mcp-list" aria-label="Custom servers">
            {infos.map((info) => (
              <LibraryRow key={info.entry.id} info={info} clashes={clashes[info.entry.id]} onList={setLibrary} onEdit={() => setModal({ kind: 'form', editing: info })} />
            ))}
          </ul>
        )}

        {modal?.kind === 'registry' && (
          <RegistryDialog writer={writer} servers={infos.map(infoFromLibrary)} onClose={() => setModal(null)} onAddManually={() => setModal({ kind: 'form' })} />
        )}
        {modal?.kind === 'form' && (
          <McpServerForm
            key={modal.editing?.entry.id ?? 'new'}
            writer={writer}
            servers={infos.map(infoFromLibrary)}
            editing={modal.editing ? infoFromLibrary(modal.editing) : undefined}
            onClose={() => setModal(null)}
          />
        )}
      </div>
    </SettingsSection>
  )
}

function LibraryRow({
  info,
  clashes,
  onList,
  onEdit
}: {
  info: McpLibraryInfo
  /** Secret env names this entry shares with other stdio entries. */
  clashes?: McpSecretClash[]
  onList: (l: McpLibraryInfo[]) => void
  onEdit: () => void
}): ReactElement {
  const { entry, auth } = info
  const [menu, setMenu] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [secretsOpen, setSecretsOpen] = useState(false)
  const [usedOpen, setUsedOpen] = useState(false)
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<McpTestResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const run = useRef(0)
  const panelId = useId()
  const usedId = useId()
  const spec = useMemo(() => ({ ...entry, enabled: true }), [entry])
  const secrets = secretStatuses(infoFromLibrary(info))
  const secretsSet = secrets.filter((s) => s.set).length
  const remote = entry.transport !== 'stdio'
  const perProjectSecrets = scopeFields(entry).perProjectSecrets === true
  const perEnv = scopeFields(entry).perProjectEnv ?? []
  const missingIn = (projectSecretsOf(info) ?? []).filter((r) => r.missingSecrets.length > 0).map((r) => r.projectName)

  const guard = async (fn: () => Promise<void>): Promise<void> => {
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(errMessage(e))
    }
  }
  const test = (): void => {
    const mine = ++run.current
    setTesting(true)
    setError(null)
    window.orgai.mcpLibrary
      .test({ libraryId: entry.id })
      .then((r) => mine === run.current && setResult(r))
      .catch((e) => mine === run.current && setResult({ ok: false, error: errMessage(e) }))
      .finally(() => mine === run.current && setTesting(false))
  }
  const refreshAfterAuth = (): void => {
    void window.orgai.mcpLibrary.list().then(onList).catch(() => undefined)
  }
  const target = launchTarget(spec)

  return (
    <li
      className={`mcp-row mcp-lib-row${info.missingSecrets.length > 0 ? ' warn' : ''}`}
      data-testid="mcp-library-row"
      data-server={entry.name}
      data-id={entry.id}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && menu) {
          setMenu(false)
          e.currentTarget.querySelector<HTMLElement>('.mcp-row-actions [aria-expanded]')?.focus()
        }
      }}
    >
      <div className="mcp-lib-main">
        <div className="mcp-row-id">
          <span className="mcp-name">{entry.name}</span>
          <span className="mono mcp-target" title={target}>
            {target}
          </span>
          {entry.description && <span className="muted mcp-clamp">{entry.description}</span>}
        </div>
        <div className="mcp-row-meta">
          <Badge>{transportWords(entry.transport)}</Badge>
          <SourceBadge source={entry.source} />
          <AuthChip auth={auth} />
          {perProjectSecrets && secrets.length > 0 && (
            <span className="mcp-link-static" data-testid="mcp-library-per-project">
              <Icon icon={Users} size="xs" />
              Secrets per project
              {missingIn.length > 0 && (
                <span className="muted">
                  {' '}
                  (still empty in {missingIn.slice(0, 3).join(', ')}
                  {missingIn.length > 3 ? ` and ${missingIn.length - 3} more` : ''})
                </span>
              )}
            </span>
          )}
          {perEnv.length > 0 && (
            <span className="mcp-link-static">
              <Icon icon={Users} size="xs" />
              <span className="mono">{perEnv.slice(0, 3).join(', ')}</span>
              {perEnv.length > 3 ? ` and ${perEnv.length - 3} more` : ''} per project
            </span>
          )}
          {!perProjectSecrets && secrets.length > 0 && (
            <button type="button" className="mcp-link" aria-expanded={secretsOpen} aria-controls={secretsOpen ? panelId : undefined} onClick={() => setSecretsOpen((o) => !o)}>
              <Icon icon={KeyRound} size="xs" />
              Secrets: {secretsSet} of {secrets.length} set
              <Icon icon={ChevronDown} size="xs" />
            </button>
          )}
          {info.usedBy.length > 0 ? (
            <button type="button" className="mcp-link" aria-expanded={usedOpen} aria-controls={usedOpen ? usedId : undefined} onClick={() => setUsedOpen((o) => !o)}>
              Used by {info.usedBy.length} project{info.usedBy.length === 1 ? '' : 's'}
              <Icon icon={ChevronDown} size="xs" />
            </button>
          ) : (
            <span className="muted">Not used by any project</span>
          )}
        </div>
        <div className="mcp-row-actions">
          {remote && <AuthorizeControl target={{ libraryId: entry.id }} auth={auth} serverName={entry.name} onChanged={refreshAfterAuth} devicePage={deviceHostOf(entry)} />}
          {testing ? (
            <>
              <Button
                size="sm"
                onClick={() => {
                  run.current++
                  setTesting(false)
                }}
              >
                Stop waiting
              </Button>
              <span className="muted" role="status">
                Testing
              </span>
            </>
          ) : (
            <Button size="sm" testId="mcp-test" title={`Test ${entry.name}`} onClick={test}>
              Test
            </Button>
          )}
          <IconButton icon={Ellipsis} label={`More actions for ${entry.name}`} size="sm" expanded={menu} onClick={() => setMenu((m) => !m)} />
        </div>
      </div>
      <UnreadableSecretsNote slots={info.unreadableSecrets} />
      {clashes?.map((c) => (
        <p key={c.envName} className="mcp-row-note mcp-secret-clash" data-testid="mcp-secret-clash">
          <Icon icon={TriangleAlert} size="sm" />
          <span>{secretClashLine(c)}</span>
        </p>
      ))}
      {usedOpen && (
        <ul id={usedId} className="mcp-used-by" aria-label={`Projects using ${entry.name}`}>
          {info.usedBy.map((u) => (
            <li key={u.projectId}>{u.projectName}</li>
          ))}
        </ul>
      )}
      {secretsOpen && (
        <div id={panelId} className="mcp-lib-secrets">
          {secrets.map((s) => {
            const kind = (entry.secretEnv ?? []).includes(s.name) ? ('env' as const) : ('header' as const)
            return (
              <div key={`${kind}:${s.name}`} className="field mcp-field">
                <span className="mcp-label mono">{s.name}</span>
                <SecretField
                  name={s.name}
                  state={s.set ? 'set' : 'notSet'}
                  onSave={async (value) => onList(await window.orgai.mcpLibrary.setSecret({ libraryId: entry.id, kind, name: s.name, value }))}
                  onClear={async () => onList(await window.orgai.mcpLibrary.setSecret({ libraryId: entry.id, kind, name: s.name, value: null }))}
                />
              </div>
            )
          })}
        </div>
      )}
      {menu && (
        <div className="mcp-menu" role="group" aria-label={`Actions for ${entry.name}`}>
          <Button
            size="sm"
            icon={Pencil}
            onClick={() => {
              setMenu(false)
              onEdit()
            }}
          >
            Edit
          </Button>
          {remote && auth.state !== 'notRequired' && auth.state !== 'notAuthorized' && (
            <Button
              size="sm"
              icon={ShieldOff}
              testId="mcp-library-revoke"
              onClick={() => {
                setMenu(false)
                void guard(async () => {
                  await window.orgai.mcp.revokeAuth({ libraryId: entry.id })
                  refreshAfterAuth()
                })
              }}
            >
              Remove authorization
            </Button>
          )}
          <Button
            size="sm"
            variant="danger"
            icon={Trash2}
            onClick={() => {
              setMenu(false)
              setConfirm(true)
            }}
          >
            Remove from library...
          </Button>
        </div>
      )}
      {error && (
        <p className="invalid-text mcp-row-error" role="alert">
          {error}
        </p>
      )}
      {result && (
        <TestResultPanel
          serverName={entry.name}
          result={result}
          devicePage={deviceHostOf(entry)}
          authorize={{ target: { libraryId: entry.id }, auth, onChanged: refreshAfterAuth }}
        />
      )}
      <ConfirmDialog
        open={confirm}
        title={`Remove ${entry.name} from the library?`}
        body={
          <p>
            {info.usedBy.length > 0
              ? `${info.usedBy.map((u) => u.projectName).join(', ')} will lose this server and any role access to it.`
              : 'No project uses this server.'}{' '}
            Its stored secrets and authorization are deleted.
          </p>
        }
        confirmLabel="Remove from library"
        danger
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false)
          void guard(async () => onList(await window.orgai.mcpLibrary.remove({ libraryId: entry.id })))
        }}
      />
    </li>
  )
}
