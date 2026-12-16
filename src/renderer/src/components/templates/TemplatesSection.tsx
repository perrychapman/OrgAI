import type { ReactElement } from 'react'
import { useEffect, useId, useState } from 'react'
import { Copy, Plus, Save, Trash2 } from 'lucide-react'
import type { OrgTemplateInfo } from '@shared/types'
import { openNewProject, selectedProject, useAppStore } from '../../store/useAppStore'
import { cleanIpcError } from '../../lib/ipcError'
import { roleCountText, roleNamesLine, savedDateLine, templateKindLabel } from '../../lib/templates'
import { APP_SETTINGS_SECTIONS } from '../../lib/settingsTarget'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { useConfirm } from '../ui/ConfirmDialog'
import { Dialog } from '../ui/Dialog'
import { EmptyState } from '../ui/EmptyState'
import { ListGroup } from '../ui/Row'
import { SearchField } from '../ui/SearchField'
import { tileClass } from '../ui/Tile'
import { SettingsTiles } from '../settingsFrame/SettingsBlocks'
import SaveTemplateDialog from './SaveTemplateDialog'

/** "Used 3 times" from OrgTemplateInfo.appliedCount; undefined when unknown (never shown as 0). */
function usedLine(n: number | undefined): string | undefined {
  if (n === undefined) return undefined
  return n === 0 ? 'Not used yet' : n === 1 ? 'Used once' : `Used ${n} times`
}

/** Built-ins sit under "Comes with OrgAI", the user's own under "Saved from your projects" (Settings.md P5.2). */
const GROUPS = [
  { id: 'builtin', label: 'Comes with OrgAI' },
  { id: 'saved', label: 'Saved from your projects' }
] as const

/**
 * App settings > Templates > Team templates (Settings.md Part 5): a gallery card of tiles (name, kind and roles, the
 * role names, Use and Details). Details opens a dialog with the team, Duplicate and (for saved ones) Remove. "Save
 * current team" shows only while a real project is open in the window, and saves that project's chart. Template text
 * (names, descriptions, role names) is plain text.
 */
