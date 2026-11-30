<script setup lang="ts">
import { ref } from 'vue';
import { api } from '../api';

const emit = defineEmits<{
  (e: 'loggedIn', user: { id: string; email: string; nickname: string }): void;
  (e: 'goLogin'): void;
}>();

const nickname = ref('');
const email = ref('');
const password = ref('');
const inviteCode = ref('');
const error = ref('');
const busy = ref(false);

async function submit() {
  error.value = '';
  busy.value = true;
  try {
    const body: Record<string, string> = {
      nickname: nickname.value,
      email: email.value,
      password: password.value,
    };
    if (inviteCode.value.trim()) body.inviteCode = inviteCode.value.trim();
    const res = await api<{ user: { id: string; email: string; nickname: string } }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    emit('loggedIn', res.user);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '注册失败';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="card">
    <h1>创建账号</h1>
    <p class="notice">邮箱验证暂未启用。密码至少 8 位且同时包含字母和数字。</p>
    <form @submit.prevent="submit">
      <label for="reg-nickname">昵称</label>
      <input id="reg-nickname" v-model="nickname" autocomplete="nickname" required maxlength="40" />
      <label for="reg-email">邮箱</label>
      <input id="reg-email" v-model="email" type="email" autocomplete="username" required />
      <label for="reg-password">密码</label>
      <input id="reg-password" v-model="password" type="password" autocomplete="new-password" required minlength="8" />
      <label for="reg-invite">邀请码（站点要求时填写）</label>
      <input id="reg-invite" v-model="inviteCode" autocomplete="off" />
      <p v-if="error" class="error">{{ error }}</p>
      <div class="row" style="margin-top: 18px">
        <button type="submit" :disabled="busy">注册并登录</button>
        <button type="button" class="secondary" @click="emit('goLogin')">已有账号</button>
      </div>
    </form>
    <p><small>注册即表示同意用户协议与隐私政策；具体条款由站点管理员填写。</small></p>
  </section>
</template>
