import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { spawnSync } from 'node:child_process'
import { Lab } from '../desk/lab.js'
import { audit } from '../desk/delivery.js'
import { pair, study, sample, envelope, rehash, packet } from './data.js'

function persistent() {
  return join(mkdtempSync(join(tmpdir(), 'strip-')), 'vault.sqlite')
}

test('同值异径进入复核，签收后独立交付并恢复', t => {
  const { db, status } = pair(t, 'mask')
  assert.equal(status.phase, 'review')
  assert.deepEqual(status.pending, ['north'])
  const detail = db.explain(study, 3, 'north')
  assert.equal(detail.finding.distanceUm, 0)
  assert.equal(detail.evidence.changes.length, 2)
  assert.equal(detail.ruling, null)
  assert.throws(() => db.seal(study, 3, 'seal', status.token, 'reviewer'),
    { code: 'NOT_READY' })
  assert.throws(() => db.issue(study), { code: 'UNSEALED' })
  const ruled = db.rule(study, 3, 'd', status.token, 'north', 'r', 'accept', '已核')
  assert.equal(ruled.phase, 'ready')
  assert.deepEqual(ruled.pending, [])
  assert.equal(db.explain(study, 4, 'north').ruling.reason, '已核')
  assert.equal(db.changes(study, 3, 4).affected[0].reason, 'decided')
  const seal = db.seal(study, 4, 'seal', ruled.token, 'issuer')
  assert.equal(seal.phase, 'sealed')
  assert.equal(seal.release.token, status.token)
  assert.throws(() => db.record(study, 5, 'later', sample('clear'), status.roles.trial.hash),
    { code: 'SEALED' })
  const bundle = db.issue(study)
  const backup = new Lab()
  t.after(() => backup.close())
  assert.equal(backup.restore(bundle, bundle.receipt).restored, true)
  assert.equal(backup.restore(bundle, bundle.receipt).restored, false)
  assert.deepEqual(backup.issue(study), bundle)
  assert.deepEqual(backup.trace(study, 3, 'trial', 'north', 0, 4),
    db.trace(study, 3, 'trial', 'north', 0, 4))
})

test('缺测不能人工补作，换入可定位的记录后旧版仍可取证', t => {
  const { db, status } = pair(t, 'lost')
  assert.equal(status.phase, 'blocked')
  assert.deepEqual(status.blocked, ['north'])
  assert.throws(() => db.rule(study, 3, 'd', status.token, 'north', 'r', 'accept', '人工'),
    { code: 'NOT_REVIEWABLE' })
  const old = status.roles.trial.hash
  const next = db.record(study, 3, 'replace', sample('clear'), old)
  assert.equal(next.phase, 'ready')
  assert.equal(db.version(study, 3).state.phase, 'blocked')
  assert.equal(db.trace(study, 3, 'trial', 'north', 3, 1).steps[0].branch, 'masked')
  assert.equal(db.trace(study, 4, 'trial', 'north', 3, 1).steps[0].branch, 'active')
  const delta = db.changes(study, 3, 4)
  assert.equal(delta.unchanged, 1)
  assert.equal(delta.sources[0].previous.hash, old)
  assert.equal(delta.affected[0].reason, 'changed')
  assert.equal(db.timeline(study)[1].until, 4)
})

test('拒绝决定约束当前记录，再次替换须重新判定', t => {
  const { db, status } = pair(t, 'shift')
  const ruled = db.rule(study, 3, 'd', status.token, 'north', 'reader', 'reject', '偏移')
  assert.equal(ruled.phase, 'rejected')
  assert.throws(() => db.rule(study, 4, 'e', status.token, 'north', 'r', 'accept', '改判'),
    { code: 'DECIDED' })
  const next = db.record(study, 4, 'new', sample('mask'), status.roles.trial.hash)
  assert.equal(next.phase, 'review')
  assert.equal(next.rulings.length, 0)
  assert.equal(db.changes(study, 4, 5).affected[0].reason, 'superseded')
  assert.throws(() => db.rule(study, 5, 'late', status.token, 'north', 'r', 'accept', '已核'),
    { code: 'STALE_PAIR' })
  assert.equal(db.history(study).length, 5)
})

test('同一请求重发取回原提交回执，滞后的新请求拒绝', t => {
  const { db, status } = pair(t, 'mask')
  const opened = db.open(study, 'a', 45)
  assert.equal(opened.replayed, true)
  assert.equal(opened.revision, 1)
  assert.equal(opened.phase, 'collecting')
  const replay = db.record(study, 2, 'c', sample('mask'))
  assert.deepEqual(replay, { ...status, replayed: true })
  assert.throws(() => db.open(study, 'a', 46), { code: 'CONFLICT' })
  assert.throws(() => db.record(study, 1, 'later', sample('shift')), { code: 'STALE' })
  assert.throws(() => db.record(study, 2, 'c', sample('clear')), { code: 'CONFLICT' })
  assert.equal(db.history(study).length, 3)
})

test('配对失败回滚来件，重试可用原运行号', t => {
  const { db, status } = pair(t, 'mask')
  const hash = status.roles.trial.hash
  const bad = sample('shift', { site: 'west' })
  assert.throws(() => db.record(study, 3, 'try', bad, hash), { code: 'SITE' })
  const ok = db.record(study, 3, 'try', sample('shift'), hash)
  assert.equal(ok.revision, 4)
  assert.equal(db.timeline(study).length, 3)
  const conflict = sample('clear', { run: 'shift' })
  assert.throws(() => db.record(study, 4, 'next', conflict, ok.roles.trial.hash),
    { code: 'RUN_CONFLICT' })
  assert.throws(() => db.record(study, 4, 'next', sample('clear'), hash),
    { code: 'REPLACES' })
  assert.equal(db.version(study).tip, ok.tip)
})

