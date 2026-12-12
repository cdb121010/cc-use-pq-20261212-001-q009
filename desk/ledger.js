import { DatabaseSync } from 'node:sqlite'
import { canonical, digest, ensure, fingerprint, id, numeric, readJson } from '../lib/check.js'

const schema = `
  CREATE TABLE IF NOT EXISTS packets(
    hash TEXT PRIMARY KEY,
    study TEXT NOT NULL,
    run TEXT NOT NULL,
    payload BLOB NOT NULL,
    UNIQUE(study,run)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS heads(
    study TEXT PRIMARY KEY,
    revision INTEGER NOT NULL,
    phase TEXT NOT NULL,
    state TEXT NOT NULL,
    tip TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS events(
    study TEXT NOT NULL,
    seq INTEGER NOT NULL,
    request TEXT NOT NULL,
    command TEXT NOT NULL,
    prior TEXT NOT NULL,
    hash TEXT NOT NULL,
    PRIMARY KEY(study,seq),
    UNIQUE(study,request)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS phase_order ON heads(phase,study);
`

export const genesis = '0'.repeat(64)

export function eventFor(study, seq, request, command, prior) {
  const data = {
    study: id(study, 'study'),
    seq: numeric(seq, 1, Number.MAX_SAFE_INTEGER, 'seq'),
    request: id(request, 'request'),
    command,
    prior
  }
  return { ...data, hash: fingerprint(data) }
}

function eventRow(row) {
  if (!row) return null
  return {
    ...row,
    command: readJson(row.command, 'event')
  }
}

export class Ledger {
  #db

  constructor(path) {
    this.#db = new DatabaseSync(path)
    try {
      this.#db.exec('PRAGMA busy_timeout=5000')
      this.#db.exec('PRAGMA journal_mode=WAL')
      this.#db.exec('PRAGMA synchronous=FULL')
      const version = this.#db.prepare('PRAGMA user_version').get().user_version
      ensure(version === 0 || version === 1, 'SCHEMA', '无法打开此版本的证据库')
      this.#db.exec(schema)
      if (version === 0) this.#db.exec('PRAGMA user_version=1')
    } catch (error) {
      this.#db.close()
      throw error
    }
  }

  close() {
    this.#db.close()
  }

  transaction(work, writable = true) {
    this.#db.exec(writable ? 'BEGIN IMMEDIATE' : 'BEGIN')
    try {
      const result = work()
      ensure(!(result instanceof Promise), 'ASYNC', '事务只接受同步操作')
      this.#db.exec('COMMIT')
      return result
    } catch (error) {
      this.#db.exec('ROLLBACK')
      throw error
    }
  }

  putPacket(proof, bytes) {
    const { study, run } = proof.header
    const old = this.#db.prepare(
      'SELECT hash FROM packets WHERE study=? AND run=?'
    ).get(study, run)
    if (old) {
      ensure(old.hash === proof.hash, 'RUN_CONFLICT', '同研究运行号对应不同证据', { run })
      this.packet(old.hash)
      return
    }
    this.#db.prepare(
      'INSERT INTO packets(hash,study,run,payload) VALUES(?,?,?,?)'
    ).run(proof.hash, study, run, bytes)
  }

  packet(hash) {
    ensure(typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash),
      'HASH', '无效的来件摘要')
    const row = this.#db.prepare(
      'SELECT payload FROM packets WHERE hash=?'
    ).get(hash)
    ensure(row, 'NO_PACKET', '原始来件不存在', { hash })
    const bytes = Buffer.from(row.payload)
    ensure(digest(bytes) === hash, 'DAMAGED', '原始来件发生变化', { hash })
    return bytes
  }

  head(study) {
    const row = this.#db.prepare(
      'SELECT revision,phase,state,tip FROM heads WHERE study=?'
    ).get(id(study, 'study'))
    if (!row) return null
    const state = readJson(row.state, 'head')
    ensure(state.revision === row.revision && state.study === study &&
      state.phase === row.phase, 'DAMAGED', '状态索引不一致')
    return { state, tip: row.tip }
  }

  request(study, request) {
    const row = this.#db.prepare(
      'SELECT * FROM events WHERE study=? AND request=?'
    ).get(study, request)
    return eventRow(row)
  }

  events(study, end = Number.MAX_SAFE_INTEGER) {
    const rows = this.#db.prepare(
      'SELECT * FROM events WHERE study=? AND seq<=? ORDER BY seq'
    ).all(study, end)
    return rows.map(eventRow)
  }

  queue(phase, after, limit) {
    numeric(limit, 1, 100, 'limit')
    if (after !== '') id(after, 'after')
    const rows = this.#db.prepare(
      'SELECT study,revision,phase FROM heads WHERE phase=? AND study>? ORDER BY study LIMIT ?'
    ).all(phase, after, limit)
    return rows.map(row => ({ ...row }))
  }

  append(event) {
    const sql = 'INSERT INTO events(study,seq,request,command,prior,hash) VALUES (?,?,?,?,?,?)'
    this.#db.prepare(sql).run(
      event.study,
      event.seq,
      event.request,
      canonical(event.command),
      event.prior,
      event.hash
    )
  }

  save(state, tip) {
    const sql = `
      INSERT INTO heads(study,revision,phase,state,tip) VALUES (?,?,?,?,?)
      ON CONFLICT(study) DO UPDATE SET
        revision=excluded.revision,
        phase=excluded.phase,
        state=excluded.state,
        tip=excluded.tip
    `
    this.#db.prepare(sql).run(
      state.study,
      state.revision,
      state.phase,
      canonical(state),
      tip
    )
  }
}
