import { uuid } from './utils.js'

const POLL_INTERVAL = 3000 // 前台轮询间隔
const MAX_BACKOFF = 30000 // 失败退避上限
const PAGE_SIZE = 200
const MAX_ROUNDS = 30
const DEFAULT_LOCAL_LIMIT = 10000

function mapError(error) {
  if (!error) return '未知错误'
  if (error.status === 0) return `网络不可用（${error.message}）`
  if (error.status === 403) return '加入码不正确'
  if (error.status === 404) return '群组不存在或服务器地址不对'
  return `同步失败：${error.message}`
}

/**
 * 同步引擎
 *
 * 拉：本地只记一个 cursor（已到达的最大服务端 seq），
 *     GET /api/messages?since=cursor 循环拉到追平，落本地库后更新 cursor。
 * 推：消息先落本地（status=pending）立即上屏，再 POST 给服务端；
 *     成功后靠下一次 pull 拿到服务端 seq（同时把 pending 转成 sent）。
 * 清：拉取完成就上报 ack(lastSeq)，服务端据此判断"哪些消息已经人人收到"，
 *     从而安全地回收 D1 空间。本地则按 localLimit 保留最近 N 条。
 */
export function createSyncEngine({ api, store, config, onState, onData }) {
  const groupId = config.groupId
  const clientId = config.clientId
  const senderName = config.senderName
  const cursorKey = `cursor:${groupId}`
  const localLimitKey = `localLimit:${groupId}`

  const state = {
    status: 'idle',
    running: false,
    lastSyncAt: 0,
    error: '',
    authFailed: false,
    localCount: 0,
    pendingCount: 0,
    serverCount: 0,
    serverOldestSeq: 0,
    serverLatestSeq: 0,
    historyGap: false
  }

  let timer = null
  let active = false
  let inFlight = false
  let backoff = 0
  let disposed = false

  function emit(patch) {
    if (patch) Object.assign(state, patch)
    if (onState) onState({ ...state })
  }

  async function readCursor() {
    const value = await store.getKV(cursorKey)
    return Number(value) || 0
  }

  async function refreshCounts() {
    const [localCount, pending] = await Promise.all([
      store.countMessages(groupId),
      store.listPending(groupId)
    ])
    emit({ localCount, pendingCount: pending.length })
  }

  async function flushPending() {
    const pending = await store.listPending(groupId)
    for (const message of pending) {
      if (disposed) return
      const res = await api.send({
        groupId,
        msgId: message.msgId,
        clientId,
        senderName,
        body: message.body,
        createdAt: message.createdAt
      })
      if (res && res.seq) await store.markSent(groupId, message.msgId, res.seq)
    }
  }

  async function pull() {
    let since = await readCursor()
    let gap = false
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const res = await api.messages(groupId, since, PAGE_SIZE)
      const oldest = Number(res.oldestSeq) || 0
      if (since > 0 && oldest > since + 1) gap = true

      const incoming = (res.messages || []).map((message) => ({ ...message, groupId }))
      if (incoming.length) {
        await store.upsertMessages(incoming)
        since = Number(res.cursor) || since
        await store.setKV(cursorKey, String(since))
      }

      emit({ serverOldestSeq: oldest, serverLatestSeq: Number(res.latestSeq) || 0 })
      if (!res.hasMore || !incoming.length) break
    }
    return { since, gap }
  }

  async function cycle() {
    if (inFlight || disposed) return
    inFlight = true
    emit({ status: 'syncing' })
    try {
      await flushPending()
      const { since, gap } = await pull()

      const limit = Number(await store.getKV(localLimitKey)) || DEFAULT_LOCAL_LIMIT
      await store.trimLocal(groupId, limit)

      const ack = await api.ack({ groupId, clientId, name: senderName, lastSeq: since })
      backoff = 0
      emit({
        status: 'ok',
        error: '',
        authFailed: false,
        lastSyncAt: Date.now(),
        historyGap: gap || state.historyGap,
        serverCount: Number(ack?.count) || 0,
        serverOldestSeq: Number(ack?.oldestSeq) || state.serverOldestSeq,
        serverLatestSeq: Number(ack?.latestSeq) || state.serverLatestSeq
      })
      await refreshCounts()
      if (onData) onData()
    } catch (error) {
      backoff = backoff ? Math.min(backoff * 2, MAX_BACKOFF) : POLL_INTERVAL * 2
      emit({
        status: 'error',
        error: mapError(error),
        authFailed: Boolean(error && (error.status === 403 || error.status === 404))
      })
      await refreshCounts().catch(() => {})
      if (onData) onData()
    } finally {
      inFlight = false
      schedule(backoff || POLL_INTERVAL)
    }
  }

  function schedule(delay) {
    if (!active || disposed) return
    clearTimeout(timer)
    timer = setTimeout(cycle, delay)
  }

  function start() {
    if (disposed) return
    active = true
    emit({ running: true })
    if (!inFlight) cycle()
  }

  function stop() {
    active = false
    clearTimeout(timer)
    timer = null
    emit({ running: false })
  }

  async function send(text) {
    const body = String(text || '').trim()
    if (!body) return null
    const message = {
      groupId,
      msgId: uuid(),
      clientId,
      senderName,
      body: body.slice(0, 4000),
      createdAt: Date.now(),
      seq: 0,
      status: 'pending'
    }
    await store.upsertMessages([message])
    await refreshCounts()
    if (onData) onData()
    if (!inFlight) cycle()
    return message
  }

  return {
    state,
    start,
    stop,
    send,
    syncNow: cycle,
    refreshCounts,
    dispose() {
      disposed = true
      stop()
    }
  }
}
