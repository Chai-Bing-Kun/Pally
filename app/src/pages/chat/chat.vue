<template>
  <view class="page">
    <view class="bar">
      <view class="bar-main">
        <picker
          class="group-picker-wrap"
          mode="selector"
          :range="groupOptions"
          range-key="displayName"
          :value="activeIndex"
          :disabled="savedGroups.length < 2"
          @change="onPickGroup"
        >
          <view class="group-picker">
            <text class="group-name">{{ groupName }}</text>
            <text v-if="savedGroups.length > 1" class="picker-arrow">▾</text>
          </view>
        </picker>
        <text class="group-meta">{{ accountLine }}</text>
      </view>
      <view class="bar-actions">
        <button class="mini" :disabled="syncing" @click="manualSync">同步</button>
        <button class="mini" @click="openSetup">设置</button>
      </view>
    </view>

    <view v-if="bootError" class="notice error">
      无法连接服务器（{{ bootError }}）
      <text class="retry" @click="boot">重试</text>
    </view>
    <view v-if="syncState.historyGap" class="notice">
      服务器只保留最近的消息，更早的历史已从服务器清理（本机已有的记录仍然保留）。
    </view>
    <view v-if="syncState.authFailed" class="notice error">
      {{ syncState.error }}，请点右上角「设置」检查加入码。
    </view>

    <scroll-view class="list" scroll-y :scroll-into-view="scrollInto" scroll-with-animation>
      <view v-if="!messages.length" class="empty">
        <text>还没有消息，发一条试试。</text>
        <text class="empty-sub">只要另一台设备在同一个群里，它打开就能看到。</text>
      </view>

      <view
        v-for="(message, index) in messages"
        :id="'m-' + index"
        :key="message.msgId"
        class="row"
        :class="{ mine: message.clientId === clientId }"
      >
        <view class="bubble">
          <view class="meta">
            <text class="sender">{{ message.senderName }}</text>
            <text class="time">{{ formatTime(message.createdAt) }}</text>
          </view>
          <view class="body">{{ message.body }}</view>
          <view v-if="message.status === 'pending'" class="pending">发送中…</view>
        </view>
      </view>
    </scroll-view>

    <view class="composer">
      <input
        v-model="draft"
        class="text-input"
        placeholder="说点什么…"
        confirm-type="send"
        :adjust-position="true"
        @confirm="submit"
      />
      <button class="send" :disabled="!canSend" @click="submit">发送</button>
    </view>
  </view>
</template>

<script setup>
import { computed, ref } from 'vue'
import { onLoad, onShow, onHide, onUnload } from '@dcloudio/uni-app'
import { createApi } from '../../lib/api.js'
import { createStore } from '../../lib/store/index.js'
import { createSyncEngine } from '../../lib/sync.js'
import {
  getClientId,
  isConfigured,
  loadConfig,
  loadGroups,
  setActiveGroup,
  updateGroupName
} from '../../lib/profile.js'
import { resolveBaseUrl } from '../../lib/server.js'
import { clearSession, getSessionToken } from '../../lib/session.js'
import { formatClock, formatTime } from '../../lib/utils.js'

const config = ref(null)
const savedGroups = ref([])
const clientId = ref('')
const accountName = ref('')
const groupName = ref('群聊')
const messages = ref([])
const scrollInto = ref('')
const draft = ref('')
const bootError = ref('')
const syncState = ref({ status: 'idle', localCount: 0, pendingCount: 0, serverCount: 0 })

let store = null
let engine = null
let bootSeq = 0

const syncing = computed(() => syncState.value.status === 'syncing')
const canSend = computed(() => Boolean(draft.value.trim()) && Boolean(engine))
const groupOptions = computed(() =>
  savedGroups.value.map((group) => ({ ...group, displayName: group.groupName || '群聊' }))
)
const activeIndex = computed(() => {
  const id = config.value && config.value.groupId
  const index = savedGroups.value.findIndex((group) => group.groupId === id)
  return index >= 0 ? index : 0
})

