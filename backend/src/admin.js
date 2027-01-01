/**
 * Pally 管理后台（独立入口）
 *
 * 入口路径与管理员密码都来自 Worker secret：
 *   ADMIN_PATH     : 后台路径段（[A-Za-z0-9_-]{6,64}），例如 /app/pally/<ADMIN_PATH>/
 *   ADMIN_PASSWORD : 管理员密码（至少 10 位）
 * 两者任一缺失或不合规时后台整体不启用，普通页面不受影响。
 *
 * 安全设计：
 *   - 入口放在不可猜的路径段下，且后台 API 不会返回通配 CORS 头
 *   - 管理员会话只保存 token 的 SHA-256；Cookie 为 HttpOnly + SameSite=Strict，12 小时过期
 *   - 所有写操作要求会话绑定的 CSRF token（x-admin-csrf 头）并校验 Origin
 *   - 同一 IP 连续 5 次密码错误锁定 15 分钟
 *   - 用户密码沿用现有 SHA-256(salt:password) 格式，后台只能重置、不能查看明文
 */
import ADMIN_HTML from './admin.html'

export const ADMIN_COOKIE = 'pally_admin'
const ADMIN_SESSION_TTL = 12 * 3600 * 1000
const ADMIN_LOGIN_WINDOW = 15 * 60 * 1000
const ADMIN_LOGIN_MAX_FAILS = 5
const ADMIN_LOGIN_LOCK = 15 * 60 * 1000

const ADMIN_JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY'
}

const ADMIN_HTML_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
}

const RESERVED_PATHS = new Set(['api', 'assets', 'static', 'index.html'])

const adminJson = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { ...ADMIN_JSON_HEADERS, ...extra } })
const adminFail = (error, status = 400, extra = {}) => adminJson({ error }, status, extra)

/** 读取并校验后台配置；不合规则返回 null（后台不启用） */
export function readAdminConfig(env, basePath) {
  const password = String(env.ADMIN_PASSWORD || '')
  const path = String(env.ADMIN_PATH || '').replace(/^\/+|\/+$/g, '')
  if (!password || password.length < 10) return null
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(path)) return null
  if (path.startsWith('api') || RESERVED_PATHS.has(path.toLowerCase())) return null
  return { password, path, basePath, prefix: `${basePath}/${path}` }
}

function parseCookies(header) {
  const out = {}
  for (const part of String(header || '').split(';')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    const key = part.slice(0, index).trim()
    if (key) out[key] = part.slice(index + 1).trim()
  }
  return out
}

function sameOrigin(request, url) {
  const origin = request.headers.get('origin')
  if (origin) {
    try {
      if (new URL(origin).host === url.host) return true
    } catch {}
    return false
  }
  const referer = request.headers.get('referer')
  if (referer) {
    try {
      if (new URL(referer).host === url.host) return true
    } catch {}
    return false
  }
  return true
}

const firstValue = (row) => (row ? Number(Object.values(row)[0]) || 0 : 0)

function getPaging(url, defaultSize = 20, maxSize = 100) {
  const page = Math.max(1, Math.floor(Number(url.searchParams.get('page') || 1)) || 1)
  const pageSize = Math.min(maxSize, Math.max(1, Math.floor(Number(url.searchParams.get('pageSize') || defaultSize)) || defaultSize))
  return { page, pageSize, offset: (page - 1) * pageSize }
}

const likePattern = (q) => `%${String(q).replace(/[\\%_]/g, '\\$&')}%`

