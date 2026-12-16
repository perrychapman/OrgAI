import type { ReactElement } from 'react'
import type { ToolName } from '@shared/types'
import { TOOL_CATALOG, TOOL_HINTS } from '@shared/types'
import { Chip } from '../ui/Chip'
import { Switch } from '../ui/Switch'
import { NoRepeat } from './NoRepeat'
import { groupState, resolveGroups, toggleGroup, type ToolGroup } from '../../lib/toolGroups'

/** The words for a group's switch: its label, plus "some on" while only some of its tools are on. Pure. */
export function groupSwitchLabel(group: Pick<ToolGroup, 'label'>, state: 'on' | 'off' | 'mixed'): string {
  return state === 'mixed' ? `${group.label}, some on` : group.label
}

function GroupRow({ group, tools, onChange }: { group: ToolGroup; tools: readonly string[]; onChange: (next: string[]) => void }): ReactElement {
  const state = groupState(group, tools)
  const hintId = `role-tool-group-hint-${group.id}`
  return (
    <li className="role-trow" data-state={state}>
      <span className="role-trow-text">
        <span className="role-trow-label">
          {group.label}
          {/* "Changes things": text, never colour alone (SPEC 13.2). */}
          {group.elevated && <Chip as="span" tone="warn-small">Changes things</Chip>}
          {state === 'mixed' && <span className="role-some-on">Some on</span>}
        </span>
        <span className="ui-hint" id={hintId}>
          {group.description} <span className="mono">{group.members.join(', ')}</span>
        </span>
      </span>
      <NoRepeat>
        <Switch checked={state === 'on'} onChange={() => onChange(toggleGroup(group, tools))} label={groupSwitchLabel(group, state)} describedBy={hintId} testId={`role-tool-group-${group.id}`} />
      </NoRepeat>
    </li>
  )
}

/**
 * What the role may do (Access tab): one switch per plain-language group (Read files, Change files, Run commands, Browse
 * the web, Plan and message, and Other tools when the role has tools outside every group). A group with only some of its
 * tools on reads "Some on"; pressing it follows `toggleGroup`. `individual` shows one switch per tool under the groups.
 */
export default function RoleToolGroups({ tools, onChange, individual }: { tools: readonly string[]; onChange: (tools: string[]) => void; individual: boolean }): ReactElement {
  const groups = resolveGroups(TOOL_CATALOG, tools)
  const toggleTool = (t: ToolName): void => onChange(tools.includes(t) ? tools.filter((x) => x !== t) : [...tools, t])
  return (
    <div className="role-tool-groups" data-testid="role-tools-grid">
      <ul className="role-rows" aria-label="Tool groups">
        {groups.filter((g) => g.members.length > 0).map((g) => (
          <GroupRow key={g.id} group={g} tools={tools} onChange={onChange} />
        ))}
      </ul>
      {individual && (
        <ul className="role-rows role-tools-each" aria-label="Individual tools" data-testid="role-tools-individual">
          {TOOL_CATALOG.map((t) => (
            <li key={t} className="role-trow is-tight">
              <span className="role-trow-text">
                <span className="role-trow-label mono" title={TOOL_HINTS[t]}>
                  {t}
                </span>
              </span>
              <NoRepeat>
                <Switch checked={tools.includes(t)} onChange={() => toggleTool(t)} label={t} title={TOOL_HINTS[t]} testId={`role-tool-${t}`} />
              </NoRepeat>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
