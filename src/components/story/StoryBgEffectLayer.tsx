import React, { useEffect, useRef, useState } from 'react';
import { StoryFxCanvas } from './StoryFxCanvas';

/**
 * Фоновые эффекты сценария (`[bgeffect]`).
 *
 * Настоящие `$eb_*` — Unity-префабы с частицами: они выгружены в
 * `ZOOT-DATA/avgfx` и рисуются `StoryFxCanvas`. Приближённых CSS-заглушек
 * больше нет: если данных эффекта нет, сцена остаётся без него — лучше
 * пусто, чем неверная картинка.
 */

/**
 * Полноэкранные плёночные маски (`$eb_whitemask`, `$eb_blackmask`,
 * `$e_whitemask`, `$e_blackmask`). В скриптах у них иногда задан `x`,
 * но сдвигать такую маску нельзя: она перестаёт покрывать весь кадр.
 */
export function isFullscreenMaskEffect(name?: string | null): boolean {
  const lower = (name || '').replace(/^\$/, '').trim().toLowerCase();
  // Парсер подставляет вместо `$eb_whitemask` имя префаба из story_variables
  // (`AVG_062_white_01`), поэтому проверяем и переменные, и итоговые префабы.
  return (
    lower.endsWith('whitemask') ||
    lower.endsWith('blackmask') ||
    lower === 'avg_062_white_01' ||
    lower === 'avg_062_white_02' ||
    lower === 'avg_062_black_01' ||
    lower === 'avg_062_black_02'
  );
}

export interface BgEffectState {
  id?: string;
  name: string;
  layer: number;
  /** Время фейда появления (`fadetime`), сек. */
  duration?: number;
  /** Кривая фейда (`fadetype`). */
  fadeType?: string;
  /** Смещение эффекта в координатах сцены 1280×720. */
  x?: number;
  y?: number;
}

/** CSS-кривая по `fadetype`; неизвестное значение — мягкий ease-in-out. */
const getFadeEase = (fadeType?: string): string => {
  switch ((fadeType || '').trim().toLowerCase()) {
    case 'linear':
      return 'linear';
    case 'in':
    case 'easein':
      return 'ease-in';
    case 'out':
    case 'easeout':
      return 'ease-out';
    default:
      return 'ease-in-out';
  }
};

export const StoryBgEffectLayer: React.FC<{
  effect: BgEffectState | null;
  /** Явный срок жизни из сценария (`duration` тега `[effect]`), сек. */
  lifeSeconds?: number;
  /** Фейд при снятии командой сценария (`fadetime` у снимающего тега). */
  exitSeconds?: number;
  /** true для слота `[bgeffect]`: циклические префабы живут до снятия сценарием. */
  bgSlot?: boolean;
  /**
   * Вызывается после того, как эффект сам отыграл и погас по прозрачности.
   * Для `[effect]` удаляет экземпляр из `activeEffects`, для одноразового
   * `[bgeffect]` — из `bgEffects` по его `id`.
   */
  onComplete?: (completedId?: string) => void;
}> = ({ effect, lifeSeconds, exitSeconds, bgSlot = false, onComplete }) => {
  // Слой помнит последний показанный эффект, чтобы успеть погасить его по
  // `duration`, когда эффект снимают (`effect = null`): очистка слоя не
  // должна обрывать соседние слои.
  const [shown, setShown] = useState<BgEffectState | null>(effect);
  const [visible, setVisible] = useState(false);
  const [animFade, setAnimFade] = useState(0);
  const shownRef = useRef<BgEffectState | null>(effect);
  const fadeTimerRef = useRef<number | null>(null);
  const frameRef = useRef<number | null>(null);
  const completeTimerRef = useRef<number | null>(null);
  const completedIdRef = useRef<string | null>(null);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const handleCanvasComplete = () => {
    if (completeTimerRef.current !== null) return;
    const completedId = shownRef.current?.id;
    completedIdRef.current = completedId ?? '__done__';
    setAnimFade(0.25);
    setVisible(false);
    completeTimerRef.current = window.setTimeout(() => {
      completeTimerRef.current = null;
      onCompleteRef.current?.(completedId);
    }, 290);
  };

  useEffect(() => {
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    if (fadeTimerRef.current !== null) {
      window.clearTimeout(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
    if (completeTimerRef.current !== null) {
      window.clearTimeout(completeTimerRef.current);
      completeTimerRef.current = null;
    }

    if (!effect) {
      const previous = shownRef.current;
      // Если эффект уже погас и размонтируется по своему `onComplete`,
      // не держим его второй раз в дереве.
      if (
        previous &&
        completedIdRef.current !== null &&
        (completedIdRef.current === '__done__' || completedIdRef.current === previous.id)
      ) {
        completedIdRef.current = null;
        setShown(null);
        shownRef.current = null;
        setVisible(false);
        return undefined;
      }

      const holdSeconds = Math.max(0, exitSeconds ?? 0);
      setAnimFade(holdSeconds);
      setVisible(false);
      if (previous && holdSeconds > 0) {
        fadeTimerRef.current = window.setTimeout(() => {
          setShown(null);
          shownRef.current = null;
          fadeTimerRef.current = null;
        }, holdSeconds * 1000);
      } else {
        setShown(null);
        shownRef.current = null;
      }
      return undefined;
    }

    completedIdRef.current = null;
    shownRef.current = effect;
    setShown(effect);

    const appear = Math.max(0, effect.duration ?? 0);
    setAnimFade(appear);
    if (appear <= 0) {
      setVisible(true);
      return undefined;
    }

    // Два кадра: даём браузеру нарисовать opacity:0, затем включаем переход.
    setVisible(false);
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = window.requestAnimationFrame(() => {
        frameRef.current = null;
        setVisible(true);
      });
    });
    return undefined;
  }, [effect?.id, effect?.name, effect?.layer, effect?.duration, effect?.fadeType, exitSeconds]);

  useEffect(() => () => {
    if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
    if (fadeTimerRef.current !== null) window.clearTimeout(fadeTimerRef.current);
    if (completeTimerRef.current !== null) window.clearTimeout(completeTimerRef.current);
  }, []);

  if (!shown) return null;

  const fade = animFade;

  return (
    <div
      className="pointer-events-none absolute inset-0"
      style={{
        opacity: visible ? 1 : 0,
        transition: fade > 0 ? `opacity ${fade}s ${getFadeEase(shown.fadeType)}` : 'none',
      }}
    >
      <StoryFxCanvas
        key={shown.id ?? shown.name}
        name={shown.name}
        duration={lifeSeconds}
        bgSlot={bgSlot}
        onComplete={handleCanvasComplete}
      />
    </div>
  );
};

