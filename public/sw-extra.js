// Дополнение к сгенерированному Workbox service worker.
// При активации новой версии SW принудительно перезагружаем старые открытые
// вкладки (кроме читалки сцен), чтобы застрявшие на старой оболочке клиенты
// сразу попали на /api/clear-cache и получили свежую сборку.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        // includeUncontrolled не передаём: на первой установке SW клиентов,
        // которыми он управляет, ещё нет — перезагружать ничего не нужно.
        const clients = await self.clients.matchAll({ type: 'window' });
        for (const client of clients) {
          let url;
          try {
            url = new URL(client.url);
          } catch {
            continue;
          }
          if (url.origin !== self.location.origin) continue;
          const path = url.pathname;
          // Читалку сцен не прерываем: обновление применится при выходе из неё.
          const reader =
            /^\/story\/(?!map(?:\/|$)|grid(?:\/|$)|order(?:\/|$))/.test(path);
          if (reader) continue;
          const next = path + url.search;
          await client.navigate(
            '/api/clear-cache?next=' + encodeURIComponent(next)
          );
        }
      } catch {
        /* если клиент закрылся — ничего страшного */
      }
    })()
  );
});
