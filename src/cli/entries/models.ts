/** `orgai models` (cli-spec 6.3, Wave 5). Pure data. */
import type { CommandEntry } from '../commandTable'

export const ENTRY: CommandEntry = {
  name: 'models',
  summary: 'Models and prices',
  usage: 'models <list|resolve|refresh|prices [set|unset <model>]|remap> [options]',
  subcommands: ['list', 'resolve', 'refresh', 'prices', 'remap'],
  flags: [
    { name: 'connection', takesValue: true, summary: 'list, refresh, prices: anthropic, openai, litellm or a named proxy ID (see connections list)' },
    { name: 'input', takesValue: true, summary: 'prices set: USD per million input tokens' },
    { name: 'output', takesValue: true, summary: 'prices set: USD per million output tokens' },
    { name: 'cache-read', takesValue: true, summary: 'prices set: USD per million cache-read tokens' },
    { name: 'cache-write', takesValue: true, summary: 'prices set: USD per million cache-write tokens' },
    { name: 'model', takesValue: true, summary: 'prices: only this model id' },
    { name: 'to', takesValue: true, summary: 'remap: move to anthropic, openai, litellm or a named proxy ID' },
    { name: 'apply', takesValue: false, summary: 'remap: save the changes (asks first)' },
    { name: 'yes', short: 'y', takesValue: false, summary: 'remap --apply: do not ask for confirmation' }
  ],
  available: true
}
