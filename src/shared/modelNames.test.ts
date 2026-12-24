import { describe, expect, it } from 'vitest'
import { friendlyModelName } from './modelNames'

describe('friendlyModelName', () => {
  const table: [string, string][] = [
    // Claude, both orders, routes, dates, context, qualifiers
    ['claude-sonnet-4-5-20250929', 'Claude Sonnet 4.5'],
    ['claude-3-5-haiku-20241022', 'Claude Haiku 3.5'],
    ['claude-3-haiku', 'Claude Haiku 3'],
    ['claude-opus-5', 'Claude Opus 5'],
    ['claude-sonnet-5-5', 'Claude Sonnet 5.5'],
    ['claude-opus-5-high', 'Claude Opus 5 High'],
    ['claude-haiku-4-5-20251001', 'Claude Haiku 4.5'],
    ['anthropic/claude-sonnet-4-5[1m]', 'Claude Sonnet 4.5 (1M context)'],
    ['us.anthropic.claude-sonnet-4-5-20250929-v1:0', 'Claude Sonnet 4.5'],
    ['eu.anthropic.claude-3-5-sonnet-20241022-v2:0', 'Claude Sonnet 3.5'],
    ['bedrock/anthropic.claude-3-5-haiku-20241022-v1:0', 'Claude Haiku 3.5'],
    ['openrouter/anthropic/claude-opus-4-1', 'Claude Opus 4.1'],
    ['vertex_ai/claude-sonnet-4-5@20250929', 'Claude Sonnet 4.5'],
    ['vertex_ai/claude-sonnet-4-5@latest', 'Claude Sonnet 4.5'],
    ['CLAUDE-OPUS-5', 'Claude Opus 5'],
    // OpenAI
    ['openai/gpt-5.1-codex', 'GPT-5.1 Codex'],
    ['gpt-5-codex', 'GPT-5 Codex'],
    ['gpt-5', 'GPT-5'],
    ['gpt-5-mini', 'GPT-5 mini'],
    ['gpt-5-nano', 'GPT-5 nano'],
    ['gpt-4o-mini', 'GPT-4o mini'],
    ['gpt-4o-2024-08-06', 'GPT-4o'],
    ['gpt-6-sol', 'GPT-6 Sol'],
    ['company_gateway_prod.services.gpt_terra_latest', 'GPT Terra (Latest)'],
    ['company_gateway_prod.services.anthropic_opus_latest', 'Claude Opus (Latest)'],
    ['company_gateway_prod.services.claude_sonnet_latest', 'Claude Sonnet (Latest)'],
    ['company_gateway_prod.services.grok_4_fast', 'Grok 4 Fast'],
    ['company_gateway_prod.services.grok_latest', 'Grok (Latest)'],
    ['company_gateway_prod.services.gemini_2_5_flash_latest', 'Gemini 2.5 Flash (Latest)'],
    ['company_gateway_prod.services.deepseek_r1_latest', 'DeepSeek R1 (Latest)'],
    ['company_gateway_prod.services.anything_else_latest', 'Anything Else (Latest)'],
    ['company_gateway_prod.services.nova', 'Nova'],
    ['company_gateway_prod.services.FooAI-3.5-fast-latest', 'FooAI 3.5 Fast (Latest)'],
    ['company_gateway_prod.services.test_30b_chat', 'Test 30B Chat'],
    ['company_gateway_prod.services.acme_42_turbo', 'Acme 42 Turbo'],
    ['company_gateway_prod.services.anthropic_claude_sonnet_latest', 'Claude Sonnet (Latest)'],
    ['company_gateway_prod.services.claude_opus_5_6_latest', 'Claude Opus 5.6 (Latest)'],
    ['system.ai.gpt-6-1-terra', 'GPT-6.1 Terra'],
    ['catalog.schema.claude-sonnet-5-6', 'Claude Sonnet 5.6'],
    ['databricks-claude-sonnet-5-6', 'Claude Sonnet 5.6'],
    ['databricks-gpt-6-1-sol', 'GPT-6.1 Sol'],
    ['gpt-5.6-terra', 'GPT-5.6 Terra'],
    ['azure/gpt-4.1', 'GPT-4.1'],
    ['o3-mini', 'o3 mini'],
    ['o3', 'o3'],
    ['chatgpt-4o-latest', 'ChatGPT-4o Latest'],
    // Gemini and others
    ['gemini-2.5-flash-lite', 'Gemini 2.5 Flash Lite'],
    ['vertex_ai/gemini-2.5-flash', 'Gemini 2.5 Flash'],
    ['gemini-3.5-flash-lite', 'Gemini 3.5 Flash Lite'],
    ['meta.llama3-1-70b-instruct-v1:0', 'Llama 3.1 70B Instruct'],
    ['llama-3.1-8b-instruct', 'Llama 3.1 8B Instruct'],
    ['mistral-large-latest', 'Mistral Large Latest'],
    ['deepseek-r1', 'DeepSeek R1'],
    ['qwen3-coder', 'Qwen 3 Coder'],
    ['qwen2.5-72b-instruct', 'Qwen 2.5 72B Instruct'],
    ['grok-4-fast', 'Grok 4 Fast']
  ]
  it.each(table)('%s -> %s', (id, label) => {
    expect(friendlyModelName(id)).toBe(label)
  })

  it.each(['team-fast', 'system.ai.team-fast', 'databricks-team-fast', 'qwen38', 'muse-spark-1.3', 'us.vendor.model-1.2', 'vendor/model_name', 'opus', 'claude', 'claude-unknown-5', 'gpt-oss-120b', 'mistral-large-2411', 'gemini-2.0-flash-001', 'my_model:v2', 'a b'])(
    'passes %s through unchanged',
    (id) => {
      expect(friendlyModelName(id)).toBe(id)
    }
  )

  it('handles empty, whitespace, long and odd input without throwing', () => {
    expect(friendlyModelName('')).toBe('')
    expect(friendlyModelName('   ')).toBe('')
    expect(friendlyModelName('  team-fast  ')).toBe('team-fast')
    expect(friendlyModelName('x'.repeat(500))).toHaveLength(200)
    expect(friendlyModelName('claude-opus-5-' + 'a'.repeat(300)).length).toBeLessThanOrEqual(200)
    for (const odd of ['/', '//', '[1m]', '@', ':0', '-', 'claude-', 'claude--opus', 'gpt-', '\u0000', '<b>x</b>', 'o', 'us.', '😀-model']) {
      expect(() => friendlyModelName(odd)).not.toThrow()
      expect(typeof friendlyModelName(odd)).toBe('string')
    }
    expect(friendlyModelName(undefined as unknown as string)).toBe('')
  })
})
