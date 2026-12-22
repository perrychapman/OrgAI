// Fixed, local clarification questions only. No recorded speech, transcripts,
// project data or provider output belongs in the prepared audio library.
export const VOICE_CUES = {
  clipped: 'I missed the beginning. Could you say that again?',
  echo: 'Sorry, we talked over each other. Could you say that again?',
  repeat: 'I missed that. Could you repeat the whole request?',
  entire: 'Could you repeat the whole request for me?'
} as const

// Prepared with the same fixed profiles used for live speech. Never match dynamic run answers.
export const STUDIO_LINES = {
  listen: 'Sure. I’m listening.',
  done: 'No problem.',
  warming: 'I’ve got that. Give me a moment to get set up. You can keep talking.',
  welcome: 'I’m here. What should we work on?',
  returning: 'I’m here. What would you like to know?',
  address: 'I’m here. Start each request with my name, then tell me what you need.',
  preview: 'I found it. The build passed, but one test is still failing. Want me to show you which one?'
} as const
