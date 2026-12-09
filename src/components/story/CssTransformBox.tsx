import React from 'react';

// Unity/DOTween-имена `ease` → CSS-кривые. CSS умеет только cubic-bezier,
// поэтому это стандартные аппроксимации, а не точные формулы из DOTween.
const UNITY_EASE_CSS: Record<string, string> = {
  linear: 'linear',
  insine: 'cubic-bezier(0.47, 0, 0.745, 0.715)',
  outsine: 'cubic-bezier(0.39, 0.575, 0.565, 1)',
  inoutsine: 'cubic-bezier(0.445, 0.05, 0.55, 0.95)',
  inquad: 'cubic-bezier(0.55, 0.085, 0.68, 0.53)',
  outquad: 'cubic-bezier(0.25, 0.46, 0.45, 0.94)',
  inoutquad: 'cubic-bezier(0.455, 0.03, 0.515, 0.955)',
  incubic: 'cubic-bezier(0.55, 0.055, 0.675, 0.19)',
  outcubic: 'cubic-bezier(0.215, 0.61, 0.355, 1)',
  inoutcubic: 'cubic-bezier(0.645, 0.045, 0.355, 1)',
  inquart: 'cubic-bezier(0.895, 0.03, 0.685, 0.22)',
  outquart: 'cubic-bezier(0.165, 0.84, 0.44, 1)',
  inoutquart: 'cubic-bezier(0.77, 0, 0.175, 1)',
  inquint: 'cubic-bezier(0.755, 0.05, 0.855, 0.06)',
  outquint: 'cubic-bezier(0.23, 1, 0.32, 1)',
  inoutquint: 'cubic-bezier(0.86, 0, 0.07, 1)',
  inexpo: 'cubic-bezier(0.95, 0.05, 0.795, 0.035)',
  outexpo: 'cubic-bezier(0.19, 1, 0.22, 1)',
  inoutexpo: 'cubic-bezier(1, 0, 0, 1)',
  incirc: 'cubic-bezier(0.6, 0.04, 0.98, 0.335)',
  outcirc: 'cubic-bezier(0.075, 0.82, 0.165, 1)',
  inoutcirc: 'cubic-bezier(0.785, 0.135, 0.15, 0.86)',
  inback: 'cubic-bezier(0.6, -0.28, 0.735, 0.045)',
  outback: 'cubic-bezier(0.175, 0.885, 0.32, 1.275)',
  inoutback: 'cubic-bezier(0.68, -0.55, 0.265, 1.55)',
  // Отскок в одной cubic-bezier не выразить — ближайшее «упругое» затухание.
  inbounce: 'cubic-bezier(0.6, -0.28, 0.735, 0.045)',
  outbounce: 'cubic-bezier(0.175, 0.885, 0.32, 1.275)',
  inoutbounce: 'cubic-bezier(0.68, -0.55, 0.265, 1.55)',
  flash: 'cubic-bezier(0.445, 0.05, 0.55, 0.95)',
  inflash: 'cubic-bezier(0.55, 0.055, 0.675, 0.19)',
  outflash: 'cubic-bezier(0.215, 0.61, 0.355, 1)',
  inoutflash: 'cubic-bezier(0.645, 0.045, 0.355, 1)',
};

// В скриптах `ease` иногда числовой (enum DOTween.Ease): "6" → OutQuad и т.п.
const DOTWEEN_EASE_BY_INDEX: string[] = [
  '', 'linear', 'insine', 'outsine', 'inoutsine', 'inquad', 'outquad', 'inoutquad',
  'incubic', 'outcubic', 'inoutcubic', 'inquart', 'outquart', 'inoutquart',
  'inquint', 'outquint', 'inoutquint', 'inexpo', 'outexpo', 'inoutexpo',
  'incirc', 'outcirc', 'inoutcirc', 'inback', 'outback', 'inoutback',
  'inbounce', 'outbounce', 'inoutbounce', 'flash', 'inflash', 'outflash', 'inoutflash',
];

const DEFAULT_CSS_EASE = 'cubic-bezier(0.25, 0.1, 0.25, 1)';

export function getCssEase(ease?: string): string {
  if (ease === undefined || ease === null) return DEFAULT_CSS_EASE;
  const raw = String(ease).trim().toLowerCase();
  if (!raw) return DEFAULT_CSS_EASE;

  // Числовой enum DOTween: "6" → OutQuad, "1" → Linear.
  if (/^[+-]?\d+(\.\d+)?$/.test(raw)) {
    const name = DOTWEEN_EASE_BY_INDEX[Math.round(Number(raw))];
    return (name && UNITY_EASE_CSS[name]) || DEFAULT_CSS_EASE;
  }

  // Unity-имена: "OutQuad", "InOutCubic", "InOutQuint", "OutCirc"…
  const key = raw.replace(/[\s_-]/g, '');
  const tableHit = UNITY_EASE_CSS[key];
  if (tableHit) return tableHit;

  // Старые CSS-имена и их варианты (easeIn / ease-out / easeInOut / linear).
  if (key.includes('linear')) return 'linear';
  if (key.includes('easeinout')) return 'cubic-bezier(0.42, 0, 0.58, 1)';
  if (key.includes('easein')) return 'cubic-bezier(0.42, 0, 1, 1)';
  if (key.includes('easeout')) return 'cubic-bezier(0, 0, 0.58, 1)';
  return DEFAULT_CSS_EASE;
}

