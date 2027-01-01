export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/**
 * Worker 的 HTTP 客户端。
 * 所有请求都带上 x-group-token（群组加入码），服务端用它做唯一凭证。
 */
export function createApi({ baseUrl, token, authToken }) {
  const root = String(baseUrl || '').replace(/\/+$/, '')

  function request(path, { method = 'GET', data, timeout = 12000 } = {}) {
    if (!root) return Promise.reject(new ApiError('missing_server', 0))
    const header = {
      'content-type': 'application/json',
      'x-group-token': token || ''
    }
    if (authToken) header.authorization = `Bearer ${authToken}`
    return new Promise((resolve, reject) => {
      uni.request({
        url: root + path,
        method,
        data,
        timeout,
        header,
        success(res) {
          const body = res.data
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(body)
          } else {
            const message = (body && (body.error || body.message)) || `http_${res.statusCode}`
            reject(new ApiError(message, res.statusCode))
          }
        },
        fail(err) {
          reject(new ApiError(err?.errMsg || 'network_error', 0))
        }
      })
    })
  }

  const q = encodeURIComponent

  return {
    health: () => request('/api/health'),
    login: (username, password) => request('/api/accounts/login', { method: 'POST', data: { username, password } }),
    me: () => request('/api/accounts/me'),
    updateAccount: (data) => request('/api/accounts/update', { method: 'POST', data }),
    logout: () => request('/api/accounts/logout', { method: 'POST' }),
    createGroup: (name) => request('/api/groups', { method: 'POST', data: { name } }),
    lookup: (groupId) => request('/api/groups/lookup', { method: 'POST', data: { groupId } }),
    messages: (groupId, since, limit = 200) =>
      request(`/api/messages?groupId=${q(groupId)}&since=${Number(since) || 0}&limit=${limit}`),
    send: (payload) => request('/api/messages', { method: 'POST', data: payload }),
    ack: (payload) => request('/api/sync/ack', { method: 'POST', data: payload }),
    stats: (groupId) => request(`/api/stats?groupId=${q(groupId)}`)
  }
}
