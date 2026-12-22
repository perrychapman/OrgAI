import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from 'react'
import { Check, ChevronLeft, CircleAlert, Network, X } from 'lucide-react'
import { agentLabel } from '../../lib/agentTree'
import { isWorkingAgent, nodeActivity } from '../../lib/agentActivity'
import { initials } from '../../lib/layout'
import { useAppStore } from '../../store/useAppStore'
import { useReducedMotion } from '../../lib/canvas'
import { IconButton } from '../ui/IconButton'
import { agentWord, voiceTree, wirePath } from './voiceTree'
import { VoiceOrb } from './VoiceOrb'
import type { VoicePhase } from './voiceRun'
import type { VoiceMeters } from './voiceSignal'
import '../../styles/voice-network.css'

/** A local inspector, independent of the run's selected agent. Looking at a report
 * never moves the turn's recipient or switches away from the lead's transcript. */
export function VoiceNetwork({ runId, lead, phase, meters, still, speaker }: {
  runId: string; lead: string; speaker?: string; phase: VoicePhase; meters: VoiceMeters; still: boolean
}): ReactElement {
  const source = useAppStore(s => s.runs[runId]?.agents)
  const agents = useMemo(() => Object.values(source ?? {}), [source])
  const root = agents.find(a => a.id === 'root') ?? agents.find(a => a.parentId === null)
  const rootId = root?.id ?? 'root'
  const reports = useMemo(() => agents.filter(a => a.id !== rootId), [agents, rootId])
  const working = reports.filter(a => isWorkingAgent(a.state)).length
  const stage = useRef<HTMLDivElement>(null)
  const back = useRef<HTMLButtonElement | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [inspect, setInspect] = useState<string | null>(null)
  const [roster, setRoster] = useState(false)
  const reduced = useReducedMotion()
  const freeze = still || reduced
  useLayoutEffect(() => {
    const node = stage.current
    if (!node) return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setSize({ width: Math.round(width), height: Math.round(height) })
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const { width, height } = size
  const { center, radius, branches, compact, hidden } = useMemo(
    () => voiceTree(agents, rootId, width, height), [agents, rootId, width, height])
  const selected = agents.find(a => a.id === inspect)
  const label = root?.name || lead
  const labelState = phase === 'speaking' ? 'Replying' : phase === 'clarifying' || (root?.state === 'idle' && phase === 'listening') ? 'Listening'
    : root && agentWord[root.state]
  const names = useMemo(() => {
    const counts = new Map<string, number>()
    for (const a of reports) counts.set(a.name, (counts.get(a.name) ?? 0) + 1)
    return counts
  }, [reports])
  const showList = roster || !!selected
  const close = () => {
    setInspect(null)
    setRoster(false)
    if (back.current?.isConnected) back.current.focus({ preventScroll: true })
  }
  useLayoutEffect(() => {
    if (showList) stage.current?.querySelector<HTMLElement>('[data-voice-details] button')?.focus({ preventScroll: true })
  }, [showList, inspect])
  return (
    <div className="voice-art" ref={stage} data-branches={!!reports.length || undefined}
      onKeyDown={e => { if (showList && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() } }}
      data-motion={freeze ? 'off' : 'on'} data-small={compact || undefined} data-testid="jarvis-network">
      {width > 0 && height > 0 && <>
        <svg aria-hidden="true" className="jarvis-wires" viewBox={'0 0 ' + width + ' ' + height}>
          {branches.map(branch => {
            const origin = branch.from === rootId ? center : branches.find(a => a.id === branch.from)
            const agent = source?.[branch.id]
            if (!origin || !agent) return null
            const d = wirePath(origin, branch, radius, branch.from === rootId, compact, center)
            return <g key={branch.id} data-from={branch.from} data-to={branch.id} data-state={agent.state}>
              <path d={d} className="jarvis-wire-halo" />
              <path d={d} pathLength="100" className="jarvis-wire" />
              {!freeze && isWorkingAgent(agent.state) && <path d={d} pathLength="100" className="jarvis-signal" />}
            </g>
          })}
        </svg>
        <div className="jarvis-core" data-testid="jarvis-orchestrator" aria-label={label + (labelState ? ', ' + labelState : '')}
          style={{ left: center.x, top: center.y, height: radius * 2.19, width: reports.length ? radius * 2.28 : width }}>
          <VoiceOrb speaker={speaker} meters={meters} phase={phase} still={freeze} working={!!root && isWorkingAgent(root.state)} />
          <div className="jarvis-lead-label">
            <b>{label}</b>
            {labelState && <span>{labelState}</span>}
          </div>
        </div>
        {branches.map(branch => {
          const agent = source?.[branch.id]
          if (!agent) return null
          const handle = agentLabel(agent)
          const name = (names.get(agent.name) ?? 0) > 1 ? handle : agent.name || handle
          const parent = agents.find(a => a.id === branch.from)
          const sentence = [name, name !== handle && handle, agentWord[agent.state], parent && 'Reports to ' + parent.name].filter(Boolean).join(' · ')
          return <button key={agent.id} type="button" className="jarvis-satellite" data-state={agent.state}
            data-agent-id={agent.id} data-testid="jarvis-agent" title={sentence} aria-label={sentence}
            aria-expanded={inspect === agent.id} style={{ left: branch.x, top: branch.y, width: branch.width } as CSSProperties}
            onClick={event => { back.current = event.currentTarget; setInspect(agent.id) }}>
            <span className="jarvis-sphere" aria-hidden="true">
              {initials(name)}
              {agent.state === 'done' && <Check size={14} />}
              {(agent.state === 'error' || agent.state === 'waiting') && <CircleAlert size={14} />}
            </span>
            <span className="jarvis-name">{name}</span>
            <span className="jarvis-state">{agentWord[agent.state]}</span>
          </button>
        })}
      </>}
      {reports.length > 0 && <button className="jarvis-roster" type="button" data-testid="jarvis-roster"
        onClick={event => { back.current = event.currentTarget; setRoster(true) }} aria-expanded={roster}>
        <Network size={14} aria-hidden="true" />
        {hidden ? branches.length + ' of ' : ''}{reports.length} {reports.length === 1 ? 'subagent' : 'subagents'}{!hidden && working ? ' · ' + working + ' active' : ''}
      </button>}
      {showList && <div className="jarvis-detail" data-voice-details="" role="region" aria-label="Team activity">
        <div className="jarvis-detail-top">
          {roster && selected && <IconButton icon={ChevronLeft} label="All agents" onClick={() => setInspect(null)} />}
          <strong>{selected ? selected.name || agentLabel(selected) : 'Team activity'}</strong>
          <IconButton icon={X} label="Close agent details" onClick={close} testId="jarvis-detail-close" />
        </div>
        {selected ? <>
          <span>{agentWord[selected.state]}{selected.parentId && source?.[selected.parentId] ? ' · Reports to ' + source[selected.parentId].name : ''}</span>
          {selected.name !== agentLabel(selected) && <div>{agentLabel(selected)}</div>}
          <p>{(selected.result || nodeActivity(selected, { isRoot: false }) || agentWord[selected.state]).slice(0, 1400)}</p>
          <small>You’re still talking to {label}.</small>
        </> : reports.map(a => <button className="jarvis-row" key={a.id} type="button"
          onClick={() => setInspect(a.id)}><span>{a.name}{a.name !== agentLabel(a) ? ' · ' + agentLabel(a) : ''}</span><span>{agentWord[a.state]}</span></button>)}
      </div>}
    </div>
  )
}
