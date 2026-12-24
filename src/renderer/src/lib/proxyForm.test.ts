import { describe, expect, it } from 'vitest'
import { PROXY_NAME_MAX } from '@shared/types'
import { databricksRouteSuggestion, defaultModelsUrl, defaultOpenAIUrl, nameProblem, otherModelsHost, proxyFormBaseUrls, takenNames, urlProblem, validateProxyForm } from './proxyForm'

describe('Databricks proxy routes', () => {
  const workspace = 'https://private.example:8443'
  const mlflow = workspace + '/ai-gateway/mlflow/v1'
  const claude = workspace + '/ai-gateway/anthropic'
  it.each([[mlflow, ''], ['', mlflow], [mlflow + '/', mlflow], [mlflow, workspace + '/ai-gateway/codex/v1']])(
    'preserves effective discovery and Codex for %s and %s', (anthropicBaseUrl, openaiBaseUrl) => {
      const input = { anthropicBaseUrl, openaiBaseUrl, modelsUrl: workspace + '/custom/models' }
      const result = databricksRouteSuggestion(input)!
      expect(result).toEqual({ anthropicBaseUrl: claude, openaiBaseUrl: openaiBaseUrl || mlflow })
      expect({ ...input, ...result }).toHaveProperty('modelsUrl', input.modelsUrl)
      expect(defaultModelsUrl(result.anthropicBaseUrl, result.openaiBaseUrl)).toBe(defaultModelsUrl(anthropicBaseUrl, openaiBaseUrl))
      expect(databricksRouteSuggestion(result)).toBeUndefined()
    })
  it.each([claude, '', mlflow + '?', mlflow + '#key', mlflow + '/messages', workspace + '/v1',
    'https://user:secret@workspace.test/ai-gateway/mlflow/v1', 'http://localhost/ai-gateway/mlflow/v1',
    'https://workspace.test/other/ai-gateway/mlflow/v1', 'https://workspace.test/../ai-gateway/mlflow/v1',
    'https://workspace.test/ai-gateway/mlflow/v10', 'https://workspace.test/ai-gateway/mlflow/v1?key=secret'])(
    'does not change other or malformed routes (%s)', anthropicBaseUrl => {
      expect(databricksRouteSuggestion({ anthropicBaseUrl, openaiBaseUrl: '' })).toBeUndefined()
    })
  it('never offers to overwrite another configured Claude base', () => {
    expect(databricksRouteSuggestion({ anthropicBaseUrl: 'https://other.example', openaiBaseUrl: mlflow })).toBeUndefined()
  })
})

describe('nameProblem', () => {
  const taken = takenNames(['Work gateway'])
  it('requires a name within the limit', () => {
    expect(nameProblem('  ', taken)).toMatch(/Give the proxy a name/)
    expect(nameProblem('x'.repeat(PROXY_NAME_MAX + 1), taken)).toMatch(/at most/)
    expect(nameProblem('x'.repeat(PROXY_NAME_MAX), taken)).toBeNull()
  })
  it('refuses duplicates case-insensitively, built-ins included', () => {
    expect(nameProblem('work  GATEWAY', taken)).toMatch(/already exists/)
    expect(nameProblem('openai', taken)).toMatch(/already exists/)
    expect(nameProblem('Other', taken)).toBeNull()
  })
  it('refuses hidden characters', () => {
    expect(nameProblem('a‮b', taken)).toMatch(/hidden/)
  })
})

describe('urlProblem', () => {
  it('requires https, or http for local and private hosts', () => {
    expect(urlProblem('https://proxy.example.com', 'Anthropic URL', true)).toBeNull()
    expect(urlProblem('http://localhost:4000', 'Anthropic URL', true)).toBeNull()
    expect(urlProblem('http://192.168.1.5:4000', 'Anthropic URL', true)).toBeNull()
    expect(urlProblem('http://proxy.example.com', 'Anthropic URL', true)).toMatch(/Use https/)
    expect(urlProblem('ftp://proxy.example.com', 'Anthropic URL', true)).toMatch(/https/)
    expect(urlProblem('proxy.example.com', 'Anthropic URL', true)).toMatch(/not a valid URL/)
  })
  it('lets an optional field be empty but not a required one', () => {
    expect(urlProblem('', 'OpenAI URL', false)).toBeNull()
    expect(urlProblem('', 'Anthropic URL', true)).toMatch(/Enter the/)
  })
  it('refuses credentials and queries', () => {
    expect(urlProblem('https://u:p@proxy.example.com', 'x', true)).toMatch(/user name/)
    expect(urlProblem('https://proxy.example.com/?a=1', 'x', true)).toMatch(/query/)
  })
})

