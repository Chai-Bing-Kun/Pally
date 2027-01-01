/**
 * 服务器地址（Cloudflare Worker）。
 *
 * 正式版写死在这里，用户不需要、也不应该自己填地址：
 * App ⇄ Worker（云端）⇄ D1，本机不需要跑任何服务器。
 *
 * H5 本地调试时可以用 ?server=http://127.0.0.1:8787 临时指向本地 Worker 副本，
 * 这个开关只存在于网页预览，App 打包后不生效。
 */
export const SERVER_BASE_URL = 'https://chuu.ccwu.cc/app/pally'

export function resolveBaseUrl() {
  let override = ''
  // #ifdef H5
  try {
    override = new URLSearchParams(window.location.search).get('server') || ''
  } catch (e) {
    override = ''
  }
  // #endif
  return (override || SERVER_BASE_URL).replace(/\/+$/, '')
}
