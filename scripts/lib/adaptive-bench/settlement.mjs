// The root being idle does not mean native workers have finished. In
// particular, the Codex adapter reports native children separately from
// quiescent. Reuse the production exec predicate and specialist lifecycle.
export function followupSettlement(isWorkingReport) {
  let before
  let stable
  let held = false
  let sawNewTurn = false
  let sawUnfinished = false
  return {
    markUpdate(state) {
      if (!state?.rootIdle || !Number.isSafeInteger(state.rootTurnGen) || state.rootTurnGen < 1 ||
          before !== undefined) throw new Error('invalid-followup-boundary')
      before = state.rootTurnGen
    },
    ready(record, state, now) {
      const idle = record?.summary?.status === 'idle' && state?.rootIdle
      const busy = Object.values(record?.agents ?? {}).some(isWorkingReport)
        || !!record?.sessionLoop?.specialists?.some(s=>s.phase==='starting'||s.phase==='running')
      const current = before !== undefined && state?.rootTurnGen > before
      const priorGate = idle && state?.quiescent && state?.continuationSettled
      if (current) sawNewTurn = true
      if (priorGate && busy) sawUnfinished = true
      if (before === undefined || !current || !priorGate || busy) {
        if (priorGate && before !== undefined && (!current || busy)) held = true
        stable = undefined
        return false
      }
      // A provider can be between worker completion and delivery of its
      // report. Require a short stable interval. No extra model call.
      const signature = JSON.stringify([state.rootTurnGen,record.transcript?.length,record.plan?.updatedAt,
        record.sessionLoop?.specialists?.map(s=>[s.revision,s.phase,s.attempts])])
      if (!stable || stable.signature !== signature) {
        stable = {signature,at:now}
        return false
      }
      return now - stable.at >= 300
    },
    metrics() {
      return {settlementVersion:2, waitedForHandoff:held, sawNewTurn, sawUnfinished}
    }
  }
}