export async function handleAdmin(request, env, url, sub, cfg, helpers) {
  const { sha256Hex, safeEqual, randomToken, clampText, readJson, hashPassword, MIN_PASSWORD_CHARS, MAX_NAME_CHARS } = helpers
  const method = request.method

  // 没有会话的跨域写请求直接拒绝；读接口也仅同源可用（后台不返回 CORS 头）
  if (sub === '' || sub === '/') {
    if (method !== 'GET' && method !== 'HEAD') return adminFail('method_not_allowed', 405)
    return new Response(ADMIN_HTML, { status: 200, headers: ADMIN_HTML_HEADERS })
  }
  if (!sub.startsWith('api/')) return adminFail('not_found', 404)
  if (method !== 'GET' && method !== 'HEAD' && !sameOrigin(request, url)) return adminFail('bad_origin', 403)

  const api = sub.slice(4)

  const authenticate = async ({ requireCsrf = true } = {}) => {
    const token = parseCookies(request.headers.get('cookie'))[ADMIN_COOKIE] || ''
    if (!/^[0-9a-f]{64}$/.test(token)) return { error: adminFail('unauthorized', 401) }
    const tokenHash = await sha256Hex(token)
    const now = Date.now()
    const session = await env.DB.prepare('SELECT * FROM admin_sessions WHERE token_hash = ?').bind(tokenHash).first()
    if (!session) return { error: adminFail('unauthorized', 401) }
    if (session.expires_at <= now) {
      await env.DB.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').bind(tokenHash).run()
      return { error: adminFail('unauthorized', 401) }
    }
    if (requireCsrf && method !== 'GET' && method !== 'HEAD') {
      if (!safeEqual(request.headers.get('x-admin-csrf') || '', session.csrf_token)) return { error: adminFail('bad_csrf', 403) }
    }
    await env.DB.prepare('UPDATE admin_sessions SET last_seen_at = ? WHERE token_hash = ?').bind(now, tokenHash).run()
    return { session, tokenHash }
  }

  const clearCookie = `${ADMIN_COOKIE}=; Path=${cfg.prefix}; Max-Age=0; HttpOnly; SameSite=Strict${url.protocol === 'https:' ? '; Secure' : ''}`

  // ------------------------------------------------------------ 公开（需登录）接口

  if (api === 'login' && method === 'POST') {
    const now = Date.now()
    const ip = request.headers.get('cf-connecting-ip') || 'unknown'
    const key = await sha256Hex(`pally-admin-login|${ip}`)
    const attempt = await env.DB.prepare('SELECT * FROM admin_login_attempts WHERE key = ?').bind(key).first()
    if (attempt && attempt.locked_until > now) {
      const retryAfter = Math.ceil((attempt.locked_until - now) / 1000)
      return adminJson({ error: 'too_many_attempts', retryAfter }, 429, { 'retry-after': String(retryAfter) })
    }

    const payload = await readJson(request)
    if (!payload) return adminFail('bad_json', 400)
    const password = String(payload.password ?? '')
    const ok = safeEqual(await sha256Hex(password), await sha256Hex(cfg.password))
    if (!ok) {
      const sameWindow = attempt && now - attempt.window_started_at < ADMIN_LOGIN_WINDOW
      const windowStarted = sameWindow ? attempt.window_started_at : now
      const failed = (sameWindow ? attempt.failed_count : 0) + 1
      const lockedUntil = failed >= ADMIN_LOGIN_MAX_FAILS ? now + ADMIN_LOGIN_LOCK : 0
      await env.DB
        .prepare('INSERT INTO admin_login_attempts (key, failed_count, window_started_at, locked_until) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET failed_count = excluded.failed_count, window_started_at = excluded.window_started_at, locked_until = excluded.locked_until')
        .bind(key, failed, windowStarted, lockedUntil)
        .run()
      return adminFail('invalid_password', 401)
    }

    await env.DB.prepare('DELETE FROM admin_login_attempts WHERE key = ?').bind(key).run()
    await env.DB.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?').bind(now).run()

    const token = randomToken() + randomToken().slice(0, 16)
    const csrf = randomToken()
    const expiresAt = now + ADMIN_SESSION_TTL
    await env.DB
      .prepare('INSERT INTO admin_sessions (token_hash, csrf_token, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)')
      .bind(await sha256Hex(token), csrf, now, expiresAt, now)
      .run()
    const cookie = `${ADMIN_COOKIE}=${token}; Path=${cfg.prefix}; Max-Age=${Math.floor(ADMIN_SESSION_TTL / 1000)}; HttpOnly; SameSite=Strict${url.protocol === 'https:' ? '; Secure' : ''}`
    return adminJson({ ok: true, csrfToken: csrf, expiresAt }, 200, { 'set-cookie': cookie })
  }

  if (api === 'session' && method === 'GET') {
    const auth = await authenticate({ requireCsrf: false })
    if (auth.error) return adminJson({ authenticated: false })
    return adminJson({ authenticated: true, csrfToken: auth.session.csrf_token, expiresAt: auth.session.expires_at })
  }

  if (api === 'logout' && method === 'POST') {
    const auth = await authenticate()
    if (auth.error) return auth.error
    await env.DB.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').bind(auth.tokenHash).run()
    return adminJson({ ok: true }, 200, { 'set-cookie': clearCookie })
  }

  // ------------------------------------------------------------ 需要管理员会话

  const auth = await authenticate()
  if (auth.error) return auth.error

  // ---------- 概览
  if (api === 'overview' && method === 'GET') {
    const counts = await env.DB
      .prepare(`SELECT
        (SELECT COUNT(*) FROM accounts) AS accounts,
        (SELECT COUNT(*) FROM account_sessions) AS sessions,
        (SELECT COUNT(*) FROM groups) AS groups,
        (SELECT COUNT(*) FROM messages) AS messages,
        (SELECT COUNT(*) FROM clients) AS clients`)
      .first()
    const recent = await env.DB
      .prepare('SELECT m.seq, g.name AS group_name, m.sender_name, m.body, m.created_at FROM messages m LEFT JOIN groups g ON g.id = m.group_id ORDER BY m.seq DESC LIMIT 5')
      .all()

    // D1 不允许 PRAGMA page_count（SQLITE_AUTH），这里统计消息正文的实际字节数作为内容体积参考。
    const messageBytes = firstValue(
      await env.DB.prepare('SELECT COALESCE(SUM(LENGTH(CAST(body AS BLOB))), 0) FROM messages').first()
    )

    return adminJson({
      counts: {
        accounts: counts?.accounts || 0,
        sessions: counts?.sessions || 0,
        groups: counts?.groups || 0,
        messages: counts?.messages || 0,
        clients: counts?.clients || 0
      },
      database: { messageBytes },
      recentMessages: recent.results || [],
      now: Date.now()
    })
  }

  // ---------- 用户账号
  if (api === 'accounts' && method === 'GET') {
    const { page, pageSize, offset } = getPaging(url, 20, 100)
    const q = clampText(url.searchParams.get('q'), 60)
    const like = likePattern(q)
    const where = `WHERE (? = '' OR a.username LIKE ? ESCAPE '\\')`
    const totalRow = await env.DB.prepare(`SELECT COUNT(*) AS n FROM accounts a ${where}`).bind(q, like).first()
    const rows = await env.DB
      .prepare(`SELECT a.id, a.username, a.created_at, a.updated_at,
          (SELECT COUNT(*) FROM account_sessions s WHERE s.account_id = a.id) AS session_count,
          (SELECT MAX(s.last_seen_at) FROM account_sessions s WHERE s.account_id = a.id) AS last_seen_at
        FROM accounts a ${where}
        ORDER BY a.created_at ASC, a.id ASC LIMIT ? OFFSET ?`)
      .bind(q, like, pageSize, offset)
      .all()
    return adminJson({ items: rows.results || [], total: totalRow?.n || 0, page, pageSize })
  }

  if (api === 'accounts' && method === 'POST') {
    const payload = await readJson(request)
    if (!payload) return adminFail('bad_json', 400)
    const username = clampText(payload.username, MAX_NAME_CHARS)
    const password = String(payload.password ?? '')
    if (!username) return adminFail('empty_username', 400)
    if (password.length < MIN_PASSWORD_CHARS) return adminFail('password_too_short', 400)
    if (password.length > 200) return adminFail('password_too_long', 400)
    const clash = await env.DB.prepare('SELECT id FROM accounts WHERE username = ?').bind(username).first()
    if (clash) return adminFail('username_taken', 409)
    const id = `acc-${crypto.randomUUID()}`
    const salt = randomToken().slice(0, 16)
    const now = Date.now()
    await env.DB
      .prepare('INSERT INTO accounts (id, username, password_hash, salt, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, username, await hashPassword(password, salt), salt, now, now)
      .run()
    return adminJson({ ok: true, account: { id, username, created_at: now, updated_at: now, session_count: 0, last_seen_at: null } })
  }

  const accountMatch = /^accounts\/([^/]+)\/(password|rename|delete|logout)$/.exec(api)
  if (accountMatch && method === 'POST') {
    let id = ''
    try {
      id = decodeURIComponent(accountMatch[1])
    } catch {}
    if (!id) return adminFail('account_not_found', 404)
    const action = accountMatch[2]
    const exists = await env.DB.prepare('SELECT id FROM accounts WHERE id = ?').bind(id).first()
    if (!exists) return adminFail('account_not_found', 404)

    if (action === 'password') {
      const payload = await readJson(request)
      if (!payload) return adminFail('bad_json', 400)
      const password = String(payload.password ?? '')
      if (password.length < MIN_PASSWORD_CHARS) return adminFail('password_too_short', 400)
      if (password.length > 200) return adminFail('password_too_long', 400)
      const salt = randomToken().slice(0, 16)
      await env.DB
        .prepare('UPDATE accounts SET password_hash = ?, salt = ?, updated_at = ? WHERE id = ?')
        .bind(await hashPassword(password, salt), salt, Date.now(), id)
        .run()
      const sessions = await env.DB.prepare('DELETE FROM account_sessions WHERE account_id = ?').bind(id).run()
      return adminJson({ ok: true, revokedSessions: sessions.meta?.changes || 0 })
    }

    if (action === 'rename') {
      const payload = await readJson(request)
      if (!payload) return adminFail('bad_json', 400)
      const username = clampText(payload.username, MAX_NAME_CHARS)
      if (!username) return adminFail('empty_username', 400)
      const clash = await env.DB.prepare('SELECT id FROM accounts WHERE username = ? AND id <> ?').bind(username, id).first()
      if (clash) return adminFail('username_taken', 409)
      await env.DB.prepare('UPDATE accounts SET username = ?, updated_at = ? WHERE id = ?').bind(username, Date.now(), id).run()
      return adminJson({ ok: true })
    }

    if (action === 'delete') {
      await env.DB.prepare('DELETE FROM account_sessions WHERE account_id = ?').bind(id).run()
      await env.DB.prepare('DELETE FROM accounts WHERE id = ?').bind(id).run()
      return adminJson({ ok: true })
    }

    // logout：清除该账号全部登录会话
    const sessions = await env.DB.prepare('DELETE FROM account_sessions WHERE account_id = ?').bind(id).run()
    return adminJson({ ok: true, revokedSessions: sessions.meta?.changes || 0 })
  }

  // ---------- 用户登录会话（不返回 token）
  if (api === 'sessions' && method === 'GET') {
    const { page, pageSize, offset } = getPaging(url, 20, 100)
    const totalRow = await env.DB.prepare('SELECT COUNT(*) AS n FROM account_sessions').first()
    const rows = await env.DB
      .prepare(`SELECT s.account_id, a.username, s.created_at, s.last_seen_at
        FROM account_sessions s LEFT JOIN accounts a ON a.id = s.account_id
        ORDER BY s.last_seen_at DESC LIMIT ? OFFSET ?`)
      .bind(pageSize, offset)
      .all()
    return adminJson({ items: rows.results || [], total: totalRow?.n || 0, page, pageSize })
  }

  // ---------- 群组
  if (api === 'groups' && method === 'GET') {
    const { page, pageSize, offset } = getPaging(url, 20, 100)
    const q = clampText(url.searchParams.get('q'), 60)
    const like = likePattern(q)
    const where = `WHERE (? = '' OR g.name LIKE ? ESCAPE '\\')`
    const totalRow = await env.DB.prepare(`SELECT COUNT(*) AS n FROM groups g ${where}`).bind(q, like).first()
    const rows = await env.DB
      .prepare(`SELECT g.id, g.name, g.created_at, g.retention_days, g.max_rows,
          (SELECT COUNT(*) FROM messages m WHERE m.group_id = g.id) AS message_count,
          (SELECT COUNT(*) FROM clients c WHERE c.group_id = g.id) AS client_count
        FROM groups g ${where}
        ORDER BY g.created_at DESC LIMIT ? OFFSET ?`)
      .bind(q, like, pageSize, offset)
      .all()
    return adminJson({ items: rows.results || [], total: totalRow?.n || 0, page, pageSize })
  }

  // 修改群组名称：只改 groups.name，群组 ID、加入码哈希、消息与设备数据都保持不变
  const groupRenameMatch = /^groups\/([^/]+)\/rename$/.exec(api)
  if (groupRenameMatch && method === 'POST') {
    let id = ''
    try {
      id = decodeURIComponent(groupRenameMatch[1])
    } catch {}
    if (!id) return adminFail('group_not_found', 404)
    const payload = await readJson(request)
    if (!payload) return adminFail('bad_json', 400)
    const name = String(payload.name ?? '').trim()
    if (!name) return adminFail('empty_group_name', 400)
    if (name.length > MAX_NAME_CHARS) return adminFail('group_name_too_long', 400)
    const exists = await env.DB.prepare('SELECT id FROM groups WHERE id = ?').bind(id).first()
    if (!exists) return adminFail('group_not_found', 404)
    await env.DB.prepare('UPDATE groups SET name = ? WHERE id = ?').bind(name, id).run()
    return adminJson({ ok: true, id, name })
  }

  // ---------- 消息
  if (api === 'messages' && method === 'GET') {
    const { page, pageSize, offset } = getPaging(url, 20, 100)
    const groupId = clampText(url.searchParams.get('groupId'), 64)
    const q = clampText(url.searchParams.get('q'), 100)
    const like = likePattern(q)
    const where = `WHERE (? = '' OR m.group_id = ?) AND (? = '' OR m.body LIKE ? ESCAPE '\\' OR m.sender_name LIKE ? ESCAPE '\\')`
    const params = [groupId, groupId, q, like, like]
    const totalRow = await env.DB.prepare(`SELECT COUNT(*) AS n FROM messages m ${where}`).bind(...params).first()
    const rows = await env.DB
      .prepare(`SELECT m.seq, m.group_id, g.name AS group_name, m.msg_id, m.client_id, m.sender_name, m.body, m.created_at, m.received_at
        FROM messages m LEFT JOIN groups g ON g.id = m.group_id ${where}
        ORDER BY m.seq DESC LIMIT ? OFFSET ?`)
      .bind(...params, pageSize, offset)
      .all()
    return adminJson({ items: rows.results || [], total: totalRow?.n || 0, page, pageSize })
  }

  // 删除消息：支持单条（seqs 只有一项）或批量（一次最多 100 条）。
  // 只删除服务器 D1 中的记录，seq 不回收，后续新消息仍使用递增的 seq。
  if (api === 'messages/delete' && method === 'POST') {
    const payload = await readJson(request)
    if (!payload || !Array.isArray(payload.seqs)) return adminFail('bad_seqs', 400)
    if (!payload.seqs.length) return adminFail('missing_seqs', 400)
    if (payload.seqs.length > 100) return adminFail('too_many_seqs', 400)
    const seqs = [...new Set(payload.seqs.map((value) => Number(value)))]
    if (!seqs.length || seqs.some((seq) => !Number.isSafeInteger(seq) || seq <= 0)) {
      return adminFail('bad_seqs', 400)
    }
    const placeholders = seqs.map(() => '?').join(', ')
    const result = await env.DB.prepare(`DELETE FROM messages WHERE seq IN (${placeholders})`).bind(...seqs).run()
    return adminJson({ ok: true, deleted: result.meta?.changes || 0 })
  }

  // ---------- 设备同步游标
  if (api === 'clients' && method === 'GET') {
    const { page, pageSize, offset } = getPaging(url, 20, 100)
    const groupId = clampText(url.searchParams.get('groupId'), 64)
    const where = `WHERE (? = '' OR c.group_id = ?)`
    const totalRow = await env.DB.prepare(`SELECT COUNT(*) AS n FROM clients c ${where}`).bind(groupId, groupId).first()
    const rows = await env.DB
      .prepare(`SELECT c.group_id, g.name AS group_name, c.client_id, c.name, c.last_seq, c.updated_at
        FROM clients c LEFT JOIN groups g ON g.id = c.group_id ${where}
        ORDER BY c.updated_at DESC LIMIT ? OFFSET ?`)
      .bind(groupId, groupId, pageSize, offset)
      .all()
    return adminJson({ items: rows.results || [], total: totalRow?.n || 0, page, pageSize })
  }

  return adminFail('not_found', 404)
}