/**
 * Постоянный слот одного слоя `[bgeffect]`.
 *
 * Слот остаётся в дереве и передаёт `effect = null`: компонент выше гасит
 * последний показанный эффект по `exitSeconds` и только потом очищает его.
 * Одноразовые префабы на слое `bgeffect` доигрывают сами и вызывают
 * `onAutoRemove` с их `id`, чтобы не оставлять в состоянии зависший слой.
 */
export const StoryBgEffectSlot: React.FC<{
  effect: BgEffectState | null;
  clearFadeSeconds?: number;
  onAutoRemove?: (id: string) => void;
}> = ({ effect, clearFadeSeconds, onAutoRemove }) => {
  // Смещение берём с последнего живого эффекта: во время fade-out
  // `effect` уже null, а картинка ещё видна и не должна прыгнуть в (0, 0).
  const lastRef = useRef<BgEffectState | null>(effect);
  if (effect) lastRef.current = effect;
  const source = effect ?? lastRef.current;

  // Полноэкранные маски не сдвигаем: в act51side ST-2 `$eb_whitemask`
  // получает x=-300/-20/300 и уезжает вбок, оставляя часть кадра открытой.
  const isMask = isFullscreenMaskEffect(source?.name);
  const effectX = isMask ? 0 : (source?.x ?? 0);

  // Координаты `x/y` в сценарии — пиксели сцены 1280×720 с центром (0, 0)
  // и +Y вверх. Положительный `y` в `[bgeffect]` поднимает эффект, но слой
  // фоновых эффектов в AVG стоит чуть выше нижней кромки сцены: очаг пламени
  // (`$eb_burn` в DS-ST-1, `y=60`) оказывался над фоном. Верхние эффекты
  // (`y = 0`) и отрицательные `y` не трогаем, чтобы не сдвигать солнце/снег.
  const rawY = source?.y ?? 0;
  const effectY = isMask ? 0 : rawY > 0 ? Math.max(0, rawY - 60) : rawY;

  return (
    <div
      className="pointer-events-none absolute inset-0 z-[24]"
      style={{
        transform: `translate(${(effectX / 1280) * 100}%, ${(-effectY / 720) * 100}%)`,
      }}
    >
      <StoryBgEffectLayer
        effect={effect}
        exitSeconds={clearFadeSeconds}
        bgSlot={true}
        onComplete={
          onAutoRemove
            ? (completedId) => {
                if (completedId) onAutoRemove(completedId);
              }
            : undefined
        }
      />
    </div>
  );
};
