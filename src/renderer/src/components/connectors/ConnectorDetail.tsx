import type { ReactElement } from 'react'
import { useMemo, useState } from 'react'
import type { ConnectorInfo } from '@shared/types'
import { isVirtualProjectId } from '@shared/types'
import { mcpServersForRole } from '@shared/defaults'
import { useAppStore } from '../../store/useAppStore'
import { Chip } from '../ui/Chip'
import { Disclosure } from '../ui/Disclosure'
import { CATEGORY_LABELS, hasSignInVariant, noteForUser, stateChip, tileAction } from '../../lib/connectors'
import { savedFailureWords } from '../../lib/connectorFlow'
import { toolCapabilities, variantOf } from './toolCapabilities'

/** A titled plain list (untrusted lines from the catalogue or a preset stay text). */
function FactList({ title, items, testId }: { title: string; items: string[]; testId?: string }): ReactElement | null {
  if (items.length === 0) return null
  return (
    <div className="stack-1" data-testid={testId}>
      <h3 className="connector-facts-label">{title}</h3>
      <ul className="settings-plain-list">
        {items.map((t, i) => (
          <li key={i}>{t}</li>
        ))}
      </ul>
    </div>
  )
}

function FactChips({ title, chips, empty }: { title: string; chips: string[]; empty: string }): ReactElement {
  return (
    <div className="stack-1">
      <h3 className="connector-facts-label">{title}</h3>
      {chips.length === 0 ? (
        <p className="settings-block-hint">{empty}</p>
      ) : (
        <div className="settings-chips">
          {chips.map((c, i) => (
            <Chip key={`${c}-${i}`} as="span">
              {c}
            </Chip>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * "What the team can do" (Settings.md P3.6: the gallery's detail panel moved into the connect dialog): the service's
 * state in words, what the team can (or could) do with it and what this connection is not set up for, and which
 * projects and roles use it. A closed disclosure at the end of the dialog, so the sign-in steps
 * stay at the top. Read-only; nothing here changes anything.
 */
export function ConnectorDetail({ info }: { info: ConnectorInfo }): ReactElement {
  const def = info.connector
  const caps = toolCapabilities(info)
  const variant = variantOf(info)
  const action = tileAction(info)
  const chip = stateChip(info)
  const projects = useAppStore((s) => s.projects)
  const libraryId = info.library?.entry.id
  const [open, setOpen] = useState(false)

  // Roles that can use it, across the projects that link it (McpServerSpec.roles plus Role.mcpServers grants).
  const roles = useMemo(() => {
    if (!libraryId) return []
    const out: string[] = []
    for (const p of projects) {
      if (isVirtualProjectId(p.id)) continue
      const spec = (p.mcpServers ?? []).find((s) => s.libraryId === libraryId && s.enabled)
      if (!spec) continue
      for (const r of p.roles) {
        if (mcpServersForRole(p, r).some((s) => s.id === spec.id)) out.push(`${r.name} (${p.name})`)
      }
    }
    return out
  }, [projects, libraryId])

  // Before it is connected the connect dialog lists the service's notes with the access choices; once connected it
  // does not, so they show here then (only the notes a user can act on for a service with a sign-in).
  const notes = info.state !== 'connected' ? [] : hasSignInVariant(def) ? noteForUser(def.notes, def.name, { strict: true }) : (def.notes ?? [])
  const failureText = savedFailureWords(info.library?.auth, def.name) ?? info.library?.auth.error
  const scope = info.state === 'available' ? 'Not added' : caps.projects.length === 0 ? 'Added, no project uses it yet' : `Used in ${caps.projects.length} ${caps.projects.length === 1 ? 'project' : 'projects'}`
  const note =
    info.state === 'connected'
      ? `${chip.label}. Roles that may use it act as this account and can use every tool the service offers.`
      : info.state === 'needsSetup'
        ? 'Added, but it is not signed in yet. Runs that need it cannot use it until you finish setup.'
        : info.state === 'error'
          ? // The same words as the connect dialog gives for this failure (a device sign-in's error code maps to one sentence).
            `The last sign-in failed${failureText ? `: ${failureText.slice(0, 300)}` : '.'}`
          : def.description

  return (
    <section className="connector-facts" aria-label={`About ${def.name}`} data-testid="connector-detail" data-connector={def.id}>
      <Disclosure label={caps.mode === 'can' ? 'What the team can do' : 'What the team could do'} open={open} onToggle={setOpen} headTestId="connector-detail-toggle">
        <div className="stack-3">
          <p className="settings-block-hint">{`${CATEGORY_LABELS[def.category]} · ${scope}`}</p>
          <p data-testid="connector-detail-note">
            {note}
            {caps.signIn && <span> {caps.signIn}</span>}
          </p>
          <FactList title={caps.mode === 'can' ? 'The team can' : 'The team could'} items={caps.can} testId="connector-detail-can" />
          <FactList title={caps.mode === 'can' ? 'The team cannot' : 'The team could not'} items={caps.cannot} testId="connector-detail-cannot" />
          {info.state === 'connected' && caps.projects.length === 0 && <p className="settings-block-hint">No project uses it yet. Add it on a project's Team tab.</p>}
          {variant && def.variants.length > 1 && (
            <p className="settings-block-hint">
              {info.state === 'available' ? 'Starts as' : 'Set up as'} "{variant.label}". {def.variants.length - 1} other {def.variants.length === 2 ? 'option' : 'options'} under {action.label}.
            </p>
          )}
          <FactList title="Good to know" items={notes} testId="connector-detail-notes" />
          {info.state !== 'available' && <FactChips title="Projects that use it" chips={caps.projects} empty="None yet" />}
          {info.state !== 'available' && <FactChips title="Roles that use it" chips={roles} empty="None yet" />}
        </div>
      </Disclosure>
    </section>
  )
}
