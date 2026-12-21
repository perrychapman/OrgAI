// IDs are stable across user profiles. The model accepts only this stock set.
export const STUDIO_SPEAKERS = [
  { id: 400, name: 'Aiden · American' },
  { id: 401, name: 'Ryan · American' },
  { id: 402, name: 'Sohee · English' },
  { id: 403, name: 'Vivian · English' }
] as const

export function studioVoice(speaker: number): boolean {
  return STUDIO_SPEAKERS.some(s => s.id === speaker)
}
