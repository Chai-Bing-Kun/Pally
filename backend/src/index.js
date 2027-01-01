/**
 * Pally 后端：Cloudflare Worker + D1
 *
 * 设计要点
 * 1. 消息流是"追加 + 游标"。每条消息写入时由 D1 分配自增 seq，客户端用 `seq > since` 增量拉取，
 *    拉取是幂等的（msg_id 唯一索引），重复投递不会产生重复消息。
 * 2. D1 只当日志中继，完整历史在各设备本地 SQLite。每小时 cron 调用 pruneGroup：
 *    只删除「所有活跃设备都已拉取到（last_seq 覆盖）」且「超过保留天数 / 超过行数上限」的消息，
 *    保证任何一台还在用的设备都不会因为清理而丢消息。
 * 3. 认证用群组加入码（token）的 SHA-256，明文只在创建群组时返回一次。
 */
import { readAdminConfig, handleAdmin } from './admin.js'

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type, x-group-token, authorization',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'cache-control': 'no-store'
}

const MAX_BODY_CHARS = 4000
const MAX_NAME_CHARS = 60
const MIN_PASSWORD_CHARS = 6
const SEED_ACCOUNT_COUNT = 9
const SEED_ACCOUNT_PREFIX = '临时账户'
const SEED_ACCOUNT_PASSWORD = '1123456'
const SESSION_TTL = 180 * 86400000
const ACTIVE_CLIENT_WINDOW = 180 * 86400000 // 180 天内同步过的设备才算"活跃"
const CLIENT_TTL = 365 * 86400000
const DEFAULT_RETENTION_DAYS = 14
const DEFAULT_MAX_ROWS = 2000
// 应用挂在自定义域名的 /app/pally 路径下；保留无前缀路由供 workers.dev 与本地调试使用。
const BASE_PATH = '/app/pally'

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: JSON_HEADERS })
const fail = (error, status = 400) => json({ error }, status)

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(24))
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const clampText = (value, max) => String(value ?? '').trim().slice(0, max)

async function readJson(request) {
  try {
    const data = await request.json()
    return data && typeof data === 'object' ? data : {}
  } catch {
    return null
  }
}

/** 校验群组加入码，返回 { group } 或 { error: Response } */
async function authorize(request, env, groupId) {
  const id = clampText(groupId, 64)
  if (!id) return { error: fail('missing_group', 400) }
  const group = await env.DB.prepare('SELECT * FROM groups WHERE id = ?').bind(id).first()
  if (!group) return { error: fail('group_not_found', 404) }
  const token = request.headers.get('x-group-token') || ''
  if (!token) return { error: fail('missing_token', 403) }
  const hash = await sha256Hex(token)
  if (!safeEqual(hash, group.token_hash)) return { error: fail('bad_token', 403) }
  return { group }
}

// ---------------------------------------------------------------- 账号

