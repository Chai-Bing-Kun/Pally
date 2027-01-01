<template>
  <view class="page">
    <view class="card">
      <view class="card-title">本机</view>
      <view class="line"><text class="k">设备标识</text><text class="v">{{ deviceId }}</text></view>
      <view class="line"><text class="k">本地存储</text><text class="v">{{ storageKind }}</text></view>
      <view class="hint">消息默认全部保存在本机，服务器只做中继转发。</view>
    </view>

    <view class="card">
      <view class="card-title">账号</view>
      <view class="line"><text class="k">当前账号</text><text class="v">{{ account ? account.username : '读取中…' }}</text></view>
      <view class="hint">账号和密码保存在云端 D1，本机不保存。</view>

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
      <view class="card-title">群组</view>
      <view class="field">
        <text class="label">群组名称</text>
        <input v-model="newGroupName" class="input" placeholder="新建群组时使用" />
      </view>
      <button class="btn ghost" :disabled="busy" @click="createGroup">新建群组并生成加入码</button>

      <view class="field">
        <text class="label">群组 ID</text>
        <input v-model="form.groupId" class="input" placeholder="建群后自动填入，或粘贴别人的" />
      </view>
      <view class="field">
        <text class="label">加入码</text>
        <input v-model="form.token" class="input" placeholder="建群后自动填入，或粘贴别人的" />
      </view>
      <button class="btn" :disabled="busy" @click="enter">保存并进入群聊</button>
    </view>

    <view v-if="message" class="message" :class="{ error: messageIsError }">{{ message }}</view>

    <view class="footer" @click="resetLocal">清空本机群组设置</view>
  </view>
</template>

<script setup>
import { ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { createApi } from '../../lib/api.js'
import { getDeviceId, isConfigured, loadConfig, resetConfig, saveConfig } from '../../lib/profile.js'
import { resolveBaseUrl } from '../../lib/server.js'
import { clearSession, getSessionToken } from '../../lib/session.js'

const deviceId = ref('')
const storageKind = ref('SQLite（App）')
const form = ref({ groupId: '', groupName: '', token: '' })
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

function apiClient() {
  return createApi({ baseUrl: resolveBaseUrl(), token: form.value.token, authToken: sessionToken.value })
}

function toLogin() {
  clearSession()
  uni.reLaunch({ url: '/pages/login/login' })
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
  const cfg = loadConfig()
  form.value = { groupId: cfg.groupId, groupName: cfg.groupName, token: cfg.token }
  newGroupName.value = cfg.groupName || ''

  const token = getSessionToken()
  if (!token) {
    toLogin()
    return
  }
  sessionToken.value = token
  await loadAccount()
})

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
  busy.value = true
  notify('正在创建群组…')
  try {
    const name = newGroupName.value.trim() || (account.value ? account.value.username : '我的群组')
    const res = await apiClient().createGroup(name)
    form.value.groupId = res.groupId
    form.value.token = res.token
    form.value.groupName = res.name
    saveConfig({
      groupId: res.groupId,
      token: res.token,
      groupName: res.name
    })
    notify('群组已创建。加入码只显示这一次，请连同群组 ID 一起发给其他人。')
  } catch (error) {
    notify(`创建失败：${error.message}（先确认服务器地址可以访问）`, true)
  } finally {
    busy.value = false
  }
}

function enter() {
  const cfg = {
    groupId: form.value.groupId.trim(),
    token: form.value.token.trim(),
    groupName: form.value.groupName || newGroupName.value.trim() || '群聊'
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
  saveConfig(cfg)
  uni.reLaunch({ url: '/pages/chat/chat' })
}

function resetLocal() {
  resetConfig()
  form.value = { groupId: '', groupName: '', token: '' }
  newGroupName.value = ''
  notify('已清空本机群组设置（本机已存的消息不会被删除）')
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
}

.field {
  margin-bottom: 18rpx;
}

.label {
  font-size: 24rpx;
  color: #4e5969;
}

.input {
  height: 76rpx;
  margin-top: 8rpx;
  padding: 0 20rpx;
  font-size: 28rpx;
  background-color: #f2f3f5;
  border-radius: 10rpx;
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
  margin-bottom: 20rpx;
}

.btn[disabled] {
  opacity: 0.6;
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
