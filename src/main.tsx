import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { maybeAutoStartStoryTextSync } from './services/storyTextSync';
import {
  applyCachedOperatorNames,
  refreshOperatorNamesOverlay,
} from './services/operatorNamesOverlay';
import { initNativeShell, applyNativeViewport } from './platform/nativeShell';
import { platform } from './platform';
import { applySubdomainRedirect } from './utils/subdomains';
import {
  attachServiceWorker,
  checkUpdateOnPageLoad,
  markUpdateAvailable,
  maybeApplyPendingUpdate,
  recoverFromChunkLoadError,
  startUpdateWatcher,
} from './utils/appUpdate';
import { isReaderRoute } from './utils/storyRoutes';

// Поддомены operators/terminal/terra/translation открывают свой раздел
// ещё до монтирования React — без вспышки главной страницы.
applySubdomainRedirect();

// Событие Vite, когда не удалось предзагрузить/загрузить динамический чанк
// (например, после деплоя у старого открытого таба).
window.addEventListener('vite:preloadError', (event) => {
  const payload = (event as Event & { payload?: unknown }).payload;
  if (recoverFromChunkLoadError(payload)) event.preventDefault();
});

// Курсор из PC-версии игры (mouse/pc_mouse_mgr). Включается по умолчанию
// на устройствах с точным указателем (медиа-запрос в index.css отсекает тач).
// Отключение: localStorage.setItem('rhodes-cursor', 'off').
try {
  if (localStorage.getItem('rhodes-cursor') !== 'off') {
    document.documentElement.classList.add('rhodes-cursor');
  }
} catch {
  document.documentElement.classList.add('rhodes-cursor');
}

// До первого рендера: в Android-ландшафте включаем десктопный viewport,
// чтобы не было вспышки мобильной раскладки.
applyNativeViewport();

// PWA: новая версия не активируется сама посреди чтения.
// registerType: 'prompt' (vite.config.ts) — service worker ждёт, а обновление
// применяется при переходе между страницами или при перезагрузке
// (см. utils/appUpdate.ts и components/UpdateManager.tsx).
if ('serviceWorker' in navigator && platform.kind === 'web') {
  import('virtual:pwa-register')
    .then(({ registerSW }) => {
      registerSW({
        immediate: true,
        onNeedRefresh() {
          markUpdateAvailable();
          // В читалке не перезагружаемся посреди сцены (обновление применится
          // при выходе из неё), на остальных страницах — сразу. В dev-режиме
          // service worker обновляется на каждом изменении файлов: мгновенная
          // перезагрузка там даёт бесконечный цикл на панели главы.
          if (!isReaderRoute(window.location.pathname) && !import.meta.env.DEV) {
            void maybeApplyPendingUpdate();
          }
        },
        // Браузер сам проверяет обновление service worker не чаще раза в сутки.
        // После регистрации просим проверить сразу и дальше следим за версией
        // сборки через /version.json (см. utils/appUpdate.ts).
        onRegisteredSW(_swUrl, registration) {
          attachServiceWorker(registration ?? null);
          registration?.update().catch(() => {});
        },
      });
    })
    .catch(() => {});
}

// Проверка версии не зависит от того, успел ли зарегистрироваться SW:
// если он завис или недоступен, старый HTTP-кэш всё равно должен обновиться.
startUpdateWatcher();
// При загрузке/ручной перезагрузке сразу подхватываем свежую сборку
// (обычный вход в читалку пропускаем, чтобы не оборвать чтение).
void checkUpdateOnPageLoad();

// Русские имена оперативников — часть перевода (zoot-data/operator_names.json).
// Применяем кэш прошлого захода, затем на короткий таймаут ждём свежий файл:
// переименование подхватывается без пересборки сайта.
applyCachedOperatorNames();

async function bootstrap() {
  await refreshOperatorNamesOverlay();

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );

  // В нативных приложениях сразу начинает докачиваться текст сценариев.
  // На сайте это no-op: 75 МБ без спроса не качаем.
  maybeAutoStartStoryTextSync();

  void initNativeShell();
}

void bootstrap();
