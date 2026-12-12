import { test } from 'node:test'
import assert from 'node:assert/strict'
import { contrast } from '../evidence/contrast.js'
import { explain } from '../evidence/explain.js'
import { packet, sample } from './data.js'

const base = packet('reference')

test('相同坐标和相同执行路径是独立判据', () => {
  const same = contrast(base, packet('clear'), 0)
  const mask = contrast(base, packet('mask'), 0)
  assert.equal(same.counts.clear, 2)
  assert.equal(mask.counts.review, 1)
  const row = mask.rows[0]
  assert.equal(row.distanceUm, 0)
  assert.equal(row.firstBranch.index, 2)
  assert.equal(row.firstBranch.right.branch, 'masked')
  assert.equal(row.flips, 2)
  assert.deepEqual(row.reasons, ['branch'])
})

test('背景输入变化保留现场，不虚报分支变化', () => {
  const diff = contrast(base, packet('noise'), 0)
  const row = diff.rows[0]
  assert.equal(row.different, 1)
  assert.equal(row.firstValue.index, 0)
  assert.equal(row.firstBranch, null)
  assert.equal(row.disposition, 'clear')
  const section = explain(base, packet('noise'), 'north')
  assert.equal(section.changes[0].kind, 'input-only')
  assert.equal(section.netMoment, 0)
  assert.equal(section.same, 7)
})

test('阈值在精确坐标上判断，显示相同也可超限', () => {
  function row(a, b) {
    return [{ key: 'r', pixels: [20 + a, 20 + b] }]
  }
  const ref = packet('reference', { rows: row(100, 100), pitchUm: 1 })
  const trial = packet('clear', { rows: row(99, 101), pitchUm: 1 })
  const compared = contrast(ref, trial, 0).rows[0]
  assert.equal(compared.distanceUm, 0)
  assert.equal(compared.left.positionUm, compared.right.positionUm)
  assert.equal(compared.outside, true)
  assert.deepEqual(compared.reasons, ['distance'])
  assert.equal(contrast(ref, trial, 1).counts.clear, 1)
})

test('恰在容差上、超出容差与标尺变化', () => {
  const rows = [{ key: 'a', pixels: [80, 20] }]
  const ref = packet('reference', { rows })
  const trial = packet('clear', { rows: [{ key: 'a', pixels: [20, 80] }] })
  assert.equal(contrast(ref, trial, 100).rows[0].outside, false)
  assert.equal(contrast(ref, trial, 99).rows[0].outside, true)
  const scaled = packet('clear', { rows, pitchUm: 200 })
  assert.deepEqual(contrast(ref, scaled, 0).rows[0].reasons, ['scale'])
})

test('组对按条带身份，不按来件位置', () => {
  const rows = sample('clear').rows.reverse()
  const trial = packet('clear', { rows })
  const result = contrast(base, trial, 1)
  assert.equal(result.counts.clear, 2)
  assert.deepEqual(result.rows.map(row => row.key), ['north', 'south'])
  const proof = explain(base, trial, 'north')
  assert.equal(proof.trial.sequence, 1)
  assert.equal(proof.reference.sequence, 0)
})

test('测量贡献分段总和与实际返回一致', () => {
  for (const name of ['mask', 'noise', 'shift', 'lost', 'double']) {
    const result = explain(base, packet(name), 'north')
    assert.equal(result.netMass, result.trial.weight - result.reference.weight)
    assert.equal(result.netMoment, result.trial.moment - result.reference.moment)
    let covered = result.same
    let stop = 0
    for (const item of result.changes) {
      assert.ok(item.start >= stop)
      stop = item.stop
      covered += stop - item.start
      const bytes = item.trial.endByte - item.trial.firstByte
      assert.equal(bytes, 2 * (stop - item.start))
    }
    assert.equal(covered, 8)
  }
})

test('集合、站点与试次必须可比', () => {
  const cases = [
    [{ site: 'west' }, 'SITE'],
    [{ study: 'other' }, 'STUDY'],
    [{ run: 'reference' }, 'RUN'],
    [{ rows: sample('clear').rows.slice(1) }, 'KEYS'],
    [{ rows: [{ key: 'north', pixels: [1] }] }, 'WIDTH']
  ]
  for (const [overrides, code] of cases) {
    assert.throws(() => contrast(base, packet('clear', overrides), 5), { code })
  }
  assert.throws(() => contrast(base, base, 0), { code: 'ROLE' })
  assert.throws(() => contrast(base, packet('clear'), -1), { code: 'RANGE' })
})
