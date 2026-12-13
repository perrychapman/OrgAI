import type { ReactElement } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ConnectionInfo, ModelRef, ModelTier, ProviderConnection, ProviderModel } from '@shared/types'
import { MODEL_TIER_OPTIONS, isVirtualProjectId } from '@shared/types'
import { defaultTierModels, projectConnection, roleConnection } from '@shared/defaults'
import { useAppStore } from '../../store/useAppStore'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { ModelSelect, type ModelGroup } from '../ui/ModelSelect'
import RemapPreviewDialog from '../RemapPreviewDialog'
import { groupByFamily, previewRemap } from '../../lib/remap'
import { effectiveTiers } from '../../lib/tierMapping'
import { cleanIpcError } from '../../lib/ipcError'
import { useConnectionsAnnounce } from './announce'
import { FAMILY_WORD, mixedFamilies, withFamily } from '../../lib/modelFamily'
import { Group } from './ProviderParts'
import { TIER_HINT, rolesText, tierWord } from './providerModel'

type Draft = Partial<Record<ModelTier, ModelRef>>
const same = (a: Draft, b: Draft): boolean => MODEL_TIER_OPTIONS.every((o) => (a[o.value] ?? '') === (b[o.value] ?? ''))

/**
 * Model for each tier (Providers.md 4.3). A pick applies at once when no project role would change; when roles in your
 * projects would move, the remap preview opens first and its Apply is the confirmation. A pick that was not applied
 * (preview cancelled) or Reset stays staged with Apply mapping and Discard. Props are unchanged (P15 uses it as is).
 */
