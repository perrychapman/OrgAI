import { expect, it } from 'vitest'
import { newProject } from './defaults'
import { projectForRunProvider, runProviderModelId } from './projectRunProvider'

it('keeps provider-specific overrides separate and resolves a saved tier against the current mapping', () => {
  const project = newProject({ name: 'Routing', path: '/tmp/routing', brief: '' })
  const lead = project.roles.find((r) => r.reportsTo === null)!
  lead.effort = 'high'
  project.runProviderModels = [
    { id: runProviderModelId(lead.id, 'anthropic'), roleId: lead.id, connection: 'anthropic', model: 'opus' },
    { id: runProviderModelId(lead.id, 'openai'), roleId: lead.id, connection: 'openai', model: 'old', tier: 'fast', effort: null }
  ]
  const original = structuredClone(project)
  const routed = projectForRunProvider(project, { connection: 'openai', tierModels: { fast: 'gpt-5-mini' } })
  const root = routed.roles.find((r) => r.id === lead.id)!
  expect(root).toMatchObject({ model: 'gpt-5-mini', tier: 'fast' })
  expect(root.effort).toBeUndefined()
  expect(projectForRunProvider(project, { connection: 'anthropic', tierModels: {} }).roles.find((r) => r.id === lead.id)?.model).toBe('opus')
  expect(project).toEqual(original)
})
