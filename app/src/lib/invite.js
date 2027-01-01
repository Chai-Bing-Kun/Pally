/**
 * 群组口令：把「群组 ID + 加入码」拼成一段可复制的字符串。
 *
 * 格式：PALLY1:<base64url(groupId + ":" + token)>
 * 口令只在本机解析，解析后再用加入码向服务器验证，不改变现有群组数据。
 */

const PREFIX = 'PALLY1:'
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

/** 新用户设置页默认填充的群组（只预填，不自动保存，不覆盖老用户配置） */
export const DEFAULT_GROUP = Object.freeze({
  groupId: 'aad6e21a-6d3a-41dd-99c5-5f9f9d03c4ac',
  token: '661b753359eedf42e2d67da942d6f40fc98f27e80c68065d',
  groupName: '刀人爱好者协会'
})

function base64UrlEncode(text) {
  const bytes = []
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code > 255) throw new Error('unsupported_character')
    bytes.push(code)
  }
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]
    const b1 = bytes[i + 1]
    const b2 = bytes[i + 2]
    out += ALPHABET[b0 >> 2]
    out += ALPHABET[((b0 & 3) << 4) | ((b1 || 0) >> 4)]
    if (i + 1 < bytes.length) out += ALPHABET[((b1 & 15) << 2) | ((b2 || 0) >> 6)]
    if (i + 2 < bytes.length) out += ALPHABET[b2 & 63]
  }
  return out
}

function base64UrlDecode(text) {
  let bits = 0
  let value = 0
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const index = ALPHABET.indexOf(text[i])
    if (index < 0) return ''
    value = (value << 6) | index
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out += String.fromCharCode((value >> bits) & 255)
    }
  }
  return out
}

/** 生成一段口令；groupId / token 会先去除首尾空白 */
export function encodeInvite(groupId, token) {
  const id = String(groupId || '').trim()
  const key = String(token || '').trim()
  if (!id || !key) return ''
  return PREFIX + base64UrlEncode(`${id}:${key}`)
}

/**
 * 解析口令。支持从好友消息里复制时夹带的空格或换行；
 * 格式不正确时返回 null。
 */
export function decodeInvite(input) {
  const cleaned = String(input || '').replace(/\s+/g, '')
  const match = /^PALLY1:([A-Za-z0-9_-]+)$/.exec(cleaned)
  if (!match) return null
  const raw = base64UrlDecode(match[1])
  const sep = raw.indexOf(':')
  if (sep <= 0) return null
  const groupId = raw.slice(0, sep).trim()
  const token = raw.slice(sep + 1).trim()
  if (!groupId || !token) return null
  return { groupId, token }
}

export const DEFAULT_INVITE = encodeInvite(DEFAULT_GROUP.groupId, DEFAULT_GROUP.token)
