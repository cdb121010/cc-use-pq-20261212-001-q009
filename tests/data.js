import { readFileSync } from 'node:fs'
import { Lab } from '../desk/lab.js'
import { capture } from '../probe/session.js'
import { fingerprint } from '../lib/check.js'

const fixtures = JSON.parse(
  readFileSync(new URL('../samples/strips.json', import.meta.url), 'utf8')
)

export const study = fixtures.reference.study

export function sample(name, overrides = {}) {
  return { ...structuredClone(fixtures[name]), ...overrides }
}

export function packet(name, overrides) {
  return capture(sample(name, overrides))
}

export function pair(t, name, path) {
  const db = new Lab(path)
  t.after(() => db.close())
  db.open(study, 'a', 45)
  db.record(study, 1, 'b', sample('reference'))
  const status = db.record(study, 2, 'c', sample(name))
  return { db, status }
}

export function envelope(t) {
  const { db, status } = pair(t, 'mask')
  db.rule(study, 3, 'd', status.token, 'north', 'r', 'accept', '已复查')
  db.seal(study, 4, 'e', status.token, 'chief')
  return db.issue(study)
}

export function rehash(envelope) {
  const { receipt, ...rest } = envelope
  return { ...rest, receipt: fingerprint(rest) }
}
