import { describe, expect, it } from 'vitest'
import type { OutputKind } from '@shared/types'
import { canOpenOutput, canReviseFallback, externalAppName, isEditableKind } from './outputs'
import { hasPreviewKind, headButtons, menuLeadActions, overlayOwnsEscape, primaryAction, toolbarControlCount, type EscapeTarget, type PrimaryInput } from './outputToolbar'

function escapeTarget(attrs: Record<string, string>, inOverlay = false): EscapeTarget {
  return { closest: () => (inOverlay ? {} : null), getAttribute: (n) => attrs[n] ?? null }
}

describe('overlayOwnsEscape', () => {
  const isPopover = (id: string): boolean => id === 'menu'
  it('leaves Escape to a popover or dialog that holds the target', () => {
    expect(overlayOwnsEscape(escapeTarget({}, true), isPopover)).toBe(true)
  })
  it('leaves Escape to the menu of an open trigger, even before focus moved into the menu', () => {
    expect(overlayOwnsEscape(escapeTarget({ 'aria-expanded': 'true', 'aria-controls': 'menu' }), isPopover)).toBe(true)
  })
  it('does not own Escape for a closed trigger, a disclosure that is not a popover, or a plain target', () => {
    expect(overlayOwnsEscape(escapeTarget({ 'aria-expanded': 'false', 'aria-controls': 'menu' }), isPopover)).toBe(false)
    expect(overlayOwnsEscape(escapeTarget({ 'aria-expanded': 'true', 'aria-controls': 'section' }), isPopover)).toBe(false)
    expect(overlayOwnsEscape(escapeTarget({ 'aria-expanded': 'true' }), isPopover)).toBe(false)
    expect(overlayOwnsEscape(escapeTarget({}), isPopover)).toBe(false)
    expect(overlayOwnsEscape(null, isPopover)).toBe(false)
  })
})

const base: PrimaryInput = { kind: 'markdown', missing: false, isCurrent: true, canEdit: true, external: null, canOpen: true, canRevise: true }

/** The input the detail builds for a kind (current version, nothing blocking Edit). */
function forKind(kind: OutputKind, over: Partial<PrimaryInput> = {}): PrimaryInput {
  const o = { kind }
  return { kind, missing: false, isCurrent: true, canEdit: isEditableKind(kind), external: externalAppName(kind), canOpen: canOpenOutput(o), canRevise: canReviseFallback(o), ...over }
}

describe('hasPreviewKind', () => {
  it('is false for pdf and other only', () => {
    expect(hasPreviewKind('pdf')).toBe(false)
    expect(hasPreviewKind('other')).toBe(false)
    for (const k of ['docx', 'xlsx', 'pptx', 'mermaid', 'markdown', 'text', 'csv', 'json', 'svg', 'image'] as const) expect(hasPreviewKind(k)).toBe(true)
  })
})

