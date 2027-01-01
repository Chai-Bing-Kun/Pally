-- 账号体系：登录用，账号数据只存在云端 D1，客户端不落地任何账号/密码
--
-- accounts         : 账号。9 个模板账号由 Worker 在首次登录时自动补齐（见 src/index.js 的 ensureSeedAccounts）
-- account_sessions : 登录会话。客户端只保存会话 token，账号信息每次从服务端读取
CREATE TABLE IF NOT EXISTS accounts (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  salt          TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS account_sessions (
  token        TEXT PRIMARY KEY,
  account_id   TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_account ON account_sessions (account_id);
