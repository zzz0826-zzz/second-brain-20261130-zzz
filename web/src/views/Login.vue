<script setup lang="ts">
import { ref } from 'vue';
import { api } from '../api';

const props = defineProps<{ workspaceName?: string }>();
const emit = defineEmits<{
  (e: 'loggedIn', user: { id: string; email: string; nickname: string }): void;
  (e: 'goRegister'): void;
}>();

const email = ref('');
const password = ref('');
const error = ref('');
const busy = ref(false);

async function submit() {
  error.value = '';
  busy.value = true;
  try {
    const res = await api<{ user: { id: string; email: string; nickname: string } }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: email.value, password: password.value }),
    });
    emit('loggedIn', res.user);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '登录失败';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="card">
    <h1>欢迎回来</h1>
    <p><small>登录你的{{ props.workspaceName || '工作台' }}，数据只在自己账号内可见。</small></p>
    <form @submit.prevent="submit">
      <label for="login-email">邮箱</label>
      <input id="login-email" v-model="email" type="email" autocomplete="username" required />
      <label for="login-password">密码</label>
      <input id="login-password" v-model="password" type="password" autocomplete="current-password" required />
      <p v-if="error" class="error">{{ error }}</p>
      <div class="row" style="margin-top: 18px">
        <button type="submit" :disabled="busy">登录</button>
        <button type="button" class="secondary" @click="emit('goRegister')">注册账号</button>
      </div>
    </form>
  </section>
</template>
