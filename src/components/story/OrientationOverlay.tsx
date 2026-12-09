import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { Smartphone } from 'lucide-react';
import { UI_STRINGS } from '../../translations';
import type { Language } from '../../types';

interface OrientationOverlayProps {
  /** Язык интерфейса: подсказка переводится на все языки проекта. */
  lang?: Language;
}

export const OrientationOverlay: React.FC<OrientationOverlayProps> = ({ lang = 'en_US' }) => {
  const [showOverlay, setShowOverlay] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const t = UI_STRINGS[lang] as Record<string, string>;
  const isRu = lang === 'ru_RU' || lang === 'ru_RU_CN';

  // Показываем только на устройствах с грубым указателем (телефоны/планшеты).
  // Узкое окно десктопа — не повод блокировать читалку.
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const mqlPortrait = window.matchMedia('(orientation: portrait)');
    const mqlCoarse = window.matchMedia('(pointer: coarse)');
    const mqlReduced = window.matchMedia('(prefers-reduced-motion: reduce)');

    let prevShouldShow = false;
    const update = () => {
      const shouldShow = mqlCoarse.matches && mqlPortrait.matches;
      // Новый поворот/смена устройства — снимаем прежнее «продолжить всё равно».
      if (shouldShow !== prevShouldShow) {
        prevShouldShow = shouldShow;
        setDismissed(false);
      }
      setShowOverlay(shouldShow);
      setReducedMotion(mqlReduced.matches);
    };

    update();

    // Никакого setInterval: достаточно resize и изменений matchMedia.
    window.addEventListener('resize', update);
    mqlPortrait.addEventListener('change', update);
    mqlCoarse.addEventListener('change', update);
    mqlReduced.addEventListener('change', update);

    return () => {
      window.removeEventListener('resize', update);
      mqlPortrait.removeEventListener('change', update);
      mqlCoarse.removeEventListener('change', update);
      mqlReduced.removeEventListener('change', update);
    };
  }, []);

  // В fullscreen портал должен жить внутри fullscreen-элемента, иначе оверлей
  // не виден (он вне поддерева, которое браузер показывает на весь экран).
  useEffect(() => {
    if (typeof document === 'undefined') return;

    const resolveHost = () => {
      setHost((document.fullscreenElement as HTMLElement | null) ?? document.body);
    };

    resolveHost();
    document.addEventListener('fullscreenchange', resolveHost);
    document.addEventListener('webkitfullscreenchange', resolveHost as EventListener);
    return () => {
      document.removeEventListener('fullscreenchange', resolveHost);
      document.removeEventListener('webkitfullscreenchange', resolveHost as EventListener);
    };
  }, []);

  if (typeof document === 'undefined') return null;

  const visible = showOverlay && !dismissed;

  const overlay = (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="orientation-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.3 }}
          style={{ zIndex: 999999 }}
          className="fixed inset-0 bg-[#050505] flex flex-col items-center justify-center p-8 text-center touch-none select-none pointer-events-auto"
        >
          <motion.div
            animate={reducedMotion ? undefined : { rotate: 90 }}
            transition={
              reducedMotion
                ? undefined
                : { duration: 2, repeat: Infinity, ease: 'easeInOut' }
            }
            className="mb-8"
          >
            <Smartphone className="w-24 h-24 text-white/40" />
          </motion.div>
          <h2 className="text-white text-2xl font-bold tracking-[0.2em] mb-4 uppercase">
            {t.rotate_title || 'Please rotate your device'}
          </h2>
          <p className="text-white/60 text-lg max-w-xs leading-relaxed">
            {t.rotate_body || 'This experience is optimized for landscape orientation.'}
          </p>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            className="mt-8 rounded-full border border-white/20 px-5 py-2 text-[11px] font-bold uppercase tracking-[0.18em] text-white/60 transition-colors hover:border-white/50 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/60"
          >
            {isRu ? 'Продолжить всё равно' : 'Continue anyway'}
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );

  return createPortal(overlay, host ?? document.body);
};
