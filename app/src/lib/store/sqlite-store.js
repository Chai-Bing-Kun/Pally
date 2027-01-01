const DB_NAME = 'pally'
const DB_PATH = '_doc/pally.db'

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS messages (
     group_id    TEXT NOT NULL,
     msg_id      TEXT NOT NULL,
     client_id   TEXT NOT NULL,
     sender_name TEXT NOT NULL,
     body        TEXT NOT NULL,
     created_at  INTEGER NOT NULL,
     seq         INTEGER NOT NULL DEFAULT 0,
     status      TEXT NOT NULL DEFAULT 'sent',
     PRIMARY KEY (group_id, msg_id)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_messages_group_seq ON messages (group_id, seq)`,
  `CREATE INDEX IF NOT EXISTS idx_messages_group_status ON messages (group_id, status)`,
  `CREATE TABLE IF NOT EXISTS kv (
     k TEXT PRIMARY KEY,
     v TEXT NOT NULL
   )`
]

let opened = false

const quote = (value) => `'${String(value ?? '').replace(/'/g, "''")}'`
const num = (value) => String(Math.trunc(Number(value) || 0))

function ensureOpen() {
  if (opened) return Promise.resolve()
  return new Promise((resolve, reject) => {
    try {
      if (plus.sqlite.isOpenDatabase({ name: DB_NAME, path: DB_PATH })) {
        opened = true
        return resolve()
      }
    } catch (e) {
      // 未打开过时 isOpenDatabase 可能抛错，忽略后继续 openDatabase
    }
    plus.sqlite.openDatabase({
      name: DB_NAME,
      path: DB_PATH,
      success: () => {
        opened = true
        resolve()
      },
      fail: (err) => reject(new Error(`sqlite_open_failed: ${JSON.stringify(err)}`))
    })
  })
}

function execute(sql) {
  return ensureOpen().then(
    () =>
      new Promise((resolve, reject) => {
        plus.sqlite.executeSql({
          name: DB_NAME,
          sql,
          success: () => resolve(),
          fail: (err) => reject(new Error(`sqlite_exec_failed: ${JSON.stringify(err)} | ${sql.slice(0, 160)}`))
        })
      })
  )
}

function select(sql) {
  return ensureOpen().then(
    () =>
      new Promise((resolve, reject) => {
        plus.sqlite.selectSql({
          name: DB_NAME,
          sql,
          success: (rows) => resolve(rows || []),
          fail: (err) => reject(new Error(`sqlite_select_failed: ${JSON.stringify(err)} | ${sql.slice(0, 160)}`))
        })
      })
  )
}

function toRecord(row) {
  return {
    groupId: row.group_id,
    msgId: row.msg_id,
    clientId: row.client_id,
    senderName: row.sender_name,
    body: row.body,
    createdAt: Number(row.created_at) || 0,
    seq: Number(row.seq) || 0,
    status: row.status
  }
}

/**
 * App 端本地库：真 SQLite 文件（_doc/pally.db），应用卸载前一直保留。
 * 全部历史留在这里，服务器（D1）只做中继。
 */
export function createLocalStore(namespace) {
  const kvKey = (key) => `${namespace}:${key}`

  return {
    kind: 'sqlite',

    async init() {
      await ensureOpen()
      for (const statement of SCHEMA) await execute(statement)
    },

    async upsertMessages(messages) {
      if (!messages || !messages.length) return 0
      let changed = 0
      for (const message of messages) {
        if (!message.groupId || !message.msgId) continue
        const hasSeq = Number(message.seq) > 0
        await execute(
          `INSERT OR IGNORE INTO messages (group_id, msg_id, client_id, sender_name, body, created_at, seq, status)
           VALUES (${quote(message.groupId)}, ${quote(message.msgId)}, ${quote(message.clientId)}, ${quote(
            message.senderName
          )}, ${quote(message.body)}, ${num(message.createdAt)}, ${num(message.seq)}, ${quote(
            hasSeq ? 'sent' : 'pending'
          )})`
        )
        if (hasSeq) {
          await execute(
            `UPDATE messages SET seq = ${num(message.seq)}, status = 'sent'
             WHERE group_id = ${quote(message.groupId)} AND msg_id = ${quote(message.msgId)} AND seq < ${num(message.seq)}`
          )
        }
        changed++
      }
      return changed
    },

    async listMessages(groupId, limit = 200) {
      const rows = await select(
        `SELECT * FROM (
           SELECT * FROM messages WHERE group_id = ${quote(groupId)} ORDER BY seq DESC, created_at DESC LIMIT ${num(limit)}
         ) ORDER BY seq ASC, created_at ASC`
      )
      return rows.map(toRecord)
    },

    async countMessages(groupId) {
      const rows = await select(`SELECT COUNT(*) AS n FROM messages WHERE group_id = ${quote(groupId)}`)
      return Number(rows[0]?.n) || 0
    },

    async listPending(groupId) {
      const rows = await select(
        `SELECT * FROM messages WHERE group_id = ${quote(groupId)} AND status = 'pending' ORDER BY created_at ASC`
      )
      return rows.map(toRecord)
    },

    async markSent(groupId, msgId, seq) {
      await execute(
        `UPDATE messages SET seq = ${num(seq)}, status = 'sent'
         WHERE group_id = ${quote(groupId)} AND msg_id = ${quote(msgId)}`
      )
      return true
    },

    async getKV(key) {
      const rows = await select(`SELECT v FROM kv WHERE k = ${quote(kvKey(key))}`)
      return rows.length ? rows[0].v : null
    },

    async setKV(key, value) {
      await execute(
        `INSERT INTO kv (k, v) VALUES (${quote(kvKey(key))}, ${quote(value)}) ON CONFLICT(k) DO UPDATE SET v = excluded.v`
      )
    },

    async trimLocal(groupId, keep) {
      if (!keep) return 0
      const total = await this.countMessages(groupId)
      if (total <= keep) return 0
      const overflow = total - keep
      await execute(
        `DELETE FROM messages WHERE rowid IN (
           SELECT rowid FROM messages WHERE group_id = ${quote(groupId)} ORDER BY seq ASC, created_at ASC LIMIT ${num(overflow)}
         )`
      )
      return overflow
    },

    async clearGroup(groupId) {
      await execute(`DELETE FROM messages WHERE group_id = ${quote(groupId)}`)
      await execute(`DELETE FROM kv WHERE k LIKE ${quote(`${kvKey('')}%`)}`)
    }
  }
}
