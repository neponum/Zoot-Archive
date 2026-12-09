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

export interface BgEffectState {
  name: string;
  layer: number;
  /** Время фейда появления/исчезновения, сек (`fadetime`). */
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

export const StoryBgEffectLayer: React.FC<{ effect: BgEffectState | null }> = ({
  effect,
}) => {  // Слой помнит последний показанный эффект, чтобы успеть погасить его по
  // `duration`, когда эффект снимают (`effect = null`): очистка слоя не
  // должна обрывать соседние слои.
  const [shown, setShown] = useState<BgEffectState | null>(effect);
  const [visible, setVisible] = useState(false);
  const shownRef = useRef<BgEffectState | null>(effect);
  const fadeTimerRef = useRef<number | null>(null);
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    if (fadeTimerRef.current !== null) {
      window.clearTimeout(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }

    if (!effect) {
      setVisible(false);
      const previous = shownRef.current;
      const hold = previous ? Math.max(0, previous.duration ?? 0) * 1000 : 0;
      if (previous && hold > 0) {
        fadeTimerRef.current = window.setTimeout(() => {
          setShown(null);
          shownRef.current = null;
          fadeTimerRef.current = null;
        }, hold);
      } else {
        setShown(null);
        shownRef.current = null;
      }
      return undefined;
    }

    shownRef.current = effect;
    setShown(effect);

    const appear = Math.max(0, effect.duration ?? 0);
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
  }, [effect?.name, effect?.layer, effect?.duration, effect?.fadeType]);

  useEffect(() => () => {
    if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
    if (fadeTimerRef.current !== null) window.clearTimeout(fadeTimerRef.current);
  }, []);

  if (!shown) return null;

  const fade = Math.max(0, shown.duration ?? 0);

  return (
    <div
      className="pointer-events-none absolute inset-0"
      style={{
        opacity: visible ? 1 : 0,
        transition: fade > 0 ? `opacity ${fade}s ${getFadeEase(shown.fadeType)}` : 'none',
      }}
    >
      <StoryFxCanvas key={shown.name} name={shown.name} />
    </div>
  );
};

/**
 * Постоянный слот `[bgeffect]` для одного слоя.
 *
 * Раньше слой рендерился через `.map()` по активным эффектам и при снятии
 * эффекта размонтировался мгновенно — fade-out по `fadetime` не успевал
 * проиграться. Слот остаётся в дереве и передаёт `effect = null`: компонент
 * выше гасит последний показанный эффект и только потом очищает его.
 */
export const StoryBgEffectSlot: React.FC<{ effect: BgEffectState | null }> = ({
  effect,
}) => {
  // Смещение берём с последнего живого эффекта: во время fade-out
  // `effect` уже null, а картинка ещё видна и не должна прыгнуть в (0, 0).
  const lastRef = useRef<BgEffectState | null>(effect);
  if (effect) lastRef.current = effect;
  const source = effect ?? lastRef.current;

  // Положительный `y` в `[bgeffect]` поднимает эффект, но слой фоновых
  // эффектов в AVG стоит чуть выше нижней кромки сцены: очаг пламени
  // (`$eb_burn` в DS-ST-1) оказывался над фоном. Верхние эффекты (`y = 0`)
  // и отрицательные `y` не трогаем, чтобы не сдвигать солнце/снег.
  const rawY = source?.y ?? 0;
  const effectY = rawY > 0 ? Math.max(0, rawY - 60) : rawY;

  return (
    <div
      className="pointer-events-none absolute inset-0 z-[24]"
      style={{
        transform: `translate(${((source?.x ?? 0) / 1280) * 100}%, ${(-effectY / 720) * 100}%)`,
      }}
    >
      <StoryBgEffectLayer effect={effect} />
    </div>
  );
};
