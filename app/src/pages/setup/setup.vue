<template>
  <view class="page">
    <view class="card">
      <view class="card-title">群组口令</view>
      <view v-if="newUserPrefill" class="hint highlight">已为新用户预填「刀人爱好者协会」的口令，直接点击下方按钮即可加入。</view>

      <view class="field">
        <text class="label">口令（群组 ID + 加入码）</text>
        <view class="input-row">
          <input v-model="inviteInput" class="input" :maxlength="-1" placeholder="粘贴好友发来的口令" />
          <button class="copy-btn" :disabled="!inviteInput.trim()" @click="copyText(inviteInput.trim(), '口令')">复制</button>
        </view>
      </view>
      <view class="btn-row">
        <button class="btn" :disabled="busy" @click="loadInvite">载入口令</button>
        <button class="btn ghost" :disabled="busy" @click="loadInviteFromClipboard">从剪贴板载入</button>
      </view>
      <view class="hint">口令已经包含群组 ID 和加入码，无需再分别输入。复制好友发来的整段口令后点「从剪贴板载入」即可自动加入；新建群组后也可以在这里复制口令分享。</view>

      <view class="divider"></view>
      <view class="sub-title">手动填写 / 当前群组</view>

      <view class="field">
        <text class="label">群组 ID</text>
        <view class="input-row">
          <input v-model="form.groupId" class="input" placeholder="建群后自动填入，或粘贴别人的" />
          <button class="copy-btn" :disabled="!form.groupId.trim()" @click="copyText(form.groupId.trim(), '群组 ID')">复制</button>
        </view>
      </view>
      <view class="field">
        <text class="label">加入码</text>
        <view class="input-row">
          <input v-model="form.token" class="input" placeholder="建群后自动填入，或粘贴别人的" />
          <button class="copy-btn" :disabled="!form.token.trim()" @click="copyText(form.token.trim(), '加入码')">复制</button>
        </view>
      </view>
      <button class="btn" :disabled="busy" @click="enter">保存并进入群聊</button>
    </view>

    <view class="card">
      <view class="card-title">
        我的群组
        <text class="count">{{ groups.length }}</text>
      </view>
      <view v-if="!groups.length" class="hint">还没有加入任何群组。</view>
      <view v-for="g in groups" :key="g.groupId" class="group-item">
        <view class="group-info">
          <view class="group-title-line">
            <text class="group-name">{{ g.groupName || '群聊' }}</text>
            <text v-if="g.groupId === activeGroupId" class="tag">当前</text>
          </view>
          <text class="group-id">{{ shortId(g.groupId) }}</text>
        </view>
        <view class="group-actions">
          <button class="mini-btn primary" @click="enterGroup(g)">进入</button>
          <button class="mini-btn" @click="copyGroupInvite(g)">复制口令</button>
          <button class="mini-btn danger" @click="removeSavedGroup(g)">移除</button>
        </view>
      </view>
      <view class="hint">可保存多个群组，并在聊天页随时切换；「移除」只会从本机列表移除，本地已存消息不会被删除。</view>
    </view>

    <view class="card">
      <view class="card-title">新建群组</view>
      <view class="field">
        <text class="label">群组名称</text>
        <input v-model="newGroupName" class="input" placeholder="给新群组起个名字" />
      </view>
      <button class="btn" :disabled="busy" @click="createGroup">新建群组并生成口令</button>
      <view class="hint">创建后会自动保存到「我的群组」，口令会填入上方「群组口令」中，点击复制即可分享给好友。</view>
    </view>

    <view class="card">
      <view class="card-title">账号</view>
      <view class="line"><text class="k">当前账号</text><text class="v">{{ account ? account.username : '读取中…' }}</text></view>
      <view class="hint">账号和密码保存在云端 D1，本机不保存密码。</view>

      <view class="field">
        <text class="label">修改用户名</text>
        <input v-model="newUsername" class="input" placeholder="新的用户名" />
      </view>
      <view class="field">
        <text class="label">修改密码</text>
        <input v-model="newPassword" class="input" password placeholder="留空表示不修改（至少 6 位）" />
      </view>
      <button class="btn ghost" :disabled="busy" @click="saveAccount">保存账号修改</button>
      <view class="link" @click="testConnection">检查服务器连接</view>
      <view class="link" @click="logoutNow">退出登录</view>
    </view>

    <view class="card">
      <view class="card-title">本机</view>
      <view class="line"><text class="k">设备标识</text><text class="v">{{ deviceId }}</text></view>
      <view class="line"><text class="k">本地存储</text><text class="v">{{ storageKind }}</text></view>
      <view class="hint">消息默认全部保存在本机，服务器只做中继转发。</view>
    </view>

    <view v-if="message" class="message" :class="{ error: messageIsError }">{{ message }}</view>

    <view class="footer" @click="resetLocal">清空本机群组设置</view>
  </view>
