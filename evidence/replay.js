import { digest, ensure, numeric } from '../lib/check.js'
import { createProbe } from '../probe/kernel.js'
import { validateHeader } from '../probe/session.js'
import { decode } from '../probe/wire.js'

function classify(pixel, floor) {
  if (pixel === 255) return 'masked'
  return pixel > floor ? 'active' : 'background'
}

function certify(frame, header, scan) {
  const replay = scan(frame.pixels, header.floor)
  const counts = { active: 0, masked: 0, background: 0 }
  let first = null
  let last = null
  let regions = 0
  let mass = 0
  let moment = 0
  let wasActive = false
  for (let i = 0; i < header.width; i++) {
    const pixel = frame.pixels[i]
    const kind = classify(pixel, header.floor)
    counts[kind]++
    const active = kind === 'active'
    const expected = active ? pixel - header.floor : 0
    if (active) {
      first ??= i
      last = i
      if (!wasActive) regions++
      mass += expected
      moment += expected * i
    }
    wasActive = active
    const offset = 2 * i
    const info = {
      key: frame.key,
      index: i,
      offset: frame.traceOffset + offset
    }
    ensure(replay.trace[offset] === pixel && replay.trace[offset + 1] === expected,
      'BRANCH', '执行与独立判据不一致', info)
    ensure(frame.trace[offset] === pixel && frame.trace[offset + 1] === expected,
      'TRACE', '回放分支与记录不一致', info)
  }
  ensure(replay.mass === mass && replay.moment === moment,
    'ORACLE', '执行返回值与独立积分不符', { key: frame.key })
  ensure(frame.mass === mass && frame.moment === moment,
    'RESULT', '原记录的累计量不符', { key: frame.key })
  return {
    key: frame.key,
    seq: frame.seq,
    counts,
    first,
    last,
    regions,
    mass,
    moment,
    positionUm: mass ? Math.round(moment * header.pitchUm / mass) : null,
    pixelOffset: frame.pixelOffset,
    traceOffset: frame.traceOffset,
    inputHash: digest(frame.pixels),
    traceHash: digest(frame.trace)
  }
}

export function verify(packet) {
  const { header, frames, chain, hash } = decode(packet, validateHeader)
  const scan = createProbe()
  const rows = frames.map(frame => certify(frame, header, scan))
  return {
    header,
    hash,
    chain,
    rows,
    frames
  }
}

export function inspect(packet) {
  const { frames, ...summary } = verify(packet)
  return summary
}

export function window(packet, key, start, length) {
  const proof = verify(packet)
  const frame = proof.frames.find(row => row.key === key)
  ensure(frame, 'NO_ROW', '条带不存在', { key })
  numeric(start, 0, proof.header.width - 1, 'start')
  numeric(length, 1, Math.min(256, proof.header.width - start), 'length')
  const steps = []
  for (let i = start; i < start + length; i++) {
    const sample = frame.pixels[i]
    steps.push({
      index: i,
      inputAt: frame.pixelOffset + i,
      observedAt: frame.traceOffset + i * 2,
      sample,
      branch: classify(sample, proof.header.floor),
      weight: frame.trace[2 * i + 1]
    })
  }
  return {
    hash: proof.hash,
    run: proof.header.run,
    key,
    steps
  }
}
