import { useMemo, useRef, useState, type ReactElement } from 'react'
import type { VoiceState } from '@shared/types'
import { Square, Volume2 } from 'lucide-react'
import { useFrameAnnounce } from '../layout/frameAnnounce'
import { Markdown } from '../Markdown'
import { IconButton } from '../ui/IconButton'
import { readVoice, voicePreferences } from './voicePlayback'
import { discardVoice, useVoiceActivity, useVoiceOwner } from './voiceSession'

export function ReadAloud({ text, projectId, state, onSetup }: {
  text: string
  projectId?: string
  state: VoiceState
  onSetup: () => void
}): ReactElement {
  const owner = useMemo(() => ({}), [])
  const row = useRef<HTMLDivElement>(null)
  const message = useRef<HTMLDivElement>(null)
  const activity = useVoiceActivity(owner)
  const reading = activity === 'own'
  const [error, setError] = useState('')
  const announce = useFrameAnnounce()
  useVoiceOwner(owner, reading, row)

  return (
    <div className="voice-reply" ref={row} data-active={reading || undefined} onKeyDown={event => {
      if (event.repeat && event.key === 'Enter' && event.target instanceof HTMLElement && event.target.dataset.testid === 'voice-read-aloud') {
        event.preventDefault()
      }
    }}>
      <IconButton icon={reading ? Square : Volume2} label={reading ? 'Stop reading' : 'Read aloud'}
        size="sm" testId="voice-read-aloud" inert={state.phase === 'ready' && activity === 'busy'}
        onClick={() => {
          if (reading) discardVoice(owner)
          else if (state.phase !== 'ready' || !state.speakers.length) onSetup()
          else {
            setError('')
            void readVoice(owner, message.current?.innerText ?? '', voicePreferences(state.speakers), failure => {
              setError(failure)
              announce?.(failure)
            })
          }
        }}
      />
      <div className="voice-reply-message" ref={message}>
        <Markdown copyCode text={text} mediaProject={projectId} />
      </div>
      {!announce && <span className="sr-only" role="status">{error}</span>}
      {error && <p className="voice-reply-error">{error}</p>}
    </div>
  )
}
