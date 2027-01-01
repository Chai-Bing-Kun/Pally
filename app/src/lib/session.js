import { getProfileName } from './profile.js'

/**
 * 登录会话。
 * 本地只保存"会话 token"，账号名 / 密码一律存在云端 D1，客户端从不缓存账号数据。
 */
const PREFIX = 'pally:session'

const key = () => `${PREFIX}:${getProfileName()}`

export function getSessionToken() {
  const value = uni.getStorageSync(key())
  return typeof value === 'string' ? value : ''
}

export function setSessionToken(token) {
  uni.setStorageSync(key(), token || '')
}

export function clearSession() {
  uni.removeStorageSync(key())
}