test('两个独立柜台按已读版本竞争，重开后仅保留有效签收', t => {
  const path = persistent()
  const { db, status } = pair(t, 'mask', path)
  const other = new Lab(path)
  const firstRead = other.version(study)
  assert.equal(firstRead.tip, status.tip)
  const committed = db.rule(study, 3, 'x', status.token, 'north', 'r', 'accept', '确认')
  assert.throws(() => other.rule(study, 3, 'y', status.token, 'north', 's', 'reject', '存疑'),
    { code: 'STALE' })
  other.close()
  const reopened = new Lab(path)
  t.after(() => reopened.close())
  assert.equal(reopened.version(study).tip, committed.tip)
  assert.equal(reopened.history(study).at(-1).request, 'x')
})

test('两站可逆序抵达，重新使用同一原件留下独立在柜区间', t => {
  const db = new Lab()
  t.after(() => db.close())
  db.open(study, 'a', 45)
  db.attach(study, 1, 'b', packet('clear'))
  const first = db.attach(study, 2, 'c', packet('reference'))
  assert.equal(first.phase, 'ready')
  const second = db.attach(study, 3, 'd', packet('mask'), first.roles.trial.hash)
  db.attach(study, 4, 'e', packet('clear'), second.roles.trial.hash)
  const visits = db.timeline(study)
  assert.equal(visits[0].until, 4)
  assert.equal(visits[3].since, 5)
  assert.equal(visits[3].occurrence, 2)
  assert.equal(visits[3].hash, visits[0].hash)
})

test('门户分队列游标分页和复核边界', t => {
  const { db } = pair(t, 'mask')
  for (const key of ['a', 'b', 'c']) db.open(key, 'start', 0)
  const page = db.list('collecting', '', 2)
  assert.deepEqual(page.map(s => s.study), ['a', 'b'])
  assert.equal(db.list('collecting', 'b', 2)[0].study, 'c')
  assert.equal(db.list('review')[0].study, study)
  assert.throws(() => db.list('other'), { code: 'CHOICE' })
  assert.throws(() => db.version('missing'), { code: 'NOT_OPEN' })
  assert.throws(() => db.trace('a', 1, 'trial', 'north', 0, 1), { code: 'NO_SOURCE' })
  assert.throws(() => db.explain('b', 1, 'north'), { code: 'NO_PAIR' })
})

test('离线接收重新检查报告、事件链和全部原件', t => {
  const original = envelope(t)
  const bad = structuredClone(original)
  bad.report.phase = 'blocked'
  assert.throws(() => audit(bad, original.receipt), { code: 'RECEIPT' })
  const wrong = rehash(bad)
  assert.throws(() => audit(wrong, wrong.receipt), { code: 'REPORT' })
  const unknown = rehash({ ...original, packets: original.packets.slice(1) })
  assert.throws(() => audit(unknown, unknown.receipt), { code: 'NO_PACKET' })
  const extra = rehash({
    ...original, packets: [...original.packets, packet('noise').toString('base64')]
  })
  assert.throws(() => audit(extra, extra.receipt), { code: 'EXCESS' })
  const reordered = rehash({ ...original, events: original.events.toReversed() })
  assert.throws(() => audit(reordered, reordered.receipt), { code: 'HISTORY' })
  const { db, status } = pair(t, 'noise')
  assert.throws(() => db.restore(original, original.receipt), { code: 'EXISTS' })
  assert.equal(db.version(study).tip, status.tip)
})

test('持久化损坏时拒绝签发', t => {
  const path = persistent()
  const { db, status } = pair(t, 'clear', path)
  const file = new DatabaseSync(path)
  file.prepare('UPDATE packets SET payload=? WHERE hash=?').run(
    Buffer.from([1]), status.roles.trial.hash)
  file.close()
  assert.throws(() => db.seal(study, 3, 'seal', status.token, 's'), { code: 'DAMAGED' })
})

test('命令行读错一条后可继续完成下一条请求', () => {
  const requests = [
    '{',
    JSON.stringify({ op: 'open', study, request: 'first', toleranceUm: 100 }),
    JSON.stringify({ op: 'record', study, revision: 1, request: 'trial',
      exposure: sample('clear'), replaces: null }),
    JSON.stringify({ op: 'record', study, revision: 2, request: 'reference',
      exposure: sample('reference'), replaces: null }),
    JSON.stringify({ op: 'status', study }),
    JSON.stringify({ op: 'status', study, extra: 1 }),
    JSON.stringify({ op: 'trace', study, revision: 3, role: 'trial',
      key: 'north', start: 2, length: 1 })
  ]
  const result = spawnSync(process.execPath, ['bin/desk.js', ':memory:'], {
    input: requests.join('\n'),
    encoding: 'utf8'
  })
  assert.equal(result.status, 0, result.stderr)
  const lines = result.stdout.trim().split('\n').map(line => JSON.parse(line))
  assert.equal(lines.length, 7)
  assert.equal(lines[0].error.code, 'JSON')
  assert.equal(lines[1].result.revision, 1)
  assert.equal(lines[3].result.phase, 'ready')
  assert.equal(lines[4].result.tip, lines[3].result.tip)
  assert.equal(lines[5].error.code, 'UNKNOWN')
  assert.equal(lines[6].result.steps[0].weight, 10)
})
