-- 管理后台：管理员会话、登录限速、一次性初始化标记
--
-- admin_sessions        : 管理员登录会话。只保存会话 token 的 SHA-256 与 CSRF token；
--                         管理员密码来自 Worker secret（ADMIN_PASSWORD），不进数据库。
-- admin_login_attempts  : 按来源 IP 哈希统计失败次数，用于登录限速/临时锁定。
-- settings              : 键值配置。seed_done 用来保证 9 个模板账号只在首次登录时补齐，
--                         后台删除某个模板账号后不会被下一次登录自动重建。
CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash   TEXT PRIMARY KEY,
  csrf_token   TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires ON admin_sessions (expires_at);

CREATE TABLE IF NOT EXISTS admin_login_attempts (
  key               TEXT PRIMARY KEY,
  failed_count      INTEGER NOT NULL DEFAULT 0,
  window_started_at INTEGER NOT NULL,
  locked_until      INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
