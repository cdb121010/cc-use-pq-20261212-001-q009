import { choose, ensure, exact, fingerprint, id, note, numeric } from '../lib/check.js'
import { contrast } from '../evidence/contrast.js'
import { inspect } from '../evidence/replay.js'

export function initialState(study) {
  return {
    study: id(study, 'study'),
    revision: 0,
    phase: 'empty',
    toleranceUm: null,
    roles: { reference: null, trial: null },
    comparison: null,
    rulings: [],
    release: null
  }
}

function assess(state) {
  if (!state.comparison) return 'collecting'
  if (state.comparison.counts.blocked) return 'blocked'
  if (state.rulings.some(ruling => ruling.verdict === 'reject')) return 'rejected'
  if (state.comparison.counts.review > state.rulings.length) return 'review'
  return 'ready'
}

function open(state, command) {
  exact(command, ['kind', 'toleranceUm'], 'open')
  ensure(state.phase === 'empty', 'EXISTS', '研究已经登记')
  state.toleranceUm = numeric(command.toleranceUm, 0, 50_000_000, 'toleranceUm')
}

function attach(state, command, fetchPacket) {
  exact(command, ['kind', 'hash', 'replaces'], 'attach')
  const packet = fetchPacket(command.hash)
  const proof = inspect(packet)
  ensure(proof.hash === command.hash, 'HASH', '来件与摘要不符')
  const { study, role, site, run } = proof.header
  ensure(study === state.study, 'STUDY', '来件属于其他研究')
  const current = state.roles[role]
  ensure((current?.hash ?? null) === command.replaces,
    'REPLACES', '需要明确指出被替换的记录', { role })
  ensure(current?.hash !== command.hash, 'IDENTICAL', '来件已在当前对照中')
  state.roles[role] = { hash: proof.hash, run, site }
  state.rulings = []
  const { reference, trial } = state.roles
  if (reference && trial) {
    state.comparison = contrast(
      fetchPacket(reference.hash),
      fetchPacket(trial.hash),
      state.toleranceUm
    )
  }
}

function rule(state, command) {
  exact(command, ['kind', 'token', 'key', 'reviewer', 'verdict', 'reason'], 'rule')
  const pair = state.comparison
  ensure(pair && pair.token === command.token, 'STALE_PAIR', '对照版本已变化')
  const row = pair.rows.find(item => item.key === command.key)
  ensure(row?.disposition === 'review', 'NOT_REVIEWABLE', '该条带不接受人工决定')
  const previous = state.rulings.find(item => item.key === row.key)
  ensure(!previous, 'DECIDED', '当前版本已复核该条带')
  const ruling = {
    key: row.key,
    reviewer: id(command.reviewer, 'reviewer'),
    verdict: choose(command.verdict, ['accept', 'reject'], 'verdict'),
    reason: note(command.reason),
    token: pair.token
  }
  state.rulings.push(ruling)
}

export function pending(state) {
  if (!state.comparison) return []
  const ruled = new Set(state.rulings.map(item => item.key))
  return state.comparison.rows.filter(row =>
    row.disposition === 'review' && !ruled.has(row.key)
  ).map(row => row.key)
}

export function transition(before, command, fetchPacket) {
  ensure(!before.release, 'SEALED', '已封存的研究不可变更')
  ensure(command && typeof command === 'object', 'COMMAND', '需要有效操作')
  const state = structuredClone(before)
  if (command.kind === 'open') {
    open(state, command)
  } else {
    ensure(before.revision > 0, 'NOT_OPEN', '请先登记研究')
    switch (command.kind) {
      case 'attach':
        attach(state, command, fetchPacket)
        break
      case 'rule':
        rule(state, command)
        break
      case 'seal':
        exact(command, ['kind', 'token', 'issuer'], 'seal')
        ensure(before.phase === 'ready', 'NOT_READY', '仍有未解决差异')
        ensure(before.comparison.token === command.token, 'STALE_PAIR', '封存版本不符')
        state.release = {
          issuer: id(command.issuer, 'issuer'),
          token: command.token,
          basis: fingerprint(before)
        }
        break
      default:
        ensure(false, 'COMMAND', '操作不支持')
    }
  }
  state.revision++
  state.phase = state.release ? 'sealed' : assess(state)
  return state
}

export function summary(state) {
  const blocked = state.comparison?.rows.filter(r => r.disposition === 'blocked') ?? []
  return {
    study: state.study,
    phase: state.phase,
    revision: state.revision,
    roles: state.roles,
    toleranceUm: state.toleranceUm,
    token: state.comparison?.token ?? null,
    counts: state.comparison?.counts ?? null,
    pending: pending(state),
    blocked: blocked.map(row => row.key),
    rulings: state.rulings,
    release: state.release
  }
}
