import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dispatch } from '../bin/dispatch.js'
import { Lab } from '../desk/lab.js'
import { sample, study } from './data.js'

test('采集端与复核端分开运行，原始来件按内容跨柜交接', t => {
  const source = new Lab()
  const desk = new Lab()
  t.after(() => source.close())
  t.after(() => desk.close())
  const send = input => dispatch(desk, JSON.parse(JSON.stringify(input)))
  const first = send({ op: 'open', study, request: 'init', toleranceUm: 20 })
  assert.equal(first.phase, 'collecting')
  for (const [index, name] of ['reference', 'mask'].entries()) {
    const exposure = sample(name)
    const captured = dispatch(source, { op: 'capture', exposure })
    const packet = captured.packet
    const received = send({ op: 'inspect', packet })
    assert.equal(received.chain, captured.proof.chain)
    const updated = send({
      op: 'attach',
      study,
      revision: 1 + index,
      request: name,
      packet,
      replaces: null
    })
    assert.equal(updated.roles[exposure.role].hash, received.hash)
  }
  const item = send({ op: 'explain', study, revision: 3, key: 'north' })
  assert.equal(item.finding.firstBranch.index, 2)
  const status = send({ op: 'status', study })
  const decision = {
    op: 'rule',
    study,
    revision: 3,
    request: 'decide',
    token: status.token,
    key: 'north',
    reviewer: 'east',
    reason: '已观察遮挡点',
    verdict: 'accept'
  }
  assert.throws(() => send({ ...decision, reason: ' ' }), { code: 'NOTE' })
  const result = send(decision)
  const sealed = send({
    op: 'seal',
    study,
    revision: result.revision,
    request: 'publish',
    token: result.token,
    issuer: 'lab'
  })
  const bundle = send({ op: 'issue', study })
  const receipt = bundle.receipt
  const check = dispatch(source, { op: 'audit', bundle, receipt })
  assert.equal(check.tip, sealed.tip)
  assert.equal(source.list('sealed').length, 0)
  dispatch(source, { op: 'restore', bundle, receipt })
  assert.equal(source.list('sealed').length, 1)
  assert.equal(source.version(study, 3).state.phase, 'review')
  assert.equal(source.version(study, 5).state.phase, 'sealed')
})

test('接收端在无效操作后保留正确历史', t => {
  const lab = new Lab()
  t.after(() => lab.close())
  const query = op => dispatch(lab, op)
  assert.throws(() => query({ op: 'constructor' }), { code: 'OP' })
  assert.throws(() => query({ op: 'open' }), { code: 'MISSING' })
  assert.throws(() => query({ op: 'inspect', packet: 'broken' }), { code: 'BASE64' })
  lab.open(study, 'init', 0)
  assert.throws(() => lab.record(study, 1, 'cross', sample('mask', { study: 'other' })),
    { code: 'STUDY' })
  assert.equal(query({ op: 'history', study }).length, 1)
  assert.deepEqual(query({ op: 'timeline', study }), [])
  assert.equal(query({ op: 'version', study, revision: 1 }).state.study, study)
})