export default function TemplatesSection(): ReactElement {
  const templates = useAppStore((s) => s.templates)
  const templatesError = useAppStore((s) => s.templatesError)
  const removeTemplate = useAppStore((s) => s.removeTemplate)
  const project = useAppStore(selectedProject)
  const { confirm, dialog } = useConfirm()
  const [status, setStatus] = useState('')
  const [removeError, setRemoveError] = useState<string | null>(null)
  const [duplicateFailed, setDuplicateFailed] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const uid = useId()
  const [saving, setSaving] = useState(false)
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<string | null>(null)
  const kinds = [...new Set((templates ?? []).map((t) => t.kind))]
  // A real stored project only (never a virtual one such as Chat): its chart is what "Save current team" saves.
  const realProject = project && useAppStore.getState().projects.some((p) => p.id === project.id) ? project : undefined

  useEffect(() => {
    void useAppStore.getState().loadTemplates()
  }, [])

  const focusTitle = (): void => {
    window.setTimeout(() => {
      const h = document.querySelector<HTMLElement>(`#${APP_SETTINGS_SECTIONS.templates} .ui-card-h > h2`)
      h?.setAttribute('tabindex', '-1')
      h?.focus()
    }, 60)
  }

  const remove = async (t: OrgTemplateInfo): Promise<void> => {
    const ok = await confirm({
      title: `Remove the template ${t.name}?`,
      body: 'Projects made from it keep their teams.',
      confirmLabel: 'Remove template',
      danger: true
    })
    if (!ok) return
    setRemoveError(null)
    setDuplicateFailed(false)
    try {
      await removeTemplate(t.id)
      setStatus(`Removed the template ${t.name}.`)
      setOpen(null)
      // Its dialog and Remove button are gone: land on the card heading.
      focusTitle()
    } catch (e) {
      setRemoveError(cleanIpcError(e))
    }
  }

  const duplicate = async (t: OrgTemplateInfo): Promise<void> => {
    setRemoveError(null)
    setDuplicateFailed(false)
    try {
      const copy = await window.orgai.templatesExtra.duplicate(t.id)
      await useAppStore.getState().loadTemplates()
      // The dialog now shows the copy.
      setOpen(copy.id)
      setStatus(`Made a copy of ${t.name}: ${copy.name}.`)
    } catch (e) {
      setDuplicateFailed(true)
      setRemoveError(cleanIpcError(e))
    }
  }

  const q = query.trim().toLowerCase()
  const shown = (templates ?? []).filter(
    (t) => (!kind || t.kind === kind) && (!q || `${t.name} ${t.description} ${t.roleNames.join(' ')}`.toLowerCase().includes(q))
  )
  const current = open ? (templates ?? []).find((t) => t.id === open) : undefined

  return (
    <SettingsTiles
      id={APP_SETTINGS_SECTIONS.templates}
      title="Team templates"
      count={templates && templates.length > 0 ? templates.length : undefined}
      testId="templates-section"
      hint="Teams you can start a project from. Keeps roles and reporting lines, not tool or skill access, or secrets."
      action={
        realProject ? (
          <Button size="sm" icon={Save} testId="template-save-current" onClick={() => setSaving(true)}>
            Save current team
          </Button>
        ) : undefined
      }
    >
      {/* One polite region for the section, rendered empty before it is used. */}
      <p className="sr-only settings-tiles-full" role="status" aria-live="polite">
        {status}
      </p>
      {(removeError || (templatesError && templates === null)) && (
        <div className="settings-tiles-full">
          <Banner tone="danger" title={removeError ? (duplicateFailed ? 'Could not copy the template' : 'Could not remove the template') : 'Could not load the templates'}>
            {removeError ?? templatesError}
          </Banner>
        </div>
      )}
      {templates === null ? (
        !templatesError && <div className="skeleton settings-tiles-full template-skeleton" aria-busy="true" aria-label="Loading the templates" />
      ) : templates.length === 0 ? (
        <div className="settings-tiles-full">
          <EmptyState inline title="No templates yet." description="Save one from a project's Team tab, under Templates." testId="templates-empty" />
        </div>
      ) : (
        <>
          {(templates.length > 6 || kinds.length > 1) && (
            <div className="settings-list-tools settings-tiles-full" data-testid="template-gallery">
              {templates.length > 6 && <SearchField value={query} onChange={setQuery} label="Search templates" testId="template-search" />}
              {kinds.length > 1 && (
                <div className="settings-chips" role="group" aria-label="Kind">
                  <Chip selected={kind === null} onClick={() => setKind(null)}>
                    All
                  </Chip>
                  {kinds.map((k) => (
                    <Chip key={k} selected={kind === k} onClick={() => setKind(k)}>
                      {templateKindLabel(k)}
                    </Chip>
                  ))}
                </div>
              )}
            </div>
          )}
          {shown.length === 0 && (
            <div className="settings-tiles-full">
              <EmptyState inline title="No template matches." />
            </div>
          )}
          {GROUPS.map((g) => {
            const items = shown.filter((t) => (g.id === 'builtin') === !!t.builtIn)
            if (g.id === 'builtin' && items.length === 0) return null
            return [
              <div key={`${g.id}-head`} className="settings-tiles-full">
                <ListGroup label={g.label} total={items.length > 0 ? items.length : undefined} />
              </div>,
              ...(items.length === 0
                ? [
                    <div key={`${g.id}-empty`} className="settings-tiles-full">
                      <EmptyState inline title="None yet." testId="templates-empty" />
                    </div>
                  ]
                : items.map((t) => (
                    <div
                      key={t.id}
                      className={tileClass({ className: 'settings-tile' })}
                      // Built-in templates keep their own test id so a count of saved rows stays a count of saved templates.
                      data-testid={t.builtIn ? 'template-builtin' : 'template-row'}
                      data-template={t.id}
                    >
                      <div className="settings-tile-head">
                        <span className="settings-tile-name">{t.name}</span>
                        <span className="ui-count">{roleCountText(t.roleCount)}</span>
                      </div>
                      <p className="settings-tile-line">{roleNamesLine(t)}</p>
                      <p className="settings-tile-line is-quiet">
                        {[templateKindLabel(t.kind), usedLine(t.appliedCount) ?? (t.builtIn ? 'Read only' : savedDateLine(t.updatedAt))].join(' · ')}
                      </p>
                      <div className="settings-tile-actions">
                        <Button size="sm" variant="primary" testId="template-use" ariaLabel={`Use ${t.name}: opens New project, where you pick it`} title="Opens New project, where you pick this template" onClick={openNewProject}>
                          Use
                        </Button>
                        <Button size="sm" testId="template-open" ariaLabel={`Details of ${t.name}`} onClick={() => setOpen(t.id)}>
                          Details
                        </Button>
                      </div>
                    </div>
                  )))
            ]
          })}
        </>
      )}
      {current && (
        <Dialog
          open
          onClose={() => setOpen(null)}
          size="md"
          title={current.name}
          description={[templateKindLabel(current.kind), current.builtIn ? 'Comes with OrgAI' : savedDateLine(current.updatedAt), usedLine(current.appliedCount)].filter(Boolean).join(' · ')}
          testId="template-detail-dialog"
          footer={
            <>
              {!current.builtIn && (
                <Button variant="danger" icon={Trash2} ariaLabel={`Remove the template ${current.name}`} testId="template-remove" onClick={() => void remove(current)}>
                  Remove...
                </Button>
              )}
              <Button icon={Copy} ariaLabel={`Duplicate the template ${current.name}`} testId="template-duplicate" onClick={() => void duplicate(current)}>
                Duplicate
              </Button>
              <Button variant="primary" icon={Plus} testId="template-new-project" onClick={openNewProject}>
                Start a new project
              </Button>
            </>
          }
        >
          <div className="stack-3" data-testid="template-detail" data-template={current.id}>
            {current.description && <p className="settings-block-hint">{current.description}</p>}
            {current.builtIn && <p className="settings-block-hint">Duplicate it to change it.</p>}
            <section className="stack-2" aria-labelledby={`${uid}-team`}>
              <h3 className="settings-dialog-subtitle" id={`${uid}-team`}>
                The team ({roleCountText(current.roleCount)})
              </h3>
              {current.roleNames.length === 0 ? (
                <p className="settings-block-hint">No roles</p>
              ) : (
                <div className="settings-chips">
                  {current.roleNames.map((r, i) => (
                    <Chip key={`${r}-${i}`} as="span">
                      {r}
                    </Chip>
                  ))}
                  {current.roleCount > current.roleNames.length && <Chip as="span">{`and ${current.roleCount - current.roleNames.length} more`}</Chip>}
                </div>
              )}
            </section>
            <p className="settings-block-hint">Keeps roles and reporting lines. Not tool or skill access, or secrets.</p>
          </div>
        </Dialog>
      )}
      {saving && realProject && (
        <SaveTemplateDialog
          project={realProject}
          onClose={() => setSaving(false)}
          onSaved={(name) => {
            setSaving(false)
            setStatus(`Saved the template ${name}.`)
            void useAppStore.getState().loadTemplates()
          }}
        />
      )}
      {dialog}
    </SettingsTiles>
  )
}
