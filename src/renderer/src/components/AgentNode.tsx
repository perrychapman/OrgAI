import type { CSSProperties, ReactElement } from 'react'
import { memo, useEffect, useState } from 'react'
import { Check, TriangleAlert } from 'lucide-react'
import { Handle, type Position, type Node, type NodeProps } from '@xyflow/react'
import { SIDES, msgHandleId } from '../lib/canvasShapes'
import { agentLabel, splitLabelTail } from '../lib/agentTree'
import { specialistAttempt, specialistLabel } from '../lib/sessionSpecialists'
import { handlesFor, stationGeometry, stationHandleStyle, useCanvasOptions, useHandleRefresh } from '../lib/canvas'
import type { AgentInstance } from '@shared/types'
import { formatElapsed, formatTokens, initials } from '../lib/layout'
import { agentNoResult, isWorkingAgent, nodeActivity, worktreeLabel } from '../lib/agentActivity'
import { agentCostInput, costView } from '../lib/cost'
import { Cost } from './ui/Cost'
import { Icon } from './ui/Icon'
import { Badge } from './ui/Badge'
import { DELEGATION_BADGE_LABEL, delegationBadges, type DelegationBadgeKind } from '@shared/delegationView'
import { activeRun, useAppStore } from '../store/useAppStore'
import { connectionTag, connectionTagTitle } from '../lib/roleConnection'
import { agentStaffingView, assignmentOf } from '../lib/runStaffing'
import { modelLabel } from '../lib/assistantModels'
import { ActivityIcon } from './ui/ActivityIcon'
import { Status, StatusDot, STATUS_WORDS, type StatusState } from './ui/Status'
import { kindIcon } from '../lib/liveStream'
import { stoppedAtLimit } from '../lib/runHold'

/**
 * `arrived`: new since the canvas was shown (pops in once). `breathe`: its phase slot when it is one of the first 12 working
 * nodes. `needs`: a decision of this agent waits on the user. `volume`: the many-agents layout's compact forms (Live.md N5):
 * 'root' and 'lead' are small cards with a tally, 'report' is one row in its lead's column (its line enters at the left).
 */
export type AgentFlowNode = Node<
  { agent: AgentInstance; color: string; isRoot: boolean; arrived?: boolean; breathe?: number; needs?: boolean; volume?: 'root' | 'lead' | 'report'; tally?: string },
  'agent'
>


/** A label that clips in the middle: the head takes the ellipsis, the last characters stay (see splitLabelTail). */
function ClippedLabel({ label }: { label: string }): ReactElement {
  const { head, tail } = splitLabelTail(label)
  if (!tail) return <>{label}</>
  return (
    <span className="clip-label">
      <span className="clip-head">{head}</span>
      <span className="clip-tail">{tail}</span>
    </span>
  )
}

/**
 * Hidden message handles on all four sides (ids `msg-out-top` ... `msg-in-left`, see msgHandleId): LiveRunView picks the
 * side of each end that faces the other node (messageSides), so a message never runs behind the bodies it joins.
 */
export function MessageHandles({ hs }: { hs: (side: string) => { style?: CSSProperties } }): ReactElement {
  return (
    <>
      {SIDES.map((side) => (
        <Handle key={`out-${side}`} id={msgHandleId('out', side)} type="source" position={side as Position} className="msg-handle" isConnectable={false} {...hs(side)} />
      ))}
      {SIDES.map((side) => (
        <Handle key={`in-${side}`} id={msgHandleId('in', side)} type="target" position={side as Position} className="msg-handle" isConnectable={false} {...hs(side)} />
      ))}
    </>
  )
}

const DELEGATION_BADGE_TEST_ID: Record<DelegationBadgeKind, string> = {
  failed: 'agent-badge-delegation-failed',
  corrected: 'agent-badge-delegation-corrected',
  native: 'agent-badge-native-agents'
}