export default function TierEditor({
  info,
  models,
  onSave
}: {
  info: ConnectionInfo
  models: ProviderModel[]
  onSave: (c: ProviderConnection) => Promise<ConnectionInfo>
}): ReactElement {
  const id = info.connection.id
  const saved = info.connection.tierModels
  const [draft, setDraft] = useState<Draft>(saved)
  const [preview, setPreview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const projects = useAppStore((s) => s.projects)
  const announce = useConnectionsAnnounce()
  const rows = useRef<HTMLDivElement>(null)
  const nameOf = (info.connection as { name?: string }).name ?? id
  const dirty = !same(draft, saved)

  // Pick up changes from outside (events, other windows) while there are no staged edits.
  useEffect(() => {
    if (!dirty) setDraft(saved)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved])

  // Grouped by family; when the catalog mixes families each option names its own, so a tier can be mapped to a GPT or Qwen model.
  const groups: ModelGroup[] = useMemo(() => {
    const mixed = mixedFamilies(models)
    return groupByFamily(models).map((g) => ({
      label: FAMILY_WORD[g.family],
      options: g.models.map((m) => ({ value: m.id, label: withFamily(m.recommended ? `${m.id} (recommended)` : m.id, m.family, mixed) }))
    }))
  }, [models])
  const known = new Set(models.map((m) => m.id))

  const affectedFor = (d: Draft): ReturnType<typeof previewRemap>[] =>
    projects
      // Like main's remapConnectionProjects: projects on this connection, and projects with a role running on it.
      .filter((p) => projectConnection(p) === id || p.roles.some((r) => roleConnection(r, p) === id))
      .map((p) => previewRemap({ project: p, connection: id, tierModels: d, previousTierModels: saved, catalog: models, switching: false }))
  const affected = useMemo(() => affectedFor(draft), [projects, id, draft, saved, models]) // eslint-disable-line react-hooks/exhaustive-deps

  // Roles per tier on this connection, from the projects already in the store (the old tier table's "Roles N").
  const roleCounts = useMemo(() => {
    const n: Partial<Record<ModelTier, number>> = {}
    for (const p of projects) {
      if (isVirtualProjectId(p.id) || p.provider.id === 'mock') continue
      for (const r of p.roles) {
        const tier = r.model as ModelTier
        if (!MODEL_TIER_OPTIONS.some((o) => o.value === tier) || roleConnection(r, p) !== id) continue
        n[tier] = (n[tier] ?? 0) + 1
      }
    }
    return n
  }, [projects, id])

  const apply = async (next: Draft): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await onSave({ ...info.connection, tierModels: next } as ProviderConnection)
      setPreview(false)
      announce(`Mapping applied on ${nameOf}. ${MODEL_TIER_OPTIONS.map((o) => `${tierWord(o.value)}: ${next[o.value] || 'automatic'}`).join(', ')}.`)
      // Apply mapping unmounts with the staged edits; keep focus inside the editor (a picked select keeps its own focus).
      requestAnimationFrame(() => {
        const a = document.activeElement
        if (!a || a === document.body || !a.isConnected) rows.current?.querySelector<HTMLElement>('select')?.focus()
      })
    } catch (e) {
      // Nothing was applied: the pick stays staged with Apply mapping and Discard, and the reason is shown.
      setError(cleanIpcError(e))
    } finally {
      setBusy(false)
    }
  }

  const pick = (tier: ModelTier, value: string): void => {
    const next = { ...draft, [tier]: value }
    setDraft(next)
    if (affectedFor(next).some((a) => a.changes.length > 0)) setPreview(true)
    else void apply(next)
  }

  // "Automatic" while every mapped tier follows the catalog (autoTiers covers all of them).
  const mapped = MODEL_TIER_OPTIONS.filter((o) => saved[o.value])
  const allAuto = mapped.length > 0 && mapped.every((o) => info.connection.autoTiers?.includes(o.value))
  const effective = useMemo(() => effectiveTiers(id, draft, models), [id, draft, models])
  const stale = MODEL_TIER_OPTIONS.filter((o) => draft[o.value] && !known.has(draft[o.value]!))
  const hasImpact = affected.some((a) => a.changes.length > 0)

  return (
    <Group
      title="Model for each tier"
      end={
        <>
          {allAuto && (
            <Chip as="span" title="Every tier moves to newer models automatically." data-testid="tiers-automatic">
              Automatic
            </Chip>
          )}
          <span className="pp-spacer" />
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setDraft(defaultTierModels(models))}>
            Reset
          </Button>
        </>
      }
    >
      <div className="pp-tiers" ref={rows}>
        {MODEL_TIER_OPTIONS.map((o, i) => {
          const value = draft[o.value] ?? ''
          const eff = effective[i]
          const invalid = !!value && !known.has(value)
          const dup = MODEL_TIER_OPTIONS.slice(0, i).find((p) => value && draft[p.value] === value)
          const auto = info.connection.autoTiers?.includes(o.value) || eff.automatic
          const roles = rolesText(roleCounts[o.value])
          return (
            <div key={o.value} className="pp-tier" data-tier={o.value}>
              <div className="pp-tier-label">
                <span className="pp-tier-name">{tierWord(o.value)}</span>
                <span className="ui-hint">{roles ? `${TIER_HINT[o.value]} · ${roles}` : TIER_HINT[o.value]}</span>
              </div>
              <div className="pp-tier-pick">
                {auto && (
                  <Chip as="span" title="Chosen automatically; moves to a newer model when one is discovered. Choosing a model makes it manual." data-testid="tier-auto">
                    Auto
                  </Chip>
                )}
                <ModelSelect
                  label={`${tierWord(o.value)} model`}
                  hideLabel
                  mono
                  value={value}
                  groups={invalid ? [{ options: [{ value, label: `${value} (unavailable)`, disabled: true }] }, ...groups] : groups}
                  placeholder={eff.automatic ? `Auto: ${eff.model}` : 'No model'}
                  invalid={invalid}
                  message={invalid ? `${value} is no longer available. Pick another.` : dup ? `Same model as ${tierWord(dup.value)}` : undefined}
                  onChange={(v) => pick(o.value, v)}
                  testId="tier-select"
                  dataTier={o.value}
                />
              </div>
            </div>
          )
        })}
      </div>
      <p className="ui-hint">Auto moves to a newer model when one appears. Pick a model to keep it fixed.</p>
      {stale.length > 0 && <Banner tone="warning">Some tiers point at models that are no longer in the catalog.</Banner>}
      {dirty && !busy && (
        <div className="ui-line pp-staged" data-testid="tier-staged">
          <span className="ui-hint">Not applied yet.</span>
          <span className="pp-spacer" />
          <Button size="sm" onClick={() => setDraft(saved)}>
            Discard
          </Button>
          <Button size="sm" variant="primary" onClick={() => (hasImpact ? setPreview(true) : void apply(draft))}>
            Apply mapping
          </Button>
        </div>
      )}
      {error && <p className="ui-hint invalid-text">{error}</p>}
      <RemapPreviewDialog open={preview} projects={affected} busy={busy} error={error} onCancel={() => setPreview(false)} onConfirm={() => void apply(draft)} />
    </Group>
  )
}
