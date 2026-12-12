import { canonical, ensure, exact, fingerprint, from64, id, numeric } from '../lib/check.js'
import { inspect } from '../evidence/replay.js'
import { maxPacket } from '../probe/wire.js'
import { initialState, transition } from './review.js'
import { eventFor, genesis } from './ledger.js'

export function replayHistory(study, events, fetchPacket) {
  let state = initialState(study)
  let prior = genesis
  const seen = new Set()
  const used = new Set()
  for (const item of events) {
    exact(item, ['study', 'seq', 'request', 'command', 'prior', 'hash'], 'event')
    const seq = state.revision + 1
    const expected = eventFor(study, seq, item.request, item.command, prior)
    ensure(canonical(expected) === canonical(item),
      'HISTORY', '历史记录顺序或摘要不符', { seq })
    ensure(!seen.has(item.request), 'REPEATED', '历史请求重复', { seq })
    seen.add(item.request)
    state = transition(state, item.command, fetchPacket)
    if (item.command.kind === 'attach') used.add(item.command.hash)
    prior = item.hash
  }
  return { state, tip: prior, used }
}

export function readVersion(ledger, study, revision) {
  const current = ledger.head(study)
  ensure(current, 'NOT_OPEN', '研究尚未登记')
  const end = revision ?? current.state.revision
  numeric(end, 1, current.state.revision, 'revision')
  const events = ledger.events(study, end)
  ensure(events.length === end, 'HISTORY', '缺少历史事件')
  const proof = replayHistory(study, events, hash => ledger.packet(hash))
  if (end === current.state.revision) {
    ensure(current.tip === proof.tip &&
      fingerprint(current.state) === fingerprint(proof.state),
    'DAMAGED', '当前状态与历史回放不符')
  }
  return { ...proof, events }
}

export function issue(ledger, study) {
  const { state, tip, used, events } = readVersion(ledger, study)
  ensure(state.phase === 'sealed', 'UNSEALED', '只允许交付已封存的研究')
  const packets = []
  for (const hash of used) {
    packets.push(ledger.packet(hash).toString('base64'))
  }
  const contents = {
    format: 'strip-witness/1',
    study,
    tip,
    report: state,
    events,
    packets
  }
  return {
    ...contents,
    receipt: fingerprint(contents)
  }
}

export function audit(bundle, receipt) {
  exact(bundle, ['format', 'study', 'tip', 'report', 'events', 'packets', 'receipt'], 'bundle')
  ensure(bundle.format === 'strip-witness/1', 'FORMAT', '交付格式不支持')
  id(bundle.study, 'study')
  ensure(Array.isArray(bundle.events) && Array.isArray(bundle.packets),
    'BUNDLE', '交付内容不完整')
  const { receipt: claimed, ...contents } = bundle
  ensure(receipt === claimed && fingerprint(contents) === claimed,
    'RECEIPT', '交接凭据不符')
  const sources = new Map()
  const runs = new Set()
  for (const encoded of bundle.packets) {
    const packet = from64(encoded, maxPacket)
    const proof = inspect(packet)
    ensure(proof.header.study === bundle.study, 'STUDY', '交付包含无关研究')
    ensure(!runs.has(proof.header.run), 'RUN_CONFLICT', '交付包含重复运行')
    runs.add(proof.header.run)
    sources.set(proof.hash, { proof, packet })
  }
  const result = replayHistory(bundle.study, bundle.events, hash => {
    ensure(sources.has(hash), 'NO_PACKET', '交付记录缺少原件', { hash })
    return sources.get(hash).packet
  })
  ensure(result.used.size === sources.size, 'EXCESS', '交付包含未引用的证据')
  ensure(result.tip === bundle.tip && result.state.phase === 'sealed',
    'HISTORY', '交付历史未闭合')
  ensure(fingerprint(result.state) === fingerprint(bundle.report),
    'REPORT', '回放结论与交付内容不同')
  return { ...result, sources }
}

export function restore(ledger, bundle, receipt) {
  const verified = audit(bundle, receipt)
  return ledger.transaction(() => {
    const old = ledger.head(bundle.study)
    if (old) {
      const existing = readVersion(ledger, bundle.study)
      ensure(existing.tip === verified.tip,
        'EXISTS', '目标研究已有不同历史')
      return { restored: false, tip: existing.tip }
    }
    for (const { proof, packet } of verified.sources.values()) {
      ledger.putPacket(proof, packet)
    }
    for (const event of bundle.events) ledger.append(event)
    ledger.save(verified.state, verified.tip)
    return { restored: true, tip: verified.tip }
  })
}
