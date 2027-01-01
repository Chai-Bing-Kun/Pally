import { createLocalStore as createStorageStore } from './json-store.js'
import { getProfileName } from '../profile.js'
// #ifdef APP-PLUS
import { createLocalStore as createSqliteStore } from './sqlite-store.js'
// #endif

/**
 * 按平台选择本地库实现：
 * - App（APP-PLUS）：plus.sqlite，真数据库文件，数据长期可靠
 * - H5 预览：uni 存储，便于在电脑上开两个 profile 验证同步链路
 */
export function createStore() {
  const namespace = getProfileName()
  // #ifdef APP-PLUS
  return createSqliteStore(namespace)
  // #endif
  // #ifndef APP-PLUS
  return createStorageStore(namespace)
  // #endif
}