describe('default previews', () => {
  it('derives the OpenAI URL and models endpoint', () => {
    expect(defaultOpenAIUrl('')).toBe('')
    expect(defaultOpenAIUrl('https://proxy.example.com/')).toBe('https://proxy.example.com/v1')
    expect(defaultOpenAIUrl('https://proxy.example.com/v1')).toBe('https://proxy.example.com/v1')
    expect(defaultModelsUrl('https://proxy.example.com', '')).toBe('https://proxy.example.com/v1/models')
    expect(defaultModelsUrl('https://proxy.example.com', 'https://openai.example.com/v1')).toBe('https://openai.example.com/v1/models')
    expect(defaultModelsUrl('', '')).toBe('')
  })
})

describe('otherModelsHost', () => {
  it('names a models host that differs from the base hosts', () => {
    expect(otherModelsHost('https://a.example.com', '', 'https://a.example.com/v1/models')).toBeNull()
    expect(otherModelsHost('https://a.example.com', '', 'https://b.example.com/models')).toBe('b.example.com')
    expect(otherModelsHost('https://a.example.com', 'https://c.example.com/v1', 'https://c.example.com/v1/models')).toBeNull()
    expect(otherModelsHost('https://a.example.com', '', '')).toBeNull()
    expect(otherModelsHost('https://a.example.com', '', 'not a url')).toBeNull()
  })
})

describe('validateProxyForm', () => {
  const form = { name: 'Codex gateway', kind: 'openai-compatible' as const, anthropicBaseUrl: ' ', openaiBaseUrl: '', modelsUrl: '' }

  it('accepts an OpenAI-only base and rejects blank or invalid bases', () => {
    expect(validateProxyForm(form, [])).toEqual({ anthropicBaseUrl: 'Enter a proxy base URL or an OpenAI base URL.' })
    expect(validateProxyForm({ ...form, openaiBaseUrl: ' https://proxy.example.com/codex ' }, [])).toEqual({})
    expect(Object.keys(validateProxyForm({ ...form, openaiBaseUrl: 'http://proxy.example.com' }, []))).toEqual(['openaiBaseUrl'])
    expect(Object.keys(validateProxyForm({ ...form, anthropicBaseUrl: 'invalid', openaiBaseUrl: 'https://proxy.example.com' }, []))).toEqual(['anthropicBaseUrl'])
  })

  it('collects one message per bad field', () => {
    const errs = validateProxyForm({ name: '', kind: 'litellm', anthropicBaseUrl: 'nope', openaiBaseUrl: 'http://x.example.com', modelsUrl: '' }, [])
    expect(Object.keys(errs).sort()).toEqual(['anthropicBaseUrl', 'name', 'openaiBaseUrl'])
    expect(validateProxyForm({ name: 'Gate', kind: 'litellm', anthropicBaseUrl: 'https://mock-proxy.example.com', openaiBaseUrl: '', modelsUrl: '' }, [])).toEqual({})
  })
})

describe('proxyFormBaseUrls', () => {
  it('uses the exact trimmed OpenAI URL as both bases for OpenAI-only add and edit', () => {
    const url = 'https://proxy.example.com/codex/'
    expect(proxyFormBaseUrls({ anthropicBaseUrl: ' ', openaiBaseUrl: ` ${url} ` })).toEqual({
      anthropicBaseUrl: url,
      openaiBaseUrl: url
    })
  })

  it('preserves distinct explicit bases and lets the general-only form use the existing default', () => {
    const general = 'https://proxy.example.com'
    const openai = 'https://openai.example.com/gateway'
    expect(proxyFormBaseUrls({ anthropicBaseUrl: general, openaiBaseUrl: openai })).toEqual({
      anthropicBaseUrl: general,
      openaiBaseUrl: openai
    })
    expect(proxyFormBaseUrls({ anthropicBaseUrl: general, openaiBaseUrl: ' ' })).toEqual({
      anthropicBaseUrl: general,
      openaiBaseUrl: undefined
    })
  })
})
