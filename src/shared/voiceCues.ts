// Fixed, local clarification questions only. No recorded speech, transcripts,
// project data or provider output belongs in the prepared audio library.
export const VOICE_CUES = {
  clipped: 'I missed the beginning. Could you say that again?',
  echo: 'Sorry, we talked over each other. Could you say that again?',
  repeat: 'I missed that. Could you repeat the whole request?',
  entire: 'Could you repeat the whole request for me?'
} as const

// These short, fixed prompts are available before either local voice model
// is ready. Never cache speech, run text or a custom preview.
export const VOICE_INTROS = {
  welcome: 'I’m here. What should we work on?',
  returning: 'I’m here. What would you like to know?',
  address: 'I’m here. Start each request with my name, then tell me what you need.',
  preview: 'I found it. The build passed, but one test is still failing. Want me to show you which one?'
} as const

// Never read card contents, commands or proposed answers out loud.
export const VOICE_DECISIONS = {
  approval: 'I need your approval. Please check the card.',
  question: 'I have a question for you. Please check the card.'
} as const

// Studio prompts use the same fixed profiles as live speech.
export const STUDIO_LINES = {
  ...VOICE_INTROS,
  ...VOICE_DECISIONS,
  listen: 'Sure. I’m listening.',
  done: 'No problem.',
  warming: 'Got it. Give me a moment.',
  pending: 'Your request is in. I’m waiting for the first update.',
  finishing: 'I’ve got a reply. I’ll read it to you in a moment.',
  affirm: 'I’ll keep you posted.',
  focus: 'Okay, I’ll save the updates for when you ask.',
  noReply: 'I don’t have a reply to repeat yet.',
  long: 'I found the problem. Your changes were saved, but the app was still showing you an older copy. I’ve refreshed it, and the new version is there now.\n\nThere’s one thing I’d like to double-check before we move on. If you open the same file on your phone, you should see the same changes there, too. I’ll check that while we talk.\n\nOkay, that’s done. Both copies match. Would you like to go through the changes together, or should we leave it there?'
} as const