</template>

<script setup>
import { ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { createApi } from '../../lib/api.js'
import {
  addOrUpdateGroup,
  getActiveGroupId,
  getDeviceId,
  isConfigured,
  isNewUser,
  loadConfig,
  loadGroups,
  removeGroup,
  resetConfig,
  setActiveGroup
} from '../../lib/profile.js'
import { DEFAULT_GROUP, decodeInvite, encodeInvite } from '../../lib/invite.js'
import { resolveBaseUrl } from '../../lib/server.js'
import { clearSession, getSessionToken } from '../../lib/session.js'
import { shortId } from '../../lib/utils.js'

const deviceId = ref('')
const storageKind = ref('SQLite（App）')
const form = ref({ groupId: '', groupName: '', token: '' })
const inviteInput = ref('')
const groups = ref([])
const activeGroupId = ref('')
const newUserPrefill = ref(false)
const newGroupName = ref('')
const account = ref(null)
const newUsername = ref('')
const newPassword = ref('')
const sessionToken = ref('')
const busy = ref(false)
const message = ref('')
const messageIsError = ref(false)

// #ifndef APP-PLUS
storageKind.value = '浏览器存储（H5 预览）'
// #endif

function notify(text, isError = false) {
  message.value = text
  messageIsError.value = isError
}

function applyForm(group, fillInvite = true) {
  form.value = {
    groupId: group.groupId || '',
    groupName: group.groupName || '',
    token: group.token || ''
  }
  if (fillInvite) {
    inviteInput.value = group.groupId && group.token ? encodeInvite(group.groupId, group.token) : ''
  }
  newGroupName.value = group.groupName || ''
}

function refreshGroups(activeId) {
  groups.value = loadGroups()
  activeGroupId.value = activeId || getActiveGroupId()
}

function apiClient() {
  return createApi({ baseUrl: resolveBaseUrl(), token: form.value.token, authToken: sessionToken.value })
}

function toLogin() {
  clearSession()
  uni.reLaunch({ url: '/pages/login/login' })
}

function readClipboard() {
  return new Promise((resolve, reject) => {
    uni.getClipboardData({
      success: (res) => resolve(String(res.data || '')),
      fail: reject
    })
  })
}

function copyText(text, label) {
  const value = String(text || '').trim()
  if (!value) {
    notify(`没有可复制的${label}`, true)
    return
  }
  uni.setClipboardData({
    data: value,
    success: () => notify(`${label}已复制`),
    fail: () => notify(`复制${label}失败，请手动选择文本复制`, true)
  })
}

function copyGroupInvite(group) {
  copyText(encodeInvite(group.groupId, group.token), '群组口令')
}

async function loadAccount() {
  try {
    const res = await apiClient().me()
    account.value = res.account
    newUsername.value = res.account.username
  } catch (error) {
    if (error.status === 401) {
      toLogin()
      return
    }
    notify(`读取账号失败：${error.message}`, true)
  }
}

onLoad(async () => {
  deviceId.value = getDeviceId()
  const fresh = isNewUser()
  newUserPrefill.value = fresh
  if (fresh) {
    applyForm(DEFAULT_GROUP, true)
  } else {
    applyForm(loadConfig(), true)
  }
  refreshGroups()

  const token = getSessionToken()
  if (!token) {
    toLogin()
    return
  }
  sessionToken.value = token
  await loadAccount()
})

async function importInvite(raw) {
  if (busy.value) return
  const parsed = decodeInvite(raw)
  if (!parsed) {
    notify('口令格式不正确，请确认复制了完整的群组口令', true)
    return
  }
  busy.value = true
  notify('正在验证口令…')
  try {
    const api = createApi({ baseUrl: resolveBaseUrl(), token: parsed.token, authToken: sessionToken.value })
    const info = await api.lookup(parsed.groupId)
    const group = addOrUpdateGroup(
      { groupName: info.name || '群聊', groupId: parsed.groupId, token: parsed.token },
      { activate: true }
    )
    applyForm(group, true)
    refreshGroups(group.groupId)
    newUserPrefill.value = false
    notify(`已载入群组「${group.groupName}」，正在进入…`)
    uni.reLaunch({ url: '/pages/chat/chat' })
  } catch (error) {
    if (error.status === 401) {
      toLogin()
      return
    }
    if (error.status === 403 || error.status === 404) {
      notify('口令无效：群组不存在或加入码不正确', true)
    } else if (error.status === 0) {
      notify('无法连接服务器，请检查网络后再试', true)
    } else {
      notify(`载入口令失败：${error.message}`, true)
    }
  } finally {
    busy.value = false
  }
}

async function loadInvite() {
  if (busy.value) return
  let text = inviteInput.value.trim()
  if (!text) {
    try {
      text = (await readClipboard()).trim()
      inviteInput.value = text
    } catch (error) {
      notify('请把口令粘贴到输入框，或点击「从剪贴板载入」', true)
      return
    }
  }
  await importInvite(text)
}

async function loadInviteFromClipboard() {
  if (busy.value) return
  try {
    const text = (await readClipboard()).trim()
    inviteInput.value = text
    await importInvite(text)
  } catch (error) {
    notify('无法读取剪贴板，请把口令粘贴到输入框后点「载入口令」', true)
  }
}

function enterGroup(group) {
  if (busy.value) return
  if (!setActiveGroup(group.groupId)) {
    notify('该群组已不在本机列表中', true)
    refreshGroups()
    return
  }
  applyForm(loadConfig(), true)
  refreshGroups(group.groupId)
  newUserPrefill.value = false
  uni.reLaunch({ url: '/pages/chat/chat' })
}

function removeSavedGroup(group) {
  if (busy.value) return
  const wasActive = activeGroupId.value === group.groupId
  uni.showModal({
    title: '移除群组',
    content: `从本机列表移除「${group.groupName || '群聊'}」？本机已保存的聊天记录不会被删除。`,
    confirmText: '移除',
    confirmColor: '#a8071a',
    success: (res) => {
      if (!res.confirm) return
      removeGroup(group.groupId)
      refreshGroups()
      if (wasActive) applyForm(loadConfig(), true)
      newUserPrefill.value = false
      notify(`已从本机列表移除「${group.groupName || '群聊'}」，聊天记录仍保留`)
    }
  })
}

async function saveAccount() {
  const username = newUsername.value.trim()
  const password = newPassword.value
  if (!username) {
    notify('用户名不能为空', true)
    return
  }
  if (password && password.length < 6) {
    notify('密码至少 6 位', true)
    return
  }
  if (account.value && username === account.value.username && !password) {
    notify('没有需要保存的修改')
    return
  }

  busy.value = true
  try {
    const res = await apiClient().updateAccount({ username, password: password || undefined })
    account.value = res.account
    newUsername.value = res.account.username
    newPassword.value = ''
    notify('账号已更新，已保存到云端')
  } catch (error) {
    if (error.status === 401) {
      toLogin()
      return
    }
    notify(error.status === 409 ? '该用户名已被其他账号使用' : `更新失败：${error.message}`, true)
  } finally {
    busy.value = false
  }
}

async function logoutNow() {
  try {
    await apiClient().logout()
  } catch (error) {
    // 离线时也要能退出本地会话
  }
  toLogin()
}

async function testConnection() {
  busy.value = true
  notify('正在连接服务器…')
  try {
    const res = await apiClient().health()
    notify(res && res.ok ? '服务器连接正常' : '服务器返回异常')
  } catch (error) {
    notify(`连接失败：${error.message}`, true)
  } finally {
    busy.value = false
  }
}

async function createGroup() {
  if (busy.value) return
  busy.value = true
  notify('正在创建群组…')
  try {
    const name = newGroupName.value.trim() || (account.value ? account.value.username : '我的群组')
    const res = await apiClient().createGroup(name)
    const group = addOrUpdateGroup(
      { groupId: res.groupId, token: res.token, groupName: res.name },
      { activate: true }
    )
    applyForm(group, true)
    refreshGroups(group.groupId)
    newUserPrefill.value = false
    notify('群组已创建并保存到「我的群组」。口令已生成并填入上方，点击「复制」即可分享给好友。')
  } catch (error) {
    notify(`创建失败：${error.message}（先确认服务器地址可以访问）`, true)
  } finally {
    busy.value = false
  }
}

function enter() {
  if (busy.value) return
  const cfg = {
    groupId: form.value.groupId.trim(),
    token: form.value.token.trim(),
    groupName: form.value.groupName.trim() || newGroupName.value.trim() || '群聊'
  }
  const missing = []
  if (!cfg.groupId) missing.push('群组 ID')
  if (!cfg.token) missing.push('加入码')
  if (missing.length) {
    notify(`还缺：${missing.join('、')}`, true)
    return
  }
  if (!isConfigured(cfg)) {
    notify('配置不完整', true)
    return
  }
  const saved = addOrUpdateGroup(cfg, { activate: true })
  refreshGroups(saved.groupId)
  newUserPrefill.value = false
  uni.reLaunch({ url: '/pages/chat/chat' })
}

function resetLocal() {
  uni.showModal({
    title: '清空本机群组设置',
    content: '将移除本机保存的全部群组与当前口令，本机已存的聊天记录不会被删除。',
    confirmText: '清空',
    confirmColor: '#a8071a',
    success: (res) => {
      if (!res.confirm) return
      resetConfig()
      applyForm({ groupId: '', groupName: '', token: '' }, true)
      refreshGroups()
      newUserPrefill.value = false
      notify('已清空本机群组设置（本机已存的消息不会被删除）')
    }
  })
}
</script>

<style>
.page {
  padding: 24rpx;
  min-height: 100vh;
  box-sizing: border-box;
}

.card {
  background-color: #ffffff;
  border-radius: 14rpx;
  padding: 24rpx;
  margin-bottom: 24rpx;
}

.card-title {
  font-size: 30rpx;
  font-weight: 600;
  margin-bottom: 16rpx;
  display: flex;
  align-items: center;
}

.sub-title {
  font-size: 26rpx;
  font-weight: 600;
  color: #4e5969;
  margin-bottom: 14rpx;
}

.count {
  margin-left: 12rpx;
  padding: 2rpx 14rpx;
  font-size: 22rpx;
  font-weight: 500;
  color: #165dff;
  background-color: #f2f6ff;
  border-radius: 20rpx;
}

.line {
  display: flex;
  justify-content: space-between;
  padding: 8rpx 0;
  font-size: 26rpx;
}

.k {
  color: #86909c;
}

.v {
  color: #1f2329;
  max-width: 60%;
  text-align: right;
  word-break: break-all;
}

.hint {
  margin-top: 12rpx;
  font-size: 22rpx;
  color: #a9aeb8;
  line-height: 34rpx;
}

.hint.highlight {
  color: #165dff;
  background-color: #f2f6ff;
  border-radius: 10rpx;
  padding: 14rpx 18rpx;
  margin-bottom: 16rpx;
  line-height: 36rpx;
}

.field {
  margin-bottom: 18rpx;
}

.label {
  font-size: 24rpx;
  color: #4e5969;
}

.input-row {
  display: flex;
  align-items: center;
  margin-top: 8rpx;
}

.input-row .input {
  flex: 1;
  min-width: 0;
  margin-top: 0;
}

.input {
  height: 76rpx;
  margin-top: 8rpx;
  padding: 0 20rpx;
  font-size: 28rpx;
  background-color: #f2f3f5;
  border-radius: 10rpx;
  box-sizing: border-box;
}

.copy-btn {
  flex: none;
  height: 76rpx;
  line-height: 76rpx;
  margin: 0 0 0 12rpx;
  padding: 0 22rpx;
  font-size: 26rpx;
  color: #165dff;
  background-color: #f2f6ff;
  border-radius: 10rpx;
}

.copy-btn[disabled] {
  opacity: 0.45;
}

.btn-row {
  display: flex;
  align-items: center;
  margin-top: 8rpx;
}

.btn-row .btn {
  flex: 1;
  margin: 0;
  padding: 0 12rpx;
  font-size: 28rpx;
}

.btn-row .btn + .btn {
  margin-left: 14rpx;
}

.btn {
  height: 80rpx;
  line-height: 80rpx;
  font-size: 30rpx;
  color: #ffffff;
  background-color: #165dff;
  border-radius: 10rpx;
  margin-top: 8rpx;
}

.btn.ghost {
  color: #165dff;
  background-color: #f2f6ff;
  margin-bottom: 0;
}

.btn[disabled] {
  opacity: 0.6;
}

.divider {
  height: 1rpx;
  background-color: #e5e6eb;
  margin: 24rpx 0 20rpx;
}

.group-item {
  padding: 18rpx 0;
  border-bottom: 1rpx solid #f2f3f5;
}

.group-item:first-of-type {
  padding-top: 0;
}

.group-info {
  display: flex;
  flex-direction: column;
}

.group-title-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
}

