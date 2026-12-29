/**
 * Где именно идёт чтение сцены.
 *
 * Обновление сайта нельзя применять в этих маршрутах: перезагрузка прервёт
 * чтение. Карта/сетка/порядок, обзор главы (`/story/<chapter>`) и панель
 * операции (`/story/event/<chapter>`) читалкой не являются.
 */
export function isReaderRoute(pathname: string): boolean {
  const path = pathname || '/';
  if (path === '/story/map' || path === '/story/grid' || path === '/story/grid/lines' || path === '/story/order') {
    return false;
  }
  if (!path.startsWith('/story/')) return false;

  const segments = path.split('/').filter(Boolean);
  if (path.startsWith('/story/event/')) {
    // /story/event/<chapter> — панель главы; с операцией уже читалка.
    return segments.length >= 4;
  }
  // /story/<chapter> — обзор главы; /story/<path/...> — сцена читалки.
  return segments.length > 2;
}
