import type { ReactElement } from 'react'
import { useEffect, useState } from 'react'
import type { McpLibraryInfo, SkillLibraryInfo } from '@shared/types'
import { APP_SETTINGS_SECTIONS, requestAppSettingsSection } from '../../lib/settingsTarget'
import { improveSkillText } from '../../lib/assistantHome'
import { oneLine } from '../../lib/decisionTitle'
import { useAppStore } from '../../store/useAppStore'
import { Button, buttonClass } from '../ui/Button'
import { Status } from '../ui/Status'
import { ASSISTANT_FILL_EVENT } from './AssistantStartBox'

/** How many tiles the strip shows; the rest are behind Manage (Helpers.md: "at most two or three"). */
const STRIP_MAX = 3

/** A library server's state in words: set up, or what it still needs. Never a claim the connection was tested. */
function serverState(info: McpLibraryInfo): { ok: boolean; word: string } {
  if (info.missingSecrets.length > 0) return { ok: false, word: 'Needs a secret' }
  if (info.auth.state === 'notAuthorized' || info.auth.state === 'expired') return { ok: false, word: 'Needs sign-in' }
  if (info.auth.state === 'error') return { ok: false, word: 'Sign-in failed' }
  return { ok: true, word: 'Added' }
}

/**
 * What already exists above a helper's recent sessions (Helpers.md 2): the Tools helper's library servers ("In your
 * library") or the Skills helper's library skills ("Your skills"), at most three tiles, and Manage, which opens the matching
 * App settings pane. Names, descriptions and role names come from the library and are untrusted: plain text, one line.
 * A tile is not a button; Improve only fills the box (it never starts a session).
 */
export default function HelperStrip({ id }: { id: 'harness' | 'skills' }): ReactElement | null {
  const setView = useAppStore((s) => s.setView)
  const [servers, setServers] = useState<McpLibraryInfo[] | null>(null)
  const [skills, setSkills] = useState<SkillLibraryInfo[] | null>(null)
  useEffect(() => {
    let live = true
    if (id === 'harness') {
      window.orgai.mcpLibrary.list().then((list) => live && setServers(list), () => live && setServers([]))
      const off = window.orgai.onMcpLibraryChanged((list) => setServers(list))
      return () => {
        live = false
        off()
      }
    }
    window.orgai.skillLibrary.list().then((list) => live && setSkills(list), () => live && setSkills([]))
    const off = window.orgai.onSkillLibraryChanged((list) => setSkills(list))
    return () => {
      live = false
      off()
    }
  }, [id])

  const manage = (): void => {
    requestAppSettingsSection(id === 'harness' ? APP_SETTINGS_SECTIONS.mcpLibrary : APP_SETTINGS_SECTIONS.skillLibrary)
    setView('appSettings')
    window.dispatchEvent(new Event('orgai:settings-section'))
  }
  const label = id === 'harness' ? 'In your library' : 'Your skills'
  const count = id === 'harness' ? (servers?.length ?? 0) : (skills?.length ?? 0)
  if ((id === 'harness' ? servers : skills) === null || count === 0) return null

  return (
    <section className="chat-strip" aria-label={label} data-testid="helper-strip">
      <div className="chat-strip-head">
        <h2 className="chat-strip-label">{label}</h2>
        <button type="button" className={buttonClass('link', 'sm')} data-testid="helper-strip-manage" onClick={manage}>
          Manage
        </button>
      </div>
      <ul className="ui-auto chat-strip-tiles" style={{ ['--min' as string]: '220px' }}>
        {id === 'harness'
          ? (servers ?? []).slice(0, STRIP_MAX).map((info) => {
              const st = serverState(info)
              const users = info.usedBy.length
              return (
                <li key={info.entry.id} className="ui-tile chat-tile" data-testid="helper-tile">
                  <span className="chat-tile-main">
                    <span className="chat-tile-name">{oneLine(info.entry.name, 60)}</span>
                    <span className="chat-tile-meta">{oneLine(info.entry.description || (users > 0 ? `Used by ${users} ${users === 1 ? 'project' : 'projects'}` : 'Not used by a project yet'), 80)}</span>
                  </span>
                  <Status state={st.ok ? 'done' : 'needs'}>{st.word}</Status>
                </li>
              )
            })
          : (skills ?? []).slice(0, STRIP_MAX).map((info) => {
              const roles = [...new Set(info.usedBy.flatMap((u) => u.roleNames))]
              const name = oneLine(info.entry.name, 60)
              return (
                <li key={info.entry.id} className="ui-tile chat-tile" data-testid="helper-tile">
                  <span className="chat-tile-main">
                    <span className="chat-tile-name">{name}</span>
                    <span className="chat-tile-meta">{oneLine(roles.length > 0 ? roles.join(', ') : 'Not used by a role yet', 80)}</span>
                  </span>
                  <Button
                    size="sm"
                    testId="helper-improve"
                    ariaLabel={`Improve ${name}`}
                    // The full name (one line) goes into the box, never the clipped display name (Reviewer L5).
                    onClick={() => window.dispatchEvent(new CustomEvent(ASSISTANT_FILL_EVENT, { detail: { id: 'skills', text: improveSkillText(oneLine(info.entry.name, 200)) } }))}
                  >
                    Improve
                  </Button>
                </li>
              )
            })}
      </ul>
    </section>
  )
}
