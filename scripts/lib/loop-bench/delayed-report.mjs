import { setTimeout as sleep } from 'node:timers/promises'

// Release the held provider response only after the lead sees its early check receipt.
export function holdFirstReport(aborted) {
  const requested = Promise.withResolvers()
  const released = Promise.withResolvers()
  return {
    async hold() {
      requested.resolve()
      await Promise.race([released.promise, aborted])
    },
    waitForRequest: () => Promise.race([requested.promise, aborted]),
    release: released.resolve
  }
}

export async function waitForChecking(record, stepId, aborted) {
  for (;;) {
    const item = record()?.sessionLoop?.specialists.find(row => row.stepId === stepId)
    if (item?.phase === 'checking') return item
    await Promise.race([sleep(25), aborted])
  }
}