function AgentNodeView({ id, data, selected }: NodeProps<AgentFlowNode>): ReactElement {
  const { agent, color, isRoot, arrived, breathe, needs, volume, tally } = data
  const [, tick] = useState(0)
  const live = !agent.endedAt

  useEffect(() => {
    if (!live) return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [live])

  // While the agent streams text, its first words stand in for the activity line.
  const partial = useAppStore((s) => activeRun(s)?.partial[agent.id])
  const streaming = partial !== undefined
  // A provider tag only when this agent runs on another connection than its run (set by main on every agent).
  const runConnection = useAppStore((s) => activeRun(s)?.summary.connection)
  // The model as people read it (catalog label of the agent's connection, else its friendly name); the exact id is the title.
  const modelCatalog = useAppStore((s) => s.models[agent.connection ?? runConnection ?? 'anthropic'])
  const shortModel = agent.model ? modelLabel(agent.model, modelCatalog) : ''
  const modelTip = agent.model && shortModel !== agent.model ? agent.model : undefined
  const onTag = connectionTag(agent.connection, runConnection)
  const onTitle = onTag && agent.connection && runConnection ? connectionTagTitle(agent.connection, runConnection, 'run') : (onTag ?? undefined)
  // Resolved tier and effort from the run's newest assignment for this agent; nothing for the orchestrator or older runs.
  const assignment = useAppStore((s) => assignmentOf(activeRun(s)?.staffing, agent.id))
  const specialist = useAppStore(s => activeRun(s)?.sessionLoop?.specialists.find(item => item.agentId === agent.id || item.workers?.includes(agent.id)))
  const staffing = agentStaffingView(assignment)
  const costInput = agentCostInput(agent)
  const hasCost = !costView(costInput).empty
  // Ended without result text: its tokens bought nothing. A quiet dim and a tooltip, no badge.
  // The root is the orchestrator: it speaks the answer, so it is never flagged.
  const noResult = agentNoResult(agent, isRoot)
  // An idle run is not a pending decision: the root waits for a reply, "Waiting for you" is for a card (lib/agentActivity.ts).
  // A run stopped at a spending limit (a budget or spend-limit hold on an ended session) ends its agent in 'error' with the
  // provider's raw words ("max budget usd"). The card says what happened: Stopped at its spending limit (walk M4).
  const limitStop = useAppStore((s) => stoppedAtLimit(activeRun(s)?.summary))
  const atLimit = limitStop && agent.state === 'error'
  const activity = streaming ? partial.replace(/\s+/g, ' ').trim().slice(0, 80) || 'Writing…' : atLimit ? 'Stopped at its spending limit' : nodeActivity(agent, { isRoot })

  const { layout, nodeStyle } = useCanvasOptions()
  useHandleRefresh(id, layout, nodeStyle)
  const sides = handlesFor(layout)
  const station = nodeStyle === 'station'
  const hex = nodeStyle === 'hex'
  // Every style but the card moves its details into the tooltip and the sr-only line.
  const compact = nodeStyle !== 'card'
  const geo = stationGeometry(layout)
  // Station handles sit on the circle's edge (flow.css centres them on the inline left / top).
  const hs = (side: string): { style?: CSSProperties } => (station ? { style: stationHandleStyle(geo, side as `${Position}`) } : {})
  const badges = (
    <>
      {agent.state === 'done' && <div className="badge">
          <Icon icon={Check} size="xs" label="Finished" />
        </div>}
      {agent.state === 'error' && <div className="badge">
          <Icon icon={TriangleAlert} size="xs" label={atLimit ? 'Stopped' : 'Failed'} />
        </div>}
    </>
  )
  const delegationKinds = delegationBadges(agent.delegation)
  const tokensText = `${formatTokens(agent.inputTokens + agent.outputTokens)} tok`
  const tail = hasCost ? costView(costInput).text : formatElapsed(agent.startedAt, agent.endedAt)
  const worktreeText = agent.worktree
    ? worktreeLabel(agent.worktree) + (agent.worktree.changedFiles?.length ? ` · ${agent.worktree.changedFiles.length} file${agent.worktree.changedFiles.length === 1 ? '' : 's'}` : '')
    : ''
  // Name tags, stations and hexes show the agent's label (its handle, as the card names it; else the role name) so
  // three "Implementer" agents read apart. The tooltip leads with it, then the role name as a caption.
  const label = specialist ? specialistLabel(specialist, agent.id) : agentLabel(agent)
  const compactTip = [
    label,
    label === agent.name ? '' : agent.name,
    [agent.handle ? '' : agent.roleSlug, shortModel, modelTip ? `(${modelTip})` : ''].filter(Boolean).join(' · '),
    activity,
    staffing ? `${staffing.label}: ${staffing.reason}` : '',
    worktreeText,
    delegationKinds.map((k) => DELEGATION_BADGE_LABEL[k]).join(', '),
    onTitle ?? '',
    `${tokensText} · ${tail}`
  ]
    .filter(Boolean)
    .join('\n')

  // The card (Live.md 3.5, orgai.css .og-node): mark, name, model, the status word, the activity line with its kind icon, the
  // running bar (only on the first 12 working cards), then tokens and time. The many-agents forms (N5) are one or two lines.
  const working = streaming || isWorkingAgent(agent.state)
  const statusState: StatusState = needs ? 'needs' : agent.state === 'error' ? (atLimit ? 'stopped' : 'failed') : agent.state === 'done' ? 'done' : working ? 'working' : 'idle'
  const actKind = kindIcon(agent.activityKind)
  // Keep the distinguishing number visible when sibling handles share a long prefix.
  const numbered = agent.handle?.match(/^(.+)(-\d+)$/)
  const actText = needs && !streaming ? `Asked: ${activity.replace(/^Needs approval:\s*/i, '')}` : agent.state === 'done' && agent.activity ? `Last: ${activity}` : activity
  const cardBody = (
    <>
      <span className="node-mark" aria-hidden="true">{initials(agent.name)}</span>
      <span className="node-name" title={agent.name}>
        {agent.name}
      </span>
      <span className="node-model">
        <span title={agent.handle ? `Handle ${agent.handle} (role ${agent.roleSlug})` : undefined}>
          {specialist ? specialistAttempt(specialist, agent.id) ?? specialist.role :
            numbered ? <><span className="node-handle-prefix">{numbered[1]}</span>{numbered[2]}</> : agent.handle ?? agent.roleSlug}
        </span>
        {shortModel && <span title={modelTip}> · {shortModel}</span>}
        {staffing && (
          <span className="agent-staffing-chip" data-testid="agent-staffing" title={`${staffing.reason}\nModel: ${staffing.model}`}>
            {staffing.label}
          </span>
        )}
        {onTag && (
          <span className="agent-connection" data-testid="agent-connection" data-connection={agent.connection} title={onTitle}>
            {onTag}
          </span>
        )}
      </span>
      <span className="node-status">
        <Status state={statusState} />
      </span>
      <span className="node-act" title={actText}>
        <ActivityIcon kind={actKind} bare />
        <span className="node-act-text">{actText}</span>
      </span>
      <span className={`node-pulse${working && breathe !== undefined ? ' is-on motion-sheen' : ''}`} aria-hidden="true" />
      {delegationKinds.length > 0 && (
        <span className="node-badges">
          {delegationKinds.map((k) => (
            <Badge key={k} tone={k === 'failed' ? 'danger' : k === 'corrected' ? 'info' : 'attention'} testId={DELEGATION_BADGE_TEST_ID[k]}>
              {DELEGATION_BADGE_LABEL[k]}
            </Badge>
          ))}
        </span>
      )}
      {agent.worktree && (
        <span className={`worktree wt-${agent.worktree.status}`} title={`${agent.worktree.branch} · ${agent.worktree.path}`}>
          {worktreeText}
        </span>
      )}
      <span className="node-foot">
        <span>
          {tokensText}
          {hasCost && (
            <>
              {' · '}
              <Cost value={costInput} labelled />
            </>
          )}
        </span>
        <span>{formatElapsed(agent.startedAt, agent.endedAt)}</span>
      </span>
    </>
  )
  // Many agents (N5): the lead agent and each lead are a small card with a tally; a report is one row.
  const volumeBody = (
    <>
      <span className="node-mark" aria-hidden="true">{initials(agent.name)}</span>
      <span className="node-name" title={agent.name}>
        {label}
      </span>
      <StatusDot state={statusState} label={STATUS_WORDS[statusState]} />
      <span className="node-act" title={volume === 'report' ? actText : (tally ?? actText)}>
        {volume === 'report' ? (agent.state === 'done' ? '' : actText) : (tally ?? actText)}
      </span>
      <span className="sr-only">{[staffing ? `${staffing.label}, ${staffing.reason}` : '', worktreeText, onTag ? `runs on ${onTag}` : '', `${tokensText}`].filter(Boolean).join(', ')}</span>
    </>
  )

  return (
    <div
      className={`agent-node state-${agent.state} ${selected ? 'selected' : ''} ${noResult ? 'no-result' : ''} ${isRoot ? 'is-root' : ''} ${arrived ? 'motion-pop' : ''}${needs ? ' is-needs' : ''}${working ? ' is-working' : ''}`}
      data-style={nodeStyle}
      data-volume={volume}
      data-label={station ? geo.label : undefined}
      data-breathe={breathe !== undefined ? '' : undefined}
      style={{ ['--role' as string]: color, ...(breathe !== undefined ? { ['--i' as string]: breathe } : {}), ...(station ? { width: geo.width, height: geo.height } : {}) }}
      title={compact ? compactTip : noResult ? 'Ended without a result: its tokens produced nothing' : undefined}
    >
      {!isRoot && <Handle type="target" position={(volume === 'report' ? 'left' : sides.target) as Position} {...hs(sides.target)} />}
      {station && (
        <>
          <div className="station" style={{ left: geo.cx - geo.r, top: geo.cy - geo.r }}>
            <div className="ring" />
            {badges}
          </div>
          <div className="station-name">
            <ClippedLabel label={label} />
          </div>
          <span className="sr-only">{[activity, staffing ? `${staffing.label}, ${staffing.reason}` : '', worktreeText, onTag ? `runs on ${onTag}` : ''].filter(Boolean).join(', ')}</span>
        </>
      )}
      {hex && (
        <>
          <div className="hex-tile" aria-hidden="true">
            <div className="hex-fill" />
          </div>
          <div className="hex-content">
            <div className="avatar-wrap">
              <div className="avatar" aria-hidden="true">{initials(agent.name)}</div>
              <div className="ring" />
              {badges}
            </div>
            <div className="hex-name">{label}</div>
            <span className="sr-only">{[activity, staffing ? `${staffing.label}, ${staffing.reason}` : '', worktreeText, onTag ? `runs on ${onTag}` : ''].filter(Boolean).join(', ')}</span>
          </div>
        </>
      )}
      {compact && !station && !hex && (
        <div className="head">
          <div className="avatar-wrap">
            <div className="avatar" aria-hidden="true">{initials(agent.name)}</div>
            <div className="ring" />
            {badges}
          </div>
          <div className="title">
            <div className="name">
              <ClippedLabel label={label} />
            </div>
            {/* The tooltip is not read by keyboard or screen-reader users: say what the card would show. */}
            <span className="sr-only">{[activity, staffing ? `${staffing.label}, ${staffing.reason}` : '', worktreeText, onTag ? `runs on ${onTag}` : ''].filter(Boolean).join(', ')}</span>
          </div>
        </div>
      )}
      {!compact && (volume ? volumeBody : cardBody)}
      {compact && delegationKinds.length > 0 && (
        <span className="sr-only">
          {delegationKinds.map((k) => (
            <span key={k} data-testid={DELEGATION_BADGE_TEST_ID[k]}>
              {DELEGATION_BADGE_LABEL[k]}.{' '}
            </span>
          ))}
        </span>
      )}
      <Handle type="source" position={sides.source as Position} {...hs(sides.source)} />
      {/* Agent-to-agent messages attach on the side facing the other node, after the reporting-line handles so those stay the defaults. */}
      <MessageHandles hs={hs} />
    </div>
  )
}

export const AgentNode = memo(AgentNodeView)
