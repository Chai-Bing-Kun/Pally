<template>
  <view class="page">
    <view class="brand">
      <text class="logo">Pally</text>
      <text class="slogan">小群体的通讯工具</text>
    </view>

    <view class="card">
      <view class="field">
        <text class="label">账号</text>
        <input v-model="username" class="input" placeholder="请输入账号" />
      </view>
      <view class="field">
        <text class="label">密码</text>
        <input v-model="password" class="input" password placeholder="请输入密码" @confirm="submit" />
      </view>

      <button class="btn" :disabled="busy" @click="submit">{{ busy ? '登录中…' : '登录' }}</button>
      <view v-if="error" class="error">{{ error }}</view>
    </view>

    <view class="footer">账号由管理员在云端统一分配，本应用不开放注册。</view>
  </view>
</template>

<script setup>
import { ref } from 'vue'
import { createApi } from '../../lib/api.js'
import { isConfigured, loadConfig } from '../../lib/profile.js'
import { resolveBaseUrl } from '../../lib/server.js'
import { setSessionToken } from '../../lib/session.js'

const username = ref('')
const password = ref('')
const busy = ref(false)
const error = ref('')

function mapLoginError(err) {
  if (!err || err.status === 0) return '无法连接服务器，请检查服务器地址和网络'
  if (err.status === 401) return '账号或密码不正确'
  if (err.status === 400) return '请输入账号和密码'
  return `登录失败：${err.message}`
}

async function submit() {
  if (busy.value) return
  error.value = ''
  const name = username.value.trim()
  const pwd = password.value

  if (!name || !pwd) {
    error.value = '请输入账号和密码'
    return
  }

  busy.value = true
  try {
    const api = createApi({ baseUrl: resolveBaseUrl(), token: '' })
    const res = await api.login(name, pwd)
    setSessionToken(res.token)

    const cfg = loadConfig()
    uni.reLaunch({ url: isConfigured(cfg) ? '/pages/chat/chat' : '/pages/setup/setup' })
  } catch (err) {
    error.value = mapLoginError(err)
  } finally {
    busy.value = false
  }
}
</script>

<style>
.page {
  min-height: 100vh;
  padding: 60rpx 40rpx;
  box-sizing: border-box;
  background-color: #f2f3f5;
}

.brand {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 60rpx 0 50rpx;
}

.logo {
  font-size: 60rpx;
  font-weight: 700;
  letter-spacing: 2rpx;
  color: #165dff;
}

.slogan {
  margin-top: 12rpx;
  font-size: 24rpx;
  color: #86909c;
}

.card {
  background-color: #ffffff;
  border-radius: 16rpx;
  padding: 32rpx 28rpx;
}

.field {
  margin-bottom: 22rpx;
}

.label {
  font-size: 24rpx;
  color: #4e5969;
}

.input {
  height: 80rpx;
  margin-top: 8rpx;
  padding: 0 20rpx;
  font-size: 30rpx;
  background-color: #f2f3f5;
  border-radius: 10rpx;
}

.btn {
  height: 88rpx;
  line-height: 88rpx;
  margin-top: 12rpx;
  font-size: 32rpx;
  color: #ffffff;
  background-color: #165dff;
  border-radius: 12rpx;
}

.btn[disabled] {
  opacity: 0.6;
}

.error {
  margin-top: 18rpx;
  font-size: 26rpx;
  color: #a8071a;
  text-align: center;
}

.footer {
  margin-top: 40rpx;
  text-align: center;
  font-size: 22rpx;
  color: #a9aeb8;
}
</style>
