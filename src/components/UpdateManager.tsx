import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { maybeApplyPendingUpdate } from '../utils/appUpdate';
import { isReaderRoute } from '../utils/storyRoutes';

/**
 * Применяет готовое обновление при переходе между страницами.
 *
 * В читалке ничего не делает: если новая версия появилась во время чтения,
 * она применится, когда пользователь выйдет из сцены на обычную страницу.
 */
export function UpdateManager() {
  const location = useLocation();
  const lastLocationRef = useRef(`${location.pathname}${location.search}`);

  useEffect(() => {
    const current = `${location.pathname}${location.search}`;
    if (lastLocationRef.current === current) return;
    lastLocationRef.current = current;

    // Вход в читалку не должен вызывать перезагрузку.
    if (isReaderRoute(location.pathname)) return;

    void maybeApplyPendingUpdate();
  }, [location.pathname, location.search]);

  return null;
}
