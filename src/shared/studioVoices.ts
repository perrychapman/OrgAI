// Stable IDs are never reassigned to a different speaker. Each host advertises
// just one set of six. Older saved IDs are resolved once at session start.
export const STUDIO_SPEAKERS = [
  { id: 404, name: 'Jasper', character: 'Low, warm and measured' },
  { id: 405, name: 'Celia', character: 'Clear, confident and direct' },
  { id: 400, name: 'Aiden', character: 'Bright and conversational' },
  { id: 402, name: 'Sohee', character: 'Soft and thoughtful' },
  { id: 407, name: 'Arthur', character: 'Deep and unhurried' },
  { id: 406, name: 'Eva', character: 'Lively and friendly' }
] as const

export function studioVoice(speaker: number): boolean {
  return STUDIO_SPEAKERS.some(s => s.id === speaker)
}

export function voiceChoices(installed: { id: number; name: string }[], studio: boolean) {
  if (studio) return STUDIO_SPEAKERS.map(({ id, name }) => ({ id, name }))
  if (installed.length <= 6) return installed
  const current = installed.filter(s => s.id >= 300)
  if (current.length >= 6) return current.slice(0, 6)
  // Keep the legacy development models usable without advertising a second gallery.
  const preferences = [110, 9, 0, 3, 6, 7, 8]
  const preferred = preferences.flatMap(id => installed.filter(s => s.id === id))
  return [...new Set([...current, ...preferred, ...installed])].slice(0, 6)
}
