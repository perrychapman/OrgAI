// Stable IDs are never reassigned to a different speaker. Each host advertises
// just one set of six. Older saved IDs are resolved once at session start.
export const STUDIO_SPEAKERS = [
  { id: 404, name: 'Jasper', gender: 'Male', accent: 'American', character: 'Low and measured' },
  { id: 400, name: 'Aiden', gender: 'Male', accent: 'American', character: 'Bright and conversational' },
  { id: 408, name: 'Daniel', gender: 'Male', accent: 'British', character: 'Warm and composed' },
  { id: 406, name: 'Eva', gender: 'Female', accent: 'American', character: 'Lively and friendly' },
  { id: 402, name: 'Sohee', gender: 'Female', accent: 'American', character: 'Soft and thoughtful' },
  { id: 409, name: 'Isabella', gender: 'Female', accent: 'British', character: 'Clear and relaxed' }
] as const

export const NEURAL_SPEAKERS = [
  { id: 324, name: 'Daniel', gender: 'Male', accent: 'British' },
  { id: 316, name: 'Michael', gender: 'Male', accent: 'American' },
  { id: 318, name: 'Puck', gender: 'Male', accent: 'American' },
  { id: 303, name: 'Heart', gender: 'Female', accent: 'American' },
  { id: 302, name: 'Bella', gender: 'Female', accent: 'American' },
  { id: 322, name: 'Isabella', gender: 'Female', accent: 'British' }
] as const

export function studioVoice(speaker: number): boolean {
  return STUDIO_SPEAKERS.some(s => s.id === speaker)
}

export function voiceChoices(installed: { id: number; name: string }[], studio: boolean) {
  if (studio) return STUDIO_SPEAKERS.map(({ id, name }) => ({ id, name }))
  const available = NEURAL_SPEAKERS.flatMap(({ id }) => installed.filter(s => s.id === id))
  if (available.length === NEURAL_SPEAKERS.length) return available
  if (installed.length <= 6) return installed
  // Keep the legacy development models usable without advertising a second gallery.
  const preferences = [110, 9, 0, 3, 6, 7, 8]
  const preferred = preferences.flatMap(id => installed.filter(s => s.id === id))
  return [...new Set([...available, ...preferred, ...installed])].slice(0, 6)
}
