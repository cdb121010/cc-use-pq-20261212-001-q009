import { ensure, fingerprint, numeric } from '../lib/check.js'

function indexByKey(state) {
  const lookup = new Map()
  const rulings = new Map(state.rulings.map(item => [item.key, item]))
  for (const row of state.comparison?.rows ?? []) {
    lookup.set(row.key, {
      disposition: row.disposition,
      reasons: row.reasons,
      distanceUm: row.distanceUm,
      firstBranch: row.firstBranch?.index ?? null,
      ruling: rulings.get(row.key) ?? null,
      finding: fingerprint(row)
    })
  }
  return lookup
}

function sourceDiff(before, after) {
  const changes = []
  for (const role of ['reference', 'trial']) {
    const previous = before.roles[role]
    const current = after.roles[role]
    if (previous?.hash !== current?.hash) {
      changes.push({ role, previous, current })
    }
  }
  return changes
}

function describe(previous, current, samePair) {
  if (!previous) return 'added'
  if (!current) return 'removed'
  if (!samePair && previous.ruling) return 'superseded'
  if (previous.finding !== current.finding) return 'changed'
  if (current.ruling && !previous.ruling) return 'decided'
  return 'unchanged'
}

export function changes(before, after) {
  ensure(before.study === after.study, 'STUDY', '只能比较同一研究')
  numeric(before.revision, 1, after.revision - 1, 'from')
  const from = indexByKey(before)
  const to = indexByKey(after)
  const samePair = before.comparison?.token === after.comparison?.token
  const keys = new Set([...from.keys(), ...to.keys()])
  const affected = []
  let unchanged = 0
  for (const key of keys) {
    const previous = from.get(key) ?? null
    const current = to.get(key) ?? null
    const reason = describe(previous, current, samePair)
    if (reason === 'unchanged') {
      unchanged++
    } else {
      affected.push({ key, reason, previous, current })
    }
  }
  return {
    study: before.study,
    from: before.revision,
    to: after.revision,
    previousPhase: before.phase,
    currentPhase: after.phase,
    sources: sourceDiff(before, after),
    samePair,
    affected,
    unchanged
  }
}

export function timeline(events) {
  const runs = new Map()
  const order = []
  const active = new Map()
  for (const event of events) {
    const { command, seq } = event
    if (command.kind !== 'attach') continue
    if (command.replaces !== null) {
      const previous = active.get(command.replaces)
      ensure(previous, 'HISTORY', '找不到替换前的来件')
      previous.until = seq
      previous.successor = command.hash
      active.delete(command.replaces)
    }
    const visit = {
      hash: command.hash,
      since: seq,
      until: null,
      predecessor: command.replaces,
      successor: null,
      occurrence: (runs.get(command.hash) ?? 0) + 1
    }
    runs.set(command.hash, visit.occurrence)
    active.set(command.hash, visit)
    order.push(visit)
  }
  return order
}
