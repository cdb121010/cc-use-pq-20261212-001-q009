import { ensure, fingerprint, numeric } from '../lib/check.js'
import { verify } from './replay.js'

function eventAt(frame, index) {
  const pixel = frame.trace[index * 2]
  const weight = frame.trace[index * 2 + 1]
  return {
    pixel,
    weight,
    branch: pixel === 255 ? 'masked' : weight ? 'active' : 'background',
    offset: frame.traceOffset + index * 2
  }
}

function divergence(a, b) {
  let firstValue = null
  let firstBranch = null
  let different = 0
  let flips = 0
  for (let i = 0; i < a.pixels.length; i++) {
    if (a.trace[i * 2] === b.trace[i * 2] &&
        a.trace[i * 2 + 1] === b.trace[i * 2 + 1]) continue
    const left = eventAt(a, i)
    const right = eventAt(b, i)
    const point = { index: i, left, right }
    different++
    firstValue ??= point
    if (left.branch !== right.branch) {
      flips++
      firstBranch ??= point
    }
  }
  return { firstValue, firstBranch, different, flips }
}

function coordinate(row, header) {
  return {
    mass: row.mass,
    positionUm: row.positionUm,
    pitchUm: header.pitchUm,
    masked: row.counts.masked,
    regions: row.regions
  }
}

// Avoid rounding two coordinates before applying an inclusive tolerance.
function measure(a, b, left, right, tolerance) {
  if (!a.mass || !b.mass) {
    return { distanceUm: null, outside: null }
  }
  const scale = BigInt(a.mass) * BigInt(b.mass)
  const x = BigInt(a.moment) * BigInt(left.pitchUm) * BigInt(b.mass)
  const y = BigInt(b.moment) * BigInt(right.pitchUm) * BigInt(a.mass)
  const delta = x >= y ? x - y : y - x
  return {
    distanceUm: Number((delta + scale / 2n) / scale),
    outside: delta > BigInt(tolerance) * scale
  }
}

function match(a, b, left, right, tolerance) {
  const motion = measure(a, b, left.header, right.header, tolerance)
  const path = divergence(left.frames[a.seq], right.frames[b.seq])
  const reasons = []
  if (motion.outside === null) reasons.push('unlocated')
  if (motion.outside) reasons.push('distance')
  if (path.flips) reasons.push('branch')
  if (left.header.pitchUm !== right.header.pitchUm) reasons.push('scale')
  return {
    key: a.key,
    left: coordinate(a, left.header),
    right: coordinate(b, right.header),
    ...motion,
    ...path,
    reasons,
    disposition: reasons.includes('unlocated') ? 'blocked' :
      reasons.length ? 'review' : 'clear'
  }
}

function pairing(left, right) {
  ensure(left.header.role === 'reference' && right.header.role === 'trial',
    'ROLE', '需要对照和复测各一份')
  ensure(left.header.study === right.header.study,
    'STUDY', '研究编号不同')
  ensure(left.header.site !== right.header.site,
    'SITE', '对照和复测须来自不同站点')
  ensure(left.header.run !== right.header.run, 'RUN', '两次记录不能同号')
  ensure(left.header.width === right.header.width, 'WIDTH', '采样宽度不同')
  const lookup = new Map(right.rows.map(row => [row.key, row]))
  ensure(left.rows.length === right.rows.length &&
    left.rows.every(row => lookup.has(row.key)), 'KEYS', '条带集合不同')
  return lookup
}

export function contrast(reference, trial, toleranceUm) {
  numeric(toleranceUm, 0, 50_000_000, 'toleranceUm')
  const left = verify(reference)
  const right = verify(trial)
  const lookup = pairing(left, right)
  const counts = { blocked: 0, clear: 0, review: 0 }
  const rows = left.rows.map(row => {
    const paired = match(row, lookup.get(row.key), left, right, toleranceUm)
    counts[paired.disposition]++
    return paired
  })
  const basis = {
    study: left.header.study,
    reference: left.hash,
    trial: right.hash,
    toleranceUm
  }
  return {
    ...basis,
    token: fingerprint(basis),
    counts,
    rows
  }
}