const statusLine = computed(() => {
  const state = syncState.value
  if (state.status === 'syncing') return '同步中…'
  if (state.status === 'error') return state.error || '同步失败'
  const parts = [`本机 ${state.localCount} 条`, `服务器 ${state.serverCount} 条`]
  if (state.pendingCount) parts.push(`待发送 ${state.pendingCount} 条`)
  if (state.lastSyncAt) parts.push(`最后同步 ${formatClock(state.lastSyncAt)}`)
  return parts.join(' · ')
})

const accountLine = computed(() => (accountName.value ? `${accountName.value} · ${statusLine.value}` : statusLine.value))

async function loadMessages() {
  if (!store || !config.value) return
  const list = await store.listMessages(config.value.groupId, 300)
  messages.value = list
  scrollInto.value = list.length ? `m-${list.length - 1}` : ''
}

async function submit() {
  const text = draft.value
  if (!text.trim() || !engine) return
  draft.value = ''
  await engine.send(text)
  await loadMessages()
}

function manualSync() {
  if (engine) engine.syncNow()
}

function openSetup() {
  uni.navigateTo({ url: '/pages/setup/setup' })
}

function refreshSavedGroups() {
  savedGroups.value = loadGroups()
}

function onPickGroup(event) {
  const index = Number(event && event.detail ? event.detail.value : -1)
  const target = savedGroups.value[index]
  if (!target) return
  if (config.value && target.groupId === config.value.groupId) return
  if (!setActiveGroup(target.groupId)) {
    refreshSavedGroups()
    return
  }
  draft.value = ''
  boot()
}

async function boot() {
  const seq = ++bootSeq
  bootError.value = ''
  const sessionToken = getSessionToken()
  if (!sessionToken) {
    uni.reLaunch({ url: '/pages/login/login' })
    return
  }

  const cfg = loadConfig()
  if (!isConfigured(cfg)) {
    uni.reLaunch({ url: '/pages/setup/setup' })
    return
  }

  if (engine) {
    engine.dispose()
    engine = null
  }
  config.value = cfg
  groupName.value = cfg.groupName || '群聊'
  clientId.value = getClientId()
  refreshSavedGroups()

  const api = createApi({ baseUrl: resolveBaseUrl(), token: cfg.token, authToken: sessionToken })

  // 账号信息只从云端取，本地不缓存
  let me
  try {
    me = await api.me()
  } catch (error) {
    if (error.status === 401) {
      clearSession()
      uni.reLaunch({ url: '/pages/login/login' })
      return
    }
    bootError.value = error.message || '无法连接服务器'
    return
  }
  if (seq !== bootSeq) return
  accountName.value = me.account.username

  // 管理员可能在后台改了群名，进入群聊时向服务器刷新一次本机显示名称。
  try {
    const info = await api.lookup(cfg.groupId)
    if (seq !== bootSeq) return
    if (info && info.name && info.name !== cfg.groupName) {
      updateGroupName(cfg.groupId, info.name)
      groupName.value = info.name
      config.value = { ...cfg, groupName: info.name }
      refreshSavedGroups()
    }
  } catch (error) {
    // 群名同步失败不阻塞进入，后续同步会给出具体的网络或加入码提示。
  }
  if (seq !== bootSeq) return

  if (!store) {
    store = createStore()
    await store.init()
  }

  if (engine) engine.dispose()
  engine = createSyncEngine({
    api,
    store,
    config: { ...cfg, clientId: clientId.value, senderName: accountName.value },
    onState: (state) => {
      syncState.value = state
    },
    onData: loadMessages
  })

  await loadMessages()
  if (seq !== bootSeq) return
  engine.start()
}

onLoad(() => {
  boot()
})