describe('primaryAction', () => {
  it('leads with in-app Edit for an editable kind on the current version', () => {
    expect(primaryAction(base)).toBe('edit')
    for (const k of ['markdown', 'text', 'csv', 'json', 'mermaid', 'svg'] as const) expect(primaryAction(forKind(k))).toBe('edit')
  })
  it('leads with Edit in the app for an Office kind on the current version', () => {
    for (const k of ['docx', 'xlsx', 'pptx'] as const) expect(primaryAction(forKind(k))).toBe('edit-external')
  })
  it('leads with Open for pdf and image', () => {
    expect(primaryAction(forKind('pdf'))).toBe('open')
    expect(primaryAction(forKind('image'))).toBe('open')
  })
  it('has nothing to lead with for an "other" file (not openable, not revisable)', () => {
    expect(primaryAction(forKind('other'))).toBeNull()
  })
  it('asks for a revision on an older version when that is possible', () => {
    expect(primaryAction(forKind('markdown', { isCurrent: false, canEdit: false }))).toBe('revise')
    expect(primaryAction(forKind('docx', { isCurrent: false }))).toBe('revise')
  })
  it('falls back to Open on an older version that cannot be revised', () => {
    expect(primaryAction(forKind('pdf', { isCurrent: false }))).toBe('open')
    expect(primaryAction(forKind('image', { isCurrent: false }))).toBe('open')
  })
  it('has nothing on an older version that can be neither revised nor opened', () => {
    expect(primaryAction(forKind('other', { isCurrent: false }))).toBeNull()
  })
  it('opens a current file that is too large to edit, else asks for a revision', () => {
    expect(primaryAction({ ...base, canEdit: false })).toBe('open')
    expect(primaryAction({ ...base, canEdit: false, canOpen: false })).toBe('revise')
    expect(primaryAction({ ...base, canEdit: false, canOpen: false, canRevise: false })).toBeNull()
  })
  it('asks for a revision of a missing file when allowed, else nothing', () => {
    expect(primaryAction({ ...base, missing: true, canEdit: false, canOpen: false, canRevise: true })).toBe('revise')
    expect(primaryAction({ ...base, missing: true, canEdit: false, canOpen: false, canRevise: false })).toBeNull()
    expect(primaryAction(forKind('docx', { missing: true, canRevise: false }))).toBeNull()
  })
  it('leads with nothing while the editor is open', () => {
    expect(primaryAction({ ...base, editing: true })).toBeNull()
  })
})

describe('menuLeadActions', () => {
  const all = { canEdit: true, canEditExternal: true, canOpen: true, canRevise: true }
  it('never repeats the primary in More', () => {
    expect(menuLeadActions('edit', all)).toEqual({ edit: false, editExternal: true, open: true, revise: true })
    expect(menuLeadActions('edit-external', all)).toEqual({ edit: true, editExternal: false, open: true, revise: true })
    expect(menuLeadActions('open', all)).toEqual({ edit: true, editExternal: true, open: false, revise: true })
    expect(menuLeadActions('revise', all)).toEqual({ edit: true, editExternal: true, open: true, revise: false })
  })
  it('lists an available action when there is no primary, and hides an unavailable one', () => {
    expect(menuLeadActions(null, { canEdit: false, canEditExternal: false, canOpen: true, canRevise: true })).toEqual({ edit: false, editExternal: false, open: true, revise: true })
  })
  it('puts a markdown output on its current version as Edit in the toolbar, Open and Revise in More', () => {
    const p = primaryAction(forKind('markdown'))
    expect(menuLeadActions(p, { canEdit: true, canEditExternal: false, canOpen: true, canRevise: true })).toEqual({ edit: false, editExternal: false, open: true, revise: true })
  })
})

describe('toolbarControlCount', () => {
  it('is at most four at rest', () => {
    expect(toolbarControlCount({ primary: 'edit', notes: true, larger: true })).toBe(4)
    expect(toolbarControlCount({ primary: 'open', notes: false, larger: false })).toBe(2)
    expect(toolbarControlCount({ primary: null, notes: false, larger: false })).toBe(1)
  })
})

describe('headButtons (Files page header)', () => {
  it('shows Edit, Revise and Open together when each applies', () => {
    expect(headButtons(base)).toEqual({ edit: true, editExternal: false, revise: true, open: true })
  })
  it('shows Edit in the Office app instead of Edit on a current Office file', () => {
    expect(headButtons({ ...base, kind: 'docx', canEdit: false, external: 'Word' })).toEqual({ edit: false, editExternal: true, revise: true, open: true })
    expect(headButtons({ ...base, kind: 'docx', canEdit: false, external: 'Word', isCurrent: false })).toEqual({ edit: false, editExternal: false, revise: true, open: true })
  })
  it('drops Open and Edit in for a missing file and everything while editing', () => {
    expect(headButtons({ ...base, missing: true, canEdit: false, external: 'Word' })).toEqual({ edit: false, editExternal: false, revise: true, open: false })
    expect(headButtons({ ...base, editing: true })).toEqual({ edit: false, editExternal: false, revise: false, open: false })
  })
})
