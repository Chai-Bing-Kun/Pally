import { uuid } from './utils.js'

const DEVICE_KEY = 'pally:deviceId'
const CONFIG_PREFIX = 'pally:config'

/** 本机唯一标识，安装后生成一次并持久化 */
export function getDeviceId() {
  let id = uni.getStorageSync(DEVICE_KEY)
  if (!id || typeof id !== 'string') {
    id = `dev-${uuid().slice(0, 8)}`
    uni.setStorageSync(DEVICE_KEY, id)
  }
  return id
}

/**
 * 本地数据库命名空间。
 * App 端：一台手机一个命名空间（等于设备 ID）。
 * H5 调试：`?profile=B` 可以打开一套互相隔离的本地数据，用来在本机模拟第二台手机。
 */
export function getProfileName() {
  let override = ''
  // #ifdef H5
  try {
    override = new URLSearchParams(window.location.search).get('profile') || ''
  } catch (e) {
    override = ''
  }
  // #endif
  return override || getDeviceId()
}

/**
 * 同步用的客户端标识。
 * App 端就是设备 ID；H5 用 ?profile=B 模拟第二台手机时自动分开，
 * 否则两台"手机"的消息都会被当成自己发的。
 */
export function getClientId() {
  const profile = getProfileName()
  const device = getDeviceId()
  return profile === device ? device : `${device}-${profile}`
}

export function loadConfig() {
  const raw = uni.getStorageSync(`${CONFIG_PREFIX}:${getProfileName()}`) || {}
  return {
    groupId: raw.groupId || '',
    groupName: raw.groupName || '',
    token: raw.token || ''
  }
}

export function saveConfig(patch) {
  const next = { ...loadConfig(), ...patch }
  uni.setStorageSync(`${CONFIG_PREFIX}:${getProfileName()}`, next)
  return next
}

export function isConfigured(cfg) {
  return Boolean(cfg && cfg.groupId && cfg.token)
}

export function resetConfig() {
  uni.removeStorageSync(`${CONFIG_PREFIX}:${getProfileName()}`)
}