export interface CssTransformBoxProps {
  x?: number;
  y?: number;
  scaleX?: number;
  scaleY?: number;
  xFrom?: number;
  yFrom?: number;
  scaleXFrom?: number;
  scaleYFrom?: number;
  duration?: number;
  ease?: string;
  unit?: '%' | 'px';
  tweenId?: string | number;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}

export const CssTransformBox: React.FC<CssTransformBoxProps> = React.memo(({
  x = 0,
  y = 0,
  scaleX = 1,
  scaleY = 1,
  xFrom,
  yFrom,
  scaleXFrom,
  scaleYFrom,
  duration = 0,
  ease = "easeInOut",
  unit = '%',
  tweenId,
  className = "",
  style = {},
  children
}) => {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const lastTargetRef = React.useRef({ x, y, scaleX, scaleY });
  const lastTweenIdRef = React.useRef<string | number | undefined>(tweenId);
  const isFirstRender = React.useRef(true);

  React.useLayoutEffect(() => {
    const node = containerRef.current;
    if (!node) return;

    const prev = { ...lastTargetRef.current };
    const targetChanged = 
      prev.x !== x || 
      prev.y !== y || 
      prev.scaleX !== scaleX || 
      prev.scaleY !== scaleY;

    const tweenChanged = tweenId !== undefined && tweenId !== lastTweenIdRef.current;
    lastTweenIdRef.current = tweenId;

    const fromProvided = 
      xFrom !== undefined || 
      yFrom !== undefined || 
      scaleXFrom !== undefined || 
      scaleYFrom !== undefined;

    const cssEase = getCssEase(ease);
    const targetTransform = `translate3d(${x}${unit}, ${y}${unit}, 0px) scale(${scaleX}, ${scaleY})`;

    if (isFirstRender.current) {
      isFirstRender.current = false;
      lastTargetRef.current = { x, y, scaleX, scaleY };

      if (fromProvided && duration > 0) {
        const startX = xFrom !== undefined ? xFrom : 0;
        const startY = yFrom !== undefined ? yFrom : 0;
        const startScaleX = scaleXFrom !== undefined ? scaleXFrom : 1;
        const startScaleY = scaleYFrom !== undefined ? scaleYFrom : 1;
        const startTransform = `translate3d(${startX}${unit}, ${startY}${unit}, 0px) scale(${startScaleX}, ${startScaleY})`;

        node.style.transition = 'none';
        node.style.transform = startTransform;

        // Force browser layout flush
        void node.offsetHeight;

        const animationFrame = requestAnimationFrame(() => {
          if (containerRef.current) {
            containerRef.current.style.transition = `transform ${duration}s ${cssEase}`;
            containerRef.current.style.transform = targetTransform;
          }
        });
        return () => cancelAnimationFrame(animationFrame);
      } else {
        node.style.transition = 'none';
        node.style.transform = targetTransform;
      }
      return;
    }

    // Only start new transition if target changed or a new tween was dispatched.
    // Prevents cancelling/resetting running animations on unrelated parent re-renders.
    if (targetChanged || tweenChanged) {
      lastTargetRef.current = { x, y, scaleX, scaleY };

      let startTransform: string;
      if (fromProvided) {
        const startX = xFrom !== undefined ? xFrom : prev.x;
        const startY = yFrom !== undefined ? yFrom : prev.y;
        const startScaleX = scaleXFrom !== undefined ? scaleXFrom : prev.scaleX;
        const startScaleY = scaleYFrom !== undefined ? scaleYFrom : prev.scaleY;
        startTransform = `translate3d(${startX}${unit}, ${startY}${unit}, 0px) scale(${startScaleX}, ${startScaleY})`;
      } else {
        const computed = window.getComputedStyle(node).transform;
        startTransform = (computed && computed !== 'none') 
          ? computed 
          : `translate3d(${prev.x}${unit}, ${prev.y}${unit}, 0px) scale(${prev.scaleX}, ${prev.scaleY})`;
      }

      node.style.transition = 'none';
      node.style.transform = startTransform;

      // Force browser reflow
      void node.offsetHeight;

      const animationFrame = requestAnimationFrame(() => {
        if (containerRef.current) {
          containerRef.current.style.transition = duration > 0 ? `transform ${duration}s ${cssEase}` : 'none';
          containerRef.current.style.transform = targetTransform;
        }
      });
      return () => cancelAnimationFrame(animationFrame);
    }
  }, [x, y, scaleX, scaleY, xFrom, yFrom, scaleXFrom, scaleYFrom, duration, ease, unit, tweenId]);

  return (
    <div 
      ref={containerRef}
      className={className} 
      style={{ 
        ...style, 
        transformOrigin: 'center center',
        willChange: 'transform'
      }}
    >
      {children}
    </div>
  );
});

