import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Lab } from '../desk/lab.js'
import { audit } from '../desk/delivery.js'
import { capture } from '../probe/session.js'
import { inspect } from '../evidence/replay.js'

const samples = JSON.parse(readFileSync(new URL('../samples/strips.json', import.meta.url)))
const selected = process.argv[2] ?? 'shift'
const trial = samples[selected]
assert.equal(trial?.role, 'trial', '复测样本名称不正确')
const study = trial.study
const db = new Lab()
const other = new Lab()

try {
  const original = capture(samples.reference)
  const recorded = capture(trial)
  const observed = inspect(recorded)
  const opened = db.open(study, 'start', 45)
  const first = db.attach(study, opened.revision, 'ref', original)
  let status = db.attach(study, first.revision, 'test', recorded)
  const details = db.explain(study, status.revision, 'north')
  const trace = db.trace(study, 3, 'trial', 'north', 0, 8)
  console.log(JSON.stringify({
    selected,
    phase: status.phase,
    kernel: observed.header.kernel,
    run: observed.header.run,
    hash: observed.hash,
    counts: status.counts,
    pending: status.pending,
    blocked: status.blocked,
    finding: details.finding,
    changes: details.evidence.changes,
    weights: trace.steps.map(step => step.weight),
    branches: trace.steps.map(step => step.branch)
  }))
  if (status.phase === 'blocked') {
    assert.throws(() => db.seal(study, 3, 'early', status.token, 'desk'),
      { code: 'NOT_READY' })
    const replacement = samples.clear
    status = db.record(study, 3, 'replace', replacement, status.roles.trial.hash)
    const delta = db.changes(study, 3, status.revision)
    console.log(JSON.stringify({ replacement: delta }))
  }
  for (const key of status.pending) {
    const request = 'review-' + key
    status = db.rule(study, status.revision, request, status.token,
      key, 'reader', 'accept', '已对照合成阶跃点和回放位置')
  }
  assert.equal(status.phase, 'ready')
  const sealed = db.seal(study, status.revision, 'seal', status.token, 'desk')
  const envelope = db.issue(study)
  const checked = audit(envelope, envelope.receipt)
  assert.equal(checked.tip, sealed.tip)
  const result = other.restore(envelope, envelope.receipt)
  assert.equal(result.restored, true)
  assert.deepEqual(other.issue(study), envelope)
  console.log(JSON.stringify({
    status: sealed.phase,
    revision: sealed.revision,
    receipt: envelope.receipt,
    runs: other.timeline(study).length,
    decisions: checked.state.rulings.length,
    recovered: result.restored
  }))
} finally {
  db.close()
  other.close()
}
