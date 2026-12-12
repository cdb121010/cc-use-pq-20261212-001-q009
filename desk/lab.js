import { canonical, choose, ensure, id, numeric } from '../lib/check.js'
import { capture } from '../probe/session.js'
import { inspect, window } from '../evidence/replay.js'
import { eventFor, genesis, Ledger } from './ledger.js'
import { initialState, summary, transition } from './review.js'
import { issue, readVersion, restore } from './delivery.js'
import { explain } from '../evidence/explain.js'
import { changes, timeline } from './changes.js'

const phases = [
  'collecting', 'blocked', 'rejected', 'review', 'ready', 'sealed'
]

export class Lab {
  #ledger

  constructor(path = ':memory:') {
    this.#ledger = new Ledger(path)
  }

  close() {
    this.#ledger.close()
  }

  #commit(study, revision, request, command, incoming) {
    id(study, 'study')
    id(request, 'request')
    numeric(revision, 0, Number.MAX_SAFE_INTEGER, 'revision')
    const db = this.#ledger
    return db.transaction(() => {
      const previous = db.request(study, request)
      if (previous) {
        ensure(canonical(command) === canonical(previous.command) &&
          revision + 1 === previous.seq, 'CONFLICT', '同一请求对应不同操作')
        const version = readVersion(db, study, previous.seq)
        return {
          replayed: true,
          tip: version.tip,
          ...summary(version.state)
        }
      }
      const current = db.head(study)
      const before = current?.state ?? initialState(study)
      ensure(before.revision === revision, 'STALE', '请读取当前版本后再提交',
        { expected: revision, actual: before.revision })
      if (current) readVersion(db, study)
      if (incoming) db.putPacket(incoming.proof, incoming.packet)
      const after = transition(before, command, hash => db.packet(hash))
      const event = eventFor(study, after.revision, request, command, current?.tip ?? genesis)
      db.append(event)
      db.save(after, event.hash)
      return {
        replayed: false,
        tip: event.hash,
        ...summary(after)
      }
    })
  }

  open(study, request, toleranceUm) {
    return this.#commit(study, 0, request, { kind: 'open', toleranceUm })
  }

  attach(study, revision, request, packet, replaces = null) {
    const proof = inspect(packet)
    const command = { kind: 'attach', hash: proof.hash, replaces }
    return this.#commit(study, revision, request, command, { proof, packet })
  }

  record(study, revision, request, exposure, replaces = null) {
    return this.attach(study, revision, request, capture(exposure), replaces)
  }

  rule(study, revision, request, token, key, reviewer, verdict, reason) {
    const command = {
      kind: 'rule',
      token,
      key,
      reviewer,
      verdict,
      reason
    }
    return this.#commit(study, revision, request, command)
  }

  seal(study, revision, request, token, issuer) {
    return this.#commit(study, revision, request, { kind: 'seal', token, issuer })
  }

  version(study, revision) {
    const db = this.#ledger
    return db.transaction(() => {
      const { state, tip } = readVersion(db, study, revision)
      return { state, tip }
    }, false)
  }

  list(phase, after = '', limit = 25) {
    choose(phase, phases, 'phase')
    return this.#ledger.queue(phase, after, limit)
  }

  history(study) {
    const db = this.#ledger
    return db.transaction(() => readVersion(db, study).events, false)
  }

  timeline(study) {
    return timeline(this.history(study))
  }

  changes(study, from, to) {
    const db = this.#ledger
    return db.transaction(() => {
      const before = readVersion(db, study, from)
      const after = readVersion(db, study, to)
      return changes(before.state, after.state)
    }, false)
  }

  #source(study, role, revision) {
    choose(role, ['reference', 'trial'], 'role')
    const { state } = this.version(study, revision)
    const origin = state.roles[role]
    ensure(origin, 'NO_SOURCE', '当前版本缺少该来源')
    return this.#ledger.packet(origin.hash)
  }

  trace(study, revision, role, key, start, length) {
    const packet = this.#source(study, role, revision)
    return window(packet, key, start, length)
  }

  explain(study, revision, key) {
    const db = this.#ledger
    return db.transaction(() => {
      const { state, tip } = readVersion(db, study, revision)
      ensure(state.comparison, 'NO_PAIR', '两站来件尚未齐备')
      const left = db.packet(state.roles.reference.hash)
      const right = db.packet(state.roles.trial.hash)
      const evidence = explain(left, right, key)
      return {
        study,
        tip,
        revision: state.revision,
        ruling: state.rulings.find(item => item.key === key) ?? null,
        finding: state.comparison.rows.find(item => item.key === key),
        evidence
      }
    }, false)
  }

  issue(study) {
    const db = this.#ledger
    return db.transaction(() => issue(db, study), false)
  }

  restore(bundle, receipt) {
    return restore(this.#ledger, bundle, receipt)
  }
}
