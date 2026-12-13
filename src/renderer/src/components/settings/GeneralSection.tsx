import type { ReactElement } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import type { Project } from '@shared/types'
import { PROJECT_CLIENT_MAX_CHARS } from '@shared/types'
import { projectKindOf } from '@shared/defaults'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { SettingRow, settingDescId } from '../ui/SettingRow'
import { Textarea } from '../ui/Textarea'
import { useAppStore } from '../../store/useAppStore'
import { SettingsRowsCard } from '../settingsFrame/SettingsBlocks'

/** "Code project" / "Engagement" (the value of the read-only Kind row). */
export const projectKindWord = (kind: 'code' | 'engagement'): string => (kind === 'engagement' ? 'Engagement' : 'Code project')

/**
 * "Who or what it is for" (engagements; stored as project.client). Typing saves through the pane's debounced path; leaving the field saves at once and
 * shows the value main returns (trimmed, hidden characters dropped). Empty clears it.
 */
function ClientField({ id, project, patch }: { id: string; project: Project; patch: (p: Partial<Project>) => void }): ReactElement {
  const [draft, setDraft] = useState(project.client ?? '')
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const focused = useRef(false)
  const msgId = `${id}-msg`
  // Follow the stored value (a settings proposal can change it) unless the user is typing.
  useEffect(() => {
    if (!focused.current) setDraft(project.client ?? '')
  }, [project.id, project.client])
  return (
    <>
      <Input
        id={id}
        aria-label="Who or what it is for"
        aria-describedby={error || note ? msgId : undefined}
        invalid={!!error}
        maxLength={PROJECT_CLIENT_MAX_CHARS}
        value={draft}
        data-testid="project-client-input"
        onFocus={() => {
          focused.current = true
        }}
        onChange={(v) => {
          setDraft(v)
          setError(null)
          setNote(null)
          patch({ client: v === '' ? undefined : v })
        }}
        onBlur={() => {
          focused.current = false
          const st = useAppStore.getState()
          const current = st.projects.find((p) => p.id === project.id) ?? project
          const value = draft.trim()
          if (value === (current.client ?? '')) {
            setDraft(value)
            return
          }
          const updated: Project = { ...current, client: value === '' ? undefined : value }
          // Replace any pending debounced save with this snapshot first, so an older one cannot land after it.
          st.updateProject(updated)
          st.saveProjectNow(updated)
            .then((saved) => {
              const kept = saved.client ?? ''
              setDraft(kept)
              setError(null)
              if (kept === value) setNote(null)
              else setNote(kept ? `OrgAI kept: ${kept}` : 'OrgAI could not keep that name (hidden characters).')
            })
            .catch((e: unknown) => {
              setNote(null)
              setError(`Could not save: ${e instanceof Error ? e.message : 'try again'}`)
            })
        }}
      />
      {error ? (
        <span id={msgId} className="field-msg error" role="alert" data-testid="project-client-error">
          {error}
        </span>
      ) : note ? (
        <span id={msgId} className="field-msg" role="status" data-testid="project-client-note">
          {note}
        </span>
      ) : null}
    </>
  )
}

/**
 * Basics card (ProjectSettings.md 3.1): kind (read only), name, who it is for (engagements), the working directory
 * (picked, never typed; the full path in its title) and the project brief. Paths and names are plain text.
 */
export function GeneralSection({ project, patch }: { project: Project; patch: (p: Partial<Project>) => void }): ReactElement {
  const uid = useId()
  const kind = projectKindOf(project)
  return (
    <SettingsRowsCard id="settings-section-general" title="Basics">
      <SettingRow
        title="Kind"
        control={
          <span className="settings-value" data-testid="project-kind-line" data-kind={kind}>
            {projectKindWord(kind)}
          </span>
        }
      />
      <SettingRow title="Name" width="select" control={<Input id={`${uid}-name`} aria-label="Name" value={project.name} onChange={(v) => patch({ name: v })} />} />
      {kind === 'engagement' && (
        <SettingRow title="Who or what it is for" width="select" control={<ClientField id={`${uid}-client`} project={project} patch={patch} />} />
      )}
      <SettingRow
        id={`${uid}-path-row`}
        title="Working directory"
        description={
          <code className="settings-path-hint" data-testid="project-path" title={project.path}>
            {project.path}
          </code>
        }
        control={
          <Button
            ariaDescribedBy={settingDescId(`${uid}-path-row`)}
            onClick={async () => {
              const dir = await window.orgai.projects.pickDirectory()
              if (dir) patch({ path: dir })
            }}
          >
            Change folder
          </Button>
        }
      />
      <SettingRow
        id={`${uid}-brief-row`}
        title="Project brief"
        description="Added to every role's prompt."
        width="full"
        control={<Textarea id={`${uid}-brief`} aria-label="Project brief" aria-describedby={settingDescId(`${uid}-brief-row`)} rows={4} value={project.brief} onChange={(v) => patch({ brief: v })} />}
      />
    </SettingsRowsCard>
  )
}
