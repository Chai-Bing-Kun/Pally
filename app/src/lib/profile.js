import { uuid } from './utils.js'

const DEVICE_KEY = 'pally:deviceId'
const CONFIG_PREFIX = 'pally:config'
const GROUPS_PREFIX = 'pally:groups'
const ACTIVE_PREFIX = 'pally:activeGroup'
const USED_PREFIX = 'pally:hasGroups'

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

const profileKey = (prefix) => `${prefix}:${getProfileName()}`

function normalizeGroup(raw) {
  if (!raw || typeof raw !== 'object') return null
  const groupId = String(raw.groupId || '').trim()
  const token = String(raw.token || '').trim()
  if (!groupId || !token) return null
  return {
    groupId,
    groupName: String(raw.groupName || '').trim(),
    token
  }
}

/** 写入群组列表，并同步当前群组与旧版单群组配置（兼容旧版本读取逻辑） */
function writeGroups(list, activeId) {
  const profile = getProfileName()
  const clean = (list || []).map(normalizeGroup).filter(Boolean)
  const active = clean.find((item) => item.groupId === activeId) || clean[0] || null
  uni.setStorageSync(`${GROUPS_PREFIX}:${profile}`, clean)
  if (active) {
    uni.setStorageSync(`${ACTIVE_PREFIX}:${profile}`, active.groupId)
    uni.setStorageSync(`${CONFIG_PREFIX}:${profile}`, {
      groupId: active.groupId,
      groupName: active.groupName,
      token: active.token
    })
  } else {
    uni.removeStorageSync(`${ACTIVE_PREFIX}:${profile}`)
    uni.removeStorageSync(`${CONFIG_PREFIX}:${profile}`)
  }
  return active
}

/**
 * 读取本机保存的全部群组。
 * 旧版本只有一个 `pally:config`，首次读取时原样迁移为列表中的一项，
 * 不会修改老用户的群组 ID、加入码、群名称，也不会插入默认群组。
 */
export function loadGroups() {
  const profile = getProfileName()
  const raw = uni.getStorageSync(`${GROUPS_PREFIX}:${profile}`)
  if (Array.isArray(raw)) return raw.map(normalizeGroup).filter(Boolean)

  const legacy = normalizeGroup(uni.getStorageSync(`${CONFIG_PREFIX}:${profile}`))
  const list = legacy ? [legacy] : []
  if (legacy) {
    uni.setStorageSync(`${GROUPS_PREFIX}:${profile}`, list)
    uni.setStorageSync(`${ACTIVE_PREFIX}:${profile}`, legacy.groupId)
  }
  return list
}

export function getActiveGroupId() {
  const groups = loadGroups()
  const stored = uni.getStorageSync(profileKey(ACTIVE_PREFIX))
  if (groups.some((item) => item.groupId === stored)) return stored
  return groups.length ? groups[0].groupId : ''
}

/** 当前群组配置（聊天页与同步引擎仍用这个入口） */
export function loadConfig() {
  const groups = loadGroups()
  if (!groups.length) return { groupId: '', groupName: '', token: '' }
  const activeId = uni.getStorageSync(profileKey(ACTIVE_PREFIX))
  const active = groups.find((item) => item.groupId === activeId) || groups[0]
  return { ...active }
}

/**
 * 新增或更新一个群组并设为当前群组。
 * 同一个 groupId 只会保存一份；导入或新建后自动切换到它。
 */
export function addOrUpdateGroup(input, options) {
  options = options || {}
  const group = normalizeGroup(input)
  if (!group) return null
  const list = loadGroups()
  const index = list.findIndex((item) => item.groupId === group.groupId)
  const existing = index >= 0 ? list[index] : null
  const next = {
    groupId: group.groupId,
    token: group.token,
    groupName: group.groupName || (existing ? existing.groupName : '') || '群聊'
  }
  if (index >= 0) list[index] = next
  else list.push(next)
  const activeId = options.activate === false ? getActiveGroupId() : next.groupId
  writeGroups(list, activeId)
  if (options.markUsed !== false) uni.setStorageSync(profileKey(USED_PREFIX), '1')
  return next
}

/** 旧接口：把 patch 合并到当前群组并保存（保留给旧调用方） */
export function saveConfig(patch) {
  const current = loadConfig()
  return addOrUpdateGroup({ ...current, ...patch }, { activate: true }) || current
}

export function setActiveGroup(groupId) {
  const list = loadGroups()
  if (!list.some((item) => item.groupId === groupId)) return false
  writeGroups(list, groupId)
  uni.setStorageSync(profileKey(USED_PREFIX), '1')
  return true
}

export function updateGroupName(groupId, name) {
  const clean = String(name || '').trim()
  if (!clean) return false
  const list = loadGroups()
  const index = list.findIndex((item) => item.groupId === groupId)
  if (index < 0) return false
  list[index] = { ...list[index], groupName: clean }
  writeGroups(list, getActiveGroupId())
  return true
}

/** 只从本机群组列表移除，不删除本地聊天记录，也不影响服务器上的群组 */
export function removeGroup(groupId) {
  const activeBefore = getActiveGroupId()
  const list = loadGroups().filter((item) => item.groupId !== groupId)
  const active = writeGroups(list, activeBefore === groupId ? '' : activeBefore)
  uni.setStorageSync(profileKey(USED_PREFIX), '1')
  return active ? active.groupId : ''
}

export function isConfigured(cfg) {
  return Boolean(cfg && cfg.groupId && cfg.token)
}

/** 清空本机全部群组设置；本机已存消息不受影响 */
export function resetConfig() {
  writeGroups([], '')
  // 老用户主动清空后，下次打开设置也不应重新灌入新用户默认口令
  uni.setStorageSync(profileKey(USED_PREFIX), '1')
}

/**
 * 是否是没有历史群组配置的新用户。
 * 老用户即使主动清空群组列表，也保留 used 标记，不会被默认口令重新填充。
 */
export function isNewUser() {
  if (uni.getStorageSync(profileKey(USED_PREFIX))) return false
  return loadGroups().length === 0
}