async function hashPassword(password, salt) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}:${password}`))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * 补齐 9 个模板账号（临时账户1 ~ 临时账户9，初始密码 1123456）。
 * 用固定的 slot id 做 INSERT OR IGNORE，所以重复调用不会覆盖用户改过的用户名和密码。
 */
async function ensureSeedAccounts(env) {
  // 只在首次初始化时补齐模板账号。后台删掉某个模板账号后，不能在下一次登录时被悄悄重建。
  const seeded = await env.DB.prepare("SELECT value FROM settings WHERE key = 'seed_done'").first()
  if (seeded) return
  const now = Date.now()
  for (let slot = 1; slot <= SEED_ACCOUNT_COUNT; slot++) {
    const id = `slot-${slot}`
    const existing = await env.DB.prepare('SELECT id FROM accounts WHERE id = ?').bind(id).first()
    if (existing) continue
    const salt = randomToken().slice(0, 16)
    await env.DB
      .prepare('INSERT OR IGNORE INTO accounts (id, username, password_hash, salt, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, `${SEED_ACCOUNT_PREFIX}${slot}`, await hashPassword(SEED_ACCOUNT_PASSWORD, salt), salt, now, now)
      .run()
  }
  await env.DB.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('seed_done', ?)").bind(String(now)).run()
}

async function login(request, env) {
  await ensureSeedAccounts(env)
  const payload = await readJson(request)
  if (!payload) return fail('bad_json', 400)

  const username = clampText(payload.username, MAX_NAME_CHARS)
  const password = String(payload.password ?? '')
  if (!username || !password) return fail('missing_credentials', 400)

  const account = await env.DB.prepare('SELECT * FROM accounts WHERE username = ?').bind(username).first()
  if (!account) return fail('bad_credentials', 401)

  const hash = await hashPassword(password, account.salt)
  if (!safeEqual(hash, account.password_hash)) return fail('bad_credentials', 401)

  const token = randomToken() + randomToken()
  const now = Date.now()
  await env.DB
    .prepare('INSERT INTO account_sessions (token, account_id, created_at, last_seen_at) VALUES (?, ?, ?, ?)')
    .bind(token, account.id, now, now)
    .run()

  return json({ token, account: { id: account.id, username: account.username } })
}

/** 校验会话 token，返回 { account } 或 { error } */
async function requireAccount(request, env) {
  const header = request.headers.get('authorization') || ''
  const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''
  if (!token) return { error: fail('missing_session', 401) }

  const session = await env.DB.prepare('SELECT * FROM account_sessions WHERE token = ?').bind(token).first()
  if (!session) return { error: fail('invalid_session', 401) }
  if (Date.now() - session.last_seen_at > SESSION_TTL) {
    await env.DB.prepare('DELETE FROM account_sessions WHERE token = ?').bind(token).run()
    return { error: fail('session_expired', 401) }
  }

  const account = await env.DB
    .prepare('SELECT id, username FROM accounts WHERE id = ?')
    .bind(session.account_id)
    .first()
  if (!account) return { error: fail('invalid_session', 401) }

  await env.DB.prepare('UPDATE account_sessions SET last_seen_at = ? WHERE token = ?').bind(Date.now(), token).run()
  return { account, token }
}

async function currentAccount(request, env) {
  const { account, error } = await requireAccount(request, env)
  if (error) return error
  return json({ account })
}

/** 只能修改自己这个账号的用户名 / 密码 */
async function updateAccount(request, env) {
  const { account, error } = await requireAccount(request, env)
  if (error) return error

  const payload = await readJson(request)
  if (!payload) return fail('bad_json', 400)

  const username = payload.username === undefined ? account.username : clampText(payload.username, MAX_NAME_CHARS)
  if (!username) return fail('empty_username', 400)

  const password = payload.password === undefined ? '' : String(payload.password)
  if (password && password.length < MIN_PASSWORD_CHARS) return fail('password_too_short', 400)

  if (username !== account.username) {
    const clash = await env.DB
      .prepare('SELECT id FROM accounts WHERE username = ? AND id <> ?')
      .bind(username, account.id)
      .first()
    if (clash) return fail('username_taken', 409)
  }

  const now = Date.now()
  if (password) {
    const salt = randomToken().slice(0, 16)
    await env.DB
      .prepare('UPDATE accounts SET username = ?, password_hash = ?, salt = ?, updated_at = ? WHERE id = ?')
      .bind(username, await hashPassword(password, salt), salt, now, account.id)
      .run()
  } else {
    await env.DB.prepare('UPDATE accounts SET username = ?, updated_at = ? WHERE id = ?').bind(username, now, account.id).run()
  }

  return json({ account: { id: account.id, username } })
}

async function logout(request, env) {
  const header = request.headers.get('authorization') || ''
  const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''
  if (token) await env.DB.prepare('DELETE FROM account_sessions WHERE token = ?').bind(token).run()
  return json({ ok: true })
}

// ---------------------------------------------------------------- 群组

async function createGroup(request, env) {
  const payload = await readJson(request)
  if (!payload) return fail('bad_json', 400)
  const name = clampText(payload.name, MAX_NAME_CHARS) || '未命名群组'
  const id = crypto.randomUUID()
  const token = randomToken()
  const now = Date.now()
  await env.DB
    .prepare('INSERT INTO groups (id, name, token_hash, created_at, retention_days, max_rows) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, name, await sha256Hex(token), now, DEFAULT_RETENTION_DAYS, DEFAULT_MAX_ROWS)
    .run()
  return json({ groupId: id, name, token, retentionDays: DEFAULT_RETENTION_DAYS })
}

async function lookupGroup(request, env) {
  const payload = await readJson(request)
  if (!payload) return fail('bad_json', 400)
  const { group, error } = await authorize(request, env, payload.groupId)
  if (error) return error
  const head = await headSeq(env, group.id)
  return json({ groupId: group.id, name: group.name, retentionDays: group.retention_days, ...head })
}

async function headSeq(env, groupId) {
  const row = await env.DB
    .prepare('SELECT COALESCE(MIN(seq), 0) AS oldestSeq, COALESCE(MAX(seq), 0) AS latestSeq, COUNT(*) AS count FROM messages WHERE group_id = ?')
    .bind(groupId)
    .first()
  return { oldestSeq: row.oldestSeq, latestSeq: row.latestSeq, count: row.count }
}

// ---------------------------------------------------------------- 消息

async function listMessages(request, env, url) {
  const groupId = url.searchParams.get('groupId')
  const { group, error } = await authorize(request, env, groupId)
  if (error) return error

  const since = Math.max(0, Number(url.searchParams.get('since') || 0) || 0)
  const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit') || 200) || 200))

  const rows = await env.DB
    .prepare('SELECT seq, msg_id, client_id, sender_name, body, created_at FROM messages WHERE group_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?')
    .bind(group.id, since, limit)
    .all()

  const head = await headSeq(env, group.id)
  const messages = (rows.results || []).map((row) => ({
    seq: row.seq,
    msgId: row.msg_id,
    clientId: row.client_id,
    senderName: row.sender_name,
    body: row.body,
    createdAt: row.created_at
  }))

  return json({
    messages,
    cursor: messages.length ? messages[messages.length - 1].seq : since,
    hasMore: messages.length === limit,
    oldestSeq: head.oldestSeq,
    latestSeq: head.latestSeq
  })
}

async function postMessage(request, env) {
  const payload = await readJson(request)
  if (!payload) return fail('bad_json', 400)
  const { group, error } = await authorize(request, env, payload.groupId)
  if (error) return error

  const msgId = clampText(payload.msgId, 64)
  const body = clampText(payload.body, MAX_BODY_CHARS)
  const clientId = clampText(payload.clientId, 64)
  if (!msgId) return fail('missing_msg_id', 400)
  if (!body) return fail('empty_body', 400)
  if (!clientId) return fail('missing_client_id', 400)

  const senderName = clampText(payload.senderName, MAX_NAME_CHARS) || '匿名'
  const createdAt = Number(payload.createdAt) || Date.now()
  const now = Date.now()

  // 幂等：同一台设备重发同一条消息（弱网重试）只会落库一次
  await env.DB
    .prepare('INSERT INTO messages (group_id, msg_id, client_id, sender_name, body, created_at, received_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(group_id, msg_id) DO NOTHING')
    .bind(group.id, msgId, clientId, senderName, body, createdAt, now)
    .run()

  const row = await env.DB
    .prepare('SELECT seq FROM messages WHERE group_id = ? AND msg_id = ?')
    .bind(group.id, msgId)
    .first()

  return json({ seq: row ? row.seq : 0, receivedAt: now })
}

/**
 * 设备同步确认：上报本机已经拉到的最大 seq。
 * pruneGroup 用 last_seq 的最小值判断消息是否"全网已送达"。
 */
async function ackClient(request, env) {
  const payload = await readJson(request)
  if (!payload) return fail('bad_json', 400)
  const { group, error } = await authorize(request, env, payload.groupId)
  if (error) return error

  const clientId = clampText(payload.clientId, 64)
  if (!clientId) return fail('missing_client_id', 400)
  const name = clampText(payload.name, MAX_NAME_CHARS) || '匿名'
  const lastSeq = Math.max(0, Number(payload.lastSeq) || 0)

  await env.DB
    .prepare('INSERT INTO clients (group_id, client_id, name, last_seq, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(group_id, client_id) DO UPDATE SET name = excluded.name, last_seq = MAX(clients.last_seq, excluded.last_seq), updated_at = excluded.updated_at')
    .bind(group.id, clientId, name, lastSeq, Date.now())
    .run()

  const head = await headSeq(env, group.id)
  return json({ ok: true, ...head })
}

async function stats(request, env, url) {
  const { group, error } = await authorize(request, env, url.searchParams.get('groupId'))
  if (error) return error
  const head = await headSeq(env, group.id)
  const clients = await env.DB.prepare('SELECT COUNT(*) AS n FROM clients WHERE group_id = ?').bind(group.id).first()
  return json({ ...head, clients: clients.n, retentionDays: group.retention_days, maxRows: group.max_rows })
}

// ---------------------------------------------------------------- 空间回收

/**
 * 计算并删除可安全丢弃的消息。
 *
 * safeSeq = 所有活跃设备 last_seq 的最小值（没有活跃设备时视为全部已送达）。
 * 只有 seq <= safeSeq 且 created_at 早于保留期 / 超出 max_rows 的消息才会被删除，
 * 因此离线设备只要还在 180 天内同步过，就永远不会被清理掉还没收到的消息。
 */
async function pruneGroup(env, group) {
  const now = Date.now()
  const cutoff = now - group.retention_days * 86400000

  const minRow = await env.DB
    .prepare('SELECT MIN(last_seq) AS minSeq FROM clients WHERE group_id = ? AND updated_at >= ?')
    .bind(group.id, now - ACTIVE_CLIENT_WINDOW)
    .first()

  const head = await env.DB
    .prepare('SELECT COALESCE(MAX(seq), 0) AS latestSeq, COUNT(*) AS count FROM messages WHERE group_id = ?')
    .bind(group.id)
    .first()

  const safeSeq = minRow && minRow.minSeq !== null ? Math.min(minRow.minSeq, head.latestSeq) : head.latestSeq

  let deleted = 0
  if (safeSeq > 0) {
    const byAge = await env.DB
      .prepare('DELETE FROM messages WHERE group_id = ? AND seq <= ? AND created_at < ?')
      .bind(group.id, safeSeq, cutoff)
      .run()
    deleted += byAge.meta?.changes || 0

    if (head.count > group.max_rows) {
      const overflow = Math.min(head.count - group.max_rows, 5000)
      const byRows = await env.DB
        .prepare('DELETE FROM messages WHERE seq IN (SELECT seq FROM messages WHERE group_id = ? AND seq <= ? ORDER BY seq ASC LIMIT ?)')
        .bind(group.id, safeSeq, overflow)
        .run()
      deleted += byRows.meta?.changes || 0
    }
  }

  await env.DB.prepare('DELETE FROM clients WHERE updated_at < ?').bind(now - CLIENT_TTL).run()
  return deleted
}

async function pruneAll(env) {
  const groups = await env.DB.prepare('SELECT * FROM groups').all()
  let total = 0
  for (const group of groups.results || []) {
    total += await pruneGroup(env, group)
  }
  return total
}

// ---------------------------------------------------------------- 路由

async function route(request, env) {
  const url = new URL(request.url)
  const rawPath = url.pathname.replace(/\/+$/, '') || '/'
  const path = rawPath.startsWith(`${BASE_PATH}/`) ? rawPath.slice(BASE_PATH.length) || '/' : rawPath
  const method = request.method

  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: JSON_HEADERS })

  if (path === '/api/health') return json({ ok: true, time: Date.now() })
  if (path === '/api/accounts/login' && method === 'POST') return login(request, env)
  if (path === '/api/accounts/me' && method === 'GET') return currentAccount(request, env)
  if (path === '/api/accounts/update' && method === 'POST') return updateAccount(request, env)
  if (path === '/api/accounts/logout' && method === 'POST') return logout(request, env)
  if (path === '/api/groups' && method === 'POST') return createGroup(request, env)
  if (path === '/api/groups/lookup' && method === 'POST') return lookupGroup(request, env)
  if (path === '/api/messages' && method === 'GET') return listMessages(request, env, url)
  if (path === '/api/messages' && method === 'POST') return postMessage(request, env)
  if (path === '/api/sync/ack' && method === 'POST') return ackClient(request, env)
  if (path === '/api/stats' && method === 'GET') return stats(request, env, url)
  if (path === '/api/prune' && method === 'POST') return json({ deleted: await pruneAll(env) })

  return fail('not_found', 404)
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url)
      const rawPath = url.pathname.replace(/\/+$/, '') || '/'
      const underBase = rawPath === BASE_PATH || rawPath.startsWith(`${BASE_PATH}/`)
      const path = rawPath === BASE_PATH
        ? '/'
        : rawPath.startsWith(`${BASE_PATH}/`)
          ? rawPath.slice(BASE_PATH.length) || '/'
          : rawPath
      const apiPath = rawPath.replace(/\/+$/, '') || '/'
      const isApi = apiPath === '/api' || apiPath.startsWith('/api/') || apiPath === `${BASE_PATH}/api` || apiPath.startsWith(`${BASE_PATH}/api/`)

      // 管理后台：入口路径来自 Worker secret（ADMIN_PATH），未配置时后台完全不启用。
      const adminCfg = readAdminConfig(env, BASE_PATH)
      if (adminCfg) {
        const adminPath = `/${adminCfg.path}`
        if (path === adminPath || path.startsWith(`${adminPath}/`)) {
          const sub = path.slice(adminPath.length).replace(/^\/+/, '')
          return await handleAdmin(request, env, url, sub, adminCfg, {
            sha256Hex,
            safeEqual,
            randomToken,
            clampText,
            readJson,
            hashPassword,
            MIN_PASSWORD_CHARS,
            MAX_NAME_CHARS
          })
        }
      }

      // API 请求（含旧 workers.dev 根路径）始终由 Worker 处理。
      if (isApi) return await route(request, env)

      // 其余路径只有 /app/pally 前缀属于本应用，交给静态资源；不占用域名下其他路径。
      if (!underBase) return fail('not_found', 404)
      if (url.pathname === BASE_PATH) return Response.redirect(`${url.origin}${BASE_PATH}/`, 308)
      if (!env.ASSETS) return fail('not_found', 404)

      const asset = await env.ASSETS.fetch(request)
      if (asset.status !== 404) return asset
      // H5 使用前端路由时，页面刷新回退到应用首页；API 404 不在此处理。
      if (request.method === 'GET' && String(request.headers.get('accept') || '').includes('text/html')) {
        return env.ASSETS.fetch(new Request(`${url.origin}${BASE_PATH}/index.html`, { method: 'GET' }))
      }
      return asset
    } catch (error) {
      return fail(`internal_error: ${error?.message || error}`, 500)
    }
  },

  // 每小时清理一次：把已经全网送达、且过期的消息从 D1 里删掉，腾出 5GB 配额
  async scheduled(controller, env) {
    await pruneAll(env)
  }
}
