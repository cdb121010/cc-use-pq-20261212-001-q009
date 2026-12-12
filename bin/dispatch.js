import { exact, ensure, from64 } from '../lib/check.js'
import { capture } from '../probe/session.js'
import { maxPacket } from '../probe/wire.js'
import { inspect } from '../evidence/replay.js'
import { audit } from '../desk/delivery.js'
import { summary } from '../desk/review.js'

const write = ['study', 'revision', 'request']
const read = ['study', 'revision']

const operations = {
  changes: {
    fields: ['study', 'from', 'to'],
    run(db, q) {
      return db.changes(q.study, q.from, q.to)
    }
  },
  timeline: {
    fields: ['study'],
    run(db, q) {
      return db.timeline(q.study)
    }
  },
  capture: {
    fields: ['exposure'],
    run(db, q) {
      const packet = capture(q.exposure)
      return {
        packet: packet.toString('base64'),
        proof: inspect(packet)
      }
    }
  },
  inspect: {
    fields: ['packet'],
    run(db, q) {
      return inspect(from64(q.packet, maxPacket))
    }
  },
  open: {
    fields: ['study', 'request', 'toleranceUm'],
    run(db, q) {
      return db.open(q.study, q.request, q.toleranceUm)
    }
  },
  record: {
    fields: [...write, 'exposure', 'replaces'],
    run(db, q) {
      return db.record(q.study, q.revision, q.request, q.exposure, q.replaces)
    }
  },
  attach: {
    fields: [...write, 'packet', 'replaces'],
    run(db, q) {
      const packet = from64(q.packet, maxPacket)
      return db.attach(q.study, q.revision, q.request, packet, q.replaces)
    }
  },
  rule: {
    fields: [...write, 'token', 'key', 'reviewer', 'verdict', 'reason'],
    run(db, q) {
      return db.rule(q.study, q.revision, q.request, q.token,
        q.key, q.reviewer, q.verdict, q.reason)
    }
  },
  seal: {
    fields: [...write, 'token', 'issuer'],
    run(db, q) {
      return db.seal(q.study, q.revision, q.request, q.token, q.issuer)
    }
  },
  status: {
    fields: ['study'],
    run(db, q) {
      const { state, tip } = db.version(q.study)
      return { tip, ...summary(state) }
    }
  },
  version: {
    fields: read,
    run(db, q) {
      return db.version(q.study, q.revision)
    }
  },
  list: {
    fields: ['phase', 'after', 'limit'],
    run(db, q) {
      return db.list(q.phase, q.after, q.limit)
    }
  },
  history: {
    fields: ['study'],
    run(db, q) {
      return db.history(q.study)
    }
  },
  trace: {
    fields: [...read, 'role', 'key', 'start', 'length'],
    run(db, q) {
      return db.trace(q.study, q.revision, q.role, q.key, q.start, q.length)
    }
  },
  explain: {
    fields: [...read, 'key'],
    run(db, q) {
      return db.explain(q.study, q.revision, q.key)
    }
  },
  issue: {
    fields: ['study'],
    run(db, q) {
      return db.issue(q.study)
    }
  },
  audit: {
    fields: ['bundle', 'receipt'],
    run(db, q) {
      const { state, tip } = audit(q.bundle, q.receipt)
      return { tip, ...summary(state) }
    }
  },
  restore: {
    fields: ['bundle', 'receipt'],
    run(db, q) {
      return db.restore(q.bundle, q.receipt)
    }
  }
}

export function dispatch(lab, input) {
  ensure(typeof input?.op === 'string' && Object.hasOwn(operations, input.op),
    'OP', '操作名称无效')
  const operation = operations[input.op]
  exact(input, ['op', ...operation.fields], 'request')
  return operation.run(lab, input)
}