onShow(() => {
  refreshSavedGroups()
  const current = loadConfig()
  // 在设置页把群组全部移除后返回聊天页：不再沿用旧连接，回到设置页重新加入。
  if (!isConfigured(current)) {
    if (engine) {
      engine.dispose()
      engine = null
    }
    config.value = null
    uni.reLaunch({ url: '/pages/setup/setup' })
    return
  }
  if (engine && config.value && (current.groupId !== config.value.groupId || current.token !== config.value.token)) {
    boot()
    return
  }
  if (engine) engine.start()
})

onHide(() => {
  if (engine) engine.stop()
})

onUnload(() => {
  if (engine) engine.dispose()
  engine = null
})
</script>

<style>
.page {
  display: flex;
  flex-direction: column;
  height: 100vh;
  background-color: #f2f3f5;
}

.bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16rpx 24rpx;
  background-color: #ffffff;
  border-bottom: 1rpx solid #e5e6eb;
}

.bar-main {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
}

.group-name {
  font-size: 32rpx;
  font-weight: 600;
}

.group-picker-wrap {
  align-self: flex-start;
  max-width: 100%;
}

.group-picker {
  display: flex;
  align-items: center;
  max-width: 100%;
}

.group-picker .group-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.picker-arrow {
  flex: none;
  margin-left: 8rpx;
  font-size: 24rpx;
  color: #86909c;
}

.group-meta {
  font-size: 22rpx;
  color: #86909c;
  margin-top: 6rpx;
}

.bar-actions {
  display: flex;
  flex-direction: row;
}

.mini {
  font-size: 24rpx;
  line-height: 56rpx;
  height: 56rpx;
  padding: 0 20rpx;
  margin-left: 12rpx;
  color: #165dff;
  background-color: #f2f6ff;
  border-radius: 8rpx;
}

.notice {
  padding: 14rpx 24rpx;
  font-size: 24rpx;
  color: #8a5a00;
  background-color: #fff7e6;
}

.notice.error {
  color: #a8071a;
  background-color: #fff1f0;
}

.retry {
  margin-left: 12rpx;
  color: #165dff;
  text-decoration: underline;
}

.list {
  flex: 1;
  overflow: hidden;
  padding: 16rpx 0;
}

.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 120rpx 40rpx;
  color: #86909c;
  font-size: 28rpx;
}

.empty-sub {
  margin-top: 12rpx;
  font-size: 24rpx;
  color: #a9aeb8;
}

.row {
  display: flex;
  justify-content: flex-start;
  padding: 8rpx 24rpx;
}

.row.mine {
  justify-content: flex-end;
}

.bubble {
  max-width: 74%;
  padding: 16rpx 20rpx;
  background-color: #ffffff;
  border-radius: 14rpx;
}

.row.mine .bubble {
  background-color: #d6e4ff;
}

.meta {
  display: flex;
  align-items: baseline;
  margin-bottom: 6rpx;
}

.sender {
  font-size: 22rpx;
  color: #4e5969;
  margin-right: 12rpx;
}

.time {
  font-size: 20rpx;
  color: #a9aeb8;
}

.body {
  font-size: 30rpx;
  line-height: 42rpx;
  word-break: break-all;
}

.pending {
  margin-top: 6rpx;
  font-size: 20rpx;
  color: #86909c;
}

.composer {
  display: flex;
  align-items: center;
  padding: 16rpx 24rpx;
  background-color: #ffffff;
  border-top: 1rpx solid #e5e6eb;
}

.text-input {
  flex: 1;
  height: 76rpx;
  padding: 0 20rpx;
  font-size: 30rpx;
  background-color: #f2f3f5;
  border-radius: 10rpx;
}

.send {
  width: 140rpx;
  height: 76rpx;
  margin-left: 16rpx;
  line-height: 76rpx;
  font-size: 28rpx;
  color: #ffffff;
  background-color: #165dff;
  border-radius: 10rpx;
}

.send[disabled] {
  background-color: #c9cdd4;
  color: #ffffff;
}
</style>
