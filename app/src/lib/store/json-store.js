const SENT = 'sent'
const PENDING = 'pending'

/**
 * 消息排序：已发送按服务端 seq，未发送（pending）按本地时间排在最后。
 * seq 是服务端全局单调递增游标，所以不同设备看到的顺序必然一致。
 */
function compareMessage(a, b) {
  const aSent = Number(a.seq) > 0
  const bSent = Number(b.seq) > 0
  if (aSent && bSent) return a.seq - b.seq
  if (aSent !== bSent) return aSent ? -1 : 1
  return (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0)
}

/**
 * 基于 uni 存储的本地消息库（H5 调试 / 兜底用）。
 * App 端使用 sqlite-store.js，两者对外接口完全一致。
 */
export function createLocalStore(namespace) {
  const cache = new Map()
  const messagesKey = (groupId) => `pally:${namespace}:msgs:${groupId}`
  const kvKey = (key) => `pally:${namespace}:kv:${key}`

  function readMessages(groupId) {
    if (cache.has(groupId)) return cache.get(groupId)
    const raw = uni.getStorageSync(messagesKey(groupId))
    const list = Array.isArray(raw) ? raw : []
    cache.set(groupId, list)
    return list
  }

  function writeMessages(groupId, list) {
    cache.set(groupId, list)
    uni.setStorageSync(messagesKey(groupId), list)
  }

  return {
    kind: 'storage',

    async init() {},

    async upsertMessages(messages) {
      if (!messages || !messages.length) return 0
      const byGroup = new Map()
      messages.forEach((message) => {
        const groupId = message.groupId
        if (!groupId) return
        if (!byGroup.has(groupId)) byGroup.set(groupId, [])
        byGroup.get(groupId).push(message)
      })

      let changed = 0
      byGroup.forEach((batch, groupId) => {
        const list = readMessages(groupId)
        const index = new Map(list.map((item) => [item.msgId, item]))
        batch.forEach((message) => {
          const existing = index.get(message.msgId)
          if (existing) {
            if (Number(message.seq) > 0) {
              existing.seq = Number(message.seq)
              existing.status = SENT
            }
            if (message.senderName) existing.senderName = message.senderName
            if (message.body) existing.body = message.body
          } else {
            const record = {
              ...message,
              seq: Number(message.seq) || 0,
              status: Number(message.seq) > 0 ? SENT : PENDING
            }
            index.set(record.msgId, record)
            list.push(record)
          }
          changed++
        })
        list.sort(compareMessage)
        writeMessages(groupId, list)
      })
      return changed
    },

    async listMessages(groupId, limit = 200) {
      const list = readMessages(groupId)
      return list.length > limit ? list.slice(list.length - limit) : list.slice()
    },

    async countMessages(groupId) {
      return readMessages(groupId).length
    },

    async listPending(groupId) {
      return readMessages(groupId).filter((message) => message.status === PENDING)
    },

    async markSent(groupId, msgId, seq) {
      const list = readMessages(groupId)
      const target = list.find((message) => message.msgId === msgId)
      if (!target) return false
      target.seq = Number(seq) || 0
      target.status = SENT
      list.sort(compareMessage)
      writeMessages(groupId, list)
      return true
    },

    async getKV(key) {
      const value = uni.getStorageSync(kvKey(key))
      return value === '' || value === undefined || value === null ? null : value
    },

    async setKV(key, value) {
      uni.setStorageSync(kvKey(key), value)
    },

    async trimLocal(groupId, keep) {
      const list = readMessages(groupId)
      if (!keep || list.length <= keep) return 0
      const removed = list.splice(0, list.length - keep)
      writeMessages(groupId, list)
      return removed.length
    },

    async clearGroup(groupId) {
      cache.delete(groupId)
      uni.removeStorageSync(messagesKey(groupId))
    }
  }
}