.group-name {
  font-size: 30rpx;
  font-weight: 600;
  color: #1f2329;
  word-break: break-all;
}

.tag {
  margin-left: 12rpx;
  padding: 2rpx 12rpx;
  font-size: 20rpx;
  color: #237804;
  background-color: #f0f9eb;
  border-radius: 8rpx;
}

.group-id {
  margin-top: 6rpx;
  font-size: 22rpx;
  color: #86909c;
  font-family: monospace;
}

.group-actions {
  display: flex;
  flex-wrap: wrap;
  margin-top: 12rpx;
}

.mini-btn {
  height: 56rpx;
  line-height: 56rpx;
  margin: 0 12rpx 0 0;
  padding: 0 22rpx;
  font-size: 24rpx;
  color: #165dff;
  background-color: #f2f6ff;
  border-radius: 8rpx;
}

.mini-btn.primary {
  color: #ffffff;
  background-color: #165dff;
}

.mini-btn.danger {
  color: #a8071a;
  background-color: #fff1f0;
}

.link {
  text-align: center;
  font-size: 26rpx;
  color: #86909c;
  padding: 16rpx 0;
}

.message {
  font-size: 26rpx;
  color: #237804;
  padding: 0 8rpx 24rpx;
  line-height: 38rpx;
}

.message.error {
  color: #a8071a;
}

.footer {
  text-align: center;
  font-size: 24rpx;
  color: #86909c;
  padding: 24rpx 0 60rpx;
}
</style>
