-- Pally 初始表结构（Cloudflare D1 / SQLite）
--
-- groups    : 群组，token_hash 是加入码的 SHA-256，加入码只在创建时返回一次
-- messages  : 消息中继表。seq 是自增的服务端游标，客户端靠 seq > cursor 增量拉取
-- clients   : 每台设备的同步游标（last_seq），服务端据此判断"哪些消息已经所有设备都收到"
--
-- 空间策略：D1 只做"中继"，完整历史留在各设备本地。
-- 清理时只会删除 last_seq 已经覆盖、并且超过保留天数的消息（见 src/index.js 的 pruneGroup）。
CREATE TABLE IF NOT EXISTS groups (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  token_hash     TEXT NOT NULL,
  created_at     INTEGER NOT NULL,
  retention_days INTEGER NOT NULL DEFAULT 14,
  max_rows       INTEGER NOT NULL DEFAULT 2000
);

CREATE TABLE IF NOT EXISTS messages (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id    TEXT NOT NULL,
  msg_id      TEXT NOT NULL,
  client_id   TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  body        TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  received_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_group_msgid ON messages (group_id, msg_id);
CREATE INDEX IF NOT EXISTS idx_messages_group_seq ON messages (group_id, seq);
CREATE INDEX IF NOT EXISTS idx_messages_created ON messages (created_at);

CREATE TABLE IF NOT EXISTS clients (
  group_id   TEXT NOT NULL,
  client_id  TEXT NOT NULL,
  name       TEXT NOT NULL,
  last_seq   INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, client_id)
);

CREATE INDEX IF NOT EXISTS idx_clients_group ON clients (group_id, updated_at);
