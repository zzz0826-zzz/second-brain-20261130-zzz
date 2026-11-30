import { createApp } from 'vue';
import App from './App.vue';
import './styles.css';

createApp(App).mount('#app');

// PWA：仅安全上下文（https / localhost）注册，file:// 跳过；SW 只缓存静态资源。
if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then((reg) => {
      let refreshing = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        // 首次安装不刷新；只有「新版本接管」时强制刷新一次，避免缓存锁死旧版
        if (!hadController || refreshing) return;
        refreshing = true;
        window.location.reload();
      });
      // 检查更新：返回是否有新版本；有新版则让 waiting worker 接管（触发 controllerchange 刷新）
      (window as Window & { __wbPwaUpdate?: () => Promise<boolean> }).__wbPwaUpdate = async () => {
        await reg.update();
        const waiting = reg.waiting ?? (reg.installing ? null : null);
        if (waiting) {
          waiting.postMessage({ type: 'SKIP_WAITING' });
          return true;
        }
        return false;
      };
      // 发现新版本已下载待接管时，暴露订阅供 UI 提示
      (window as Window & { __wbPwaHasUpdate?: () => boolean }).__wbPwaHasUpdate = () => Boolean(reg.waiting);
    }).catch(() => undefined);
  });
}
