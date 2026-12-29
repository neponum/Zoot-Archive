import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '../../lib/utils';
import { StoryLine } from '../../types';
import { MemoizedTypewriter } from './Typewriter';

interface StickerLayerProps {
  stickers: StoryLine[];
  isSkipping?: boolean;
  shouldSkipTypewriter?: boolean;
  skipSpeed?: number;
  fontFamily?: string;
  onTypewriterFinished?: () => void;
}

const SCENE_WIDTH = 1280;
const SCENE_HEIGHT = 720;

function getStickerText(sticker: StoryLine): string {
  return sticker.text?.replace(/\\n/g, '\n') || '';
}

/** Горизонтальный интервал, который занимает стикер на сцене 1280×720. */
function stickerHorizontalRange(sticker: StoryLine): [number, number] {
  const width = sticker.width ?? SCENE_WIDTH;
  if (sticker.x !== undefined) {
    return [sticker.x, sticker.x + width];
  }
  // Без x стикер центрируется по горизонтали.
  return [SCENE_WIDTH / 2 - width / 2, SCENE_WIDTH / 2 + width / 2];
}

/**
 * Сколько вертикального места есть у стикера до следующего стикера под ним.
 * Нужно для длинных переводов: исходный китайский текст занимает 2 строки,
 * а русский при той же ширине — 4–5 и налезает на соседний стикер.
 */
function availableHeightUnits(sticker: StoryLine, visible: StoryLine[]): number {
  const y = sticker.y ?? SCENE_HEIGHT / 2;
  const [left, right] = stickerHorizontalRange(sticker);
  let nextY = SCENE_HEIGHT;
  for (const other of visible) {
    if (other === sticker) continue;
    const otherY = other.y ?? SCENE_HEIGHT / 2;
    if (otherY <= y) continue;
    const [otherLeft, otherRight] = stickerHorizontalRange(other);
    if (otherRight <= left || otherLeft >= right) continue;
    if (otherY < nextY) nextY = otherY;
  }
  const bottomMargin = 16;
  return Math.max(40, nextY - y - bottomMargin);
}

interface StickerItemProps {
  sticker: StoryLine;
  availableUnits: number;
  sceneHeight: number;
  typewriterSpeed: number;
  skip: boolean;
  fontFamily: string;
  onFinished: () => void;
}

const StickerItem: React.FC<StickerItemProps> = ({
  sticker,
  availableUnits,
  sceneHeight,
  typewriterSpeed,
  skip,
  fontFamily,
  onFinished,
}) => {
  const baseFontUnits = sticker.size ?? (2.3 * SCENE_HEIGHT) / 100;
  const signature = `${getStickerText(sticker)}|${sticker.width ?? ''}|${baseFontUnits}|${availableUnits}|${sceneHeight}`;
  const [fitState, setFitState] = React.useState({ signature, scale: 1 });
  const scale = fitState.signature === signature ? fitState.scale : 1;
  const textRef = React.useRef<HTMLDivElement>(null);

  React.useLayoutEffect(() => {
    const el = textRef.current;
    if (!el || sceneHeight <= 0) return;
    const availablePx = (availableUnits / SCENE_HEIGHT) * sceneHeight;
    const height = el.getBoundingClientRect().height;
    if (height <= 0 || availablePx <= 0) return;
    if (height > availablePx + 0.5) {
      const next = Math.max(0.35, scale * (availablePx / height) * 0.98);
      if (next < scale - 0.01) {
        setFitState({ signature, scale: next });
      }
    }
  }, [signature, scale, availableUnits, sceneHeight]);

  const centerX = sticker.x === undefined;
  const centerY = sticker.y === undefined;
  const centering = `translate(${centerX ? '-50%' : '0'}, ${centerY ? '-50%' : '0'})`;
  const fontCqh = (baseFontUnits * scale * 100) / SCENE_HEIGHT;

  return (
    <motion.div
      key={`sticker-${sticker.id}-${sticker._instanceId || 'default'}`}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, transition: { duration: sticker.exitDuration !== undefined ? sticker.exitDuration : 0.5 } }}
      transition={{ duration: 0.5, ease: "easeOut" }}
      className="absolute"
      style={{
        left: sticker.x !== undefined ? `${(sticker.x / SCENE_WIDTH) * 100}%` : '50%',
        top: sticker.y !== undefined ? `${(sticker.y / SCENE_HEIGHT) * 100}%` : '50%',
        width: sticker.width !== undefined ? `${(sticker.width / SCENE_WIDTH) * 100}%` : '100%',
      }}
    >
      {/* Центрирование живёт на отдельном узле: motion анимирует `y`
          трансформом родителя и иначе сносит translate(-50%,-50%). */}
      <div
        ref={textRef}
        className={cn(
          "text-white font-medium drop-shadow-[0_2px_8px_rgba(0,0,0,1)] tracking-[0.04em] whitespace-pre-wrap",
        )}
        style={{
          transform: centering,
          textAlign: (sticker.alignment as any) || 'left',
          // Размер стикера задан в единицах 720p-сцены, как у субтитров.
          fontSize: `${fontCqh}cqh`,
          fontFamily: fontFamily,
          lineHeight: '1.3',
        }}
      >
        <MemoizedTypewriter
          text={getStickerText(sticker)}
          speed={typewriterSpeed}
          skip={skip}
          onFinished={onFinished}
        />
      </div>
    </motion.div>
  );
};

export const StickerLayer: React.FC<StickerLayerProps> = ({ 
  stickers, 
  isSkipping = false, 
  shouldSkipTypewriter = false,
  skipSpeed = 1, 
  fontFamily = 'sans-serif',
  onTypewriterFinished
}) => {
  // Only stickers that still have to type something can hold the current line back
  const typingStickers = React.useMemo(
    () => stickers.filter(s => !s.isExiting && !!s.text && s.text.trim().length > 0),
    [stickers]
  );

  const getStickerKey = React.useCallback(
    (sticker: StoryLine) => sticker._instanceId || `${sticker.id ?? ''}|${getStickerText(sticker)}`,
    []
  );

  // sticker instance key -> text that instance has already fully typed
  const typedStickerTextsRef = React.useRef<Map<string, string>>(new Map());

  const areAllTyped = React.useCallback(() => (
    typingStickers.every(s => typedStickerTextsRef.current.get(getStickerKey(s)) === getStickerText(s))
  ), [typingStickers, getStickerKey]);

  const handleStickerTyped = React.useCallback((sticker: StoryLine) => {
    const text = getStickerText(sticker);
    const key = getStickerKey(sticker);
    if (typedStickerTextsRef.current.get(key) === text) return;

    const visibleKeys = new Set(typingStickers.map(getStickerKey));
    typedStickerTextsRef.current.forEach((_, trackedKey) => {
      if (!visibleKeys.has(trackedKey)) typedStickerTextsRef.current.delete(trackedKey);
    });

    typedStickerTextsRef.current.set(key, text);

    // The line only counts as typed once every visible sticker finished typing
    if (areAllTyped()) onTypewriterFinished?.();
  }, [typingStickers, getStickerKey, areAllTyped, onTypewriterFinished]);

  // Safety net: when the set of visible stickers changes (e.g. one of them got cleared
  // while typing) the line must not stay blocked if the rest is already typed.
  const typingStickersSignature = React.useMemo(
    () => typingStickers.map(getStickerKey).join('||'),
    [typingStickers, getStickerKey]
  );
  const lastTypingRef = React.useRef({ signature: typingStickersSignature, stickers: typingStickers });

  React.useEffect(() => {
    const prev = lastTypingRef.current;
    if (prev.signature === typingStickersSignature) return;
    lastTypingRef.current = { signature: typingStickersSignature, stickers: typingStickers };

    // Остались стикеры с текстом — снимаем блокировку, когда все до печатались.
    if (typingStickers.length > 0) {
      if (areAllTyped()) onTypewriterFinished?.();
      return;
    }
    // Набор опустел. Если удалённый стикер уже был допечатан, `onFinished`
    // от Typewriter давно сработал (и `onTypewriterFinished` уже звали) — не
    // дублируем. Если же его погасили посреди печати, `onFinished` не придёт
    // никогда, а строка всё ещё ждёт клика: отпускаем её.
    const wasPending = prev.stickers.some(
      s => typedStickerTextsRef.current.get(getStickerKey(s)) !== getStickerText(s)
    );
    if (prev.stickers.length > 0 && wasPending) onTypewriterFinished?.();
  }, [typingStickersSignature, typingStickers, areAllTyped, onTypewriterFinished, getStickerKey]);

  const layerRef = React.useRef<HTMLDivElement>(null);
  const [sceneHeight, setSceneHeight] = React.useState(0);

  React.useLayoutEffect(() => {
    const el = layerRef.current;
    if (!el) return;
    const update = () => setSceneHeight(el.clientHeight);
    update();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    observer?.observe(el);
    window.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, []);

  const visibleStickers = stickers.filter(s => !s.isExiting);

  return (
    <div ref={layerRef} className="absolute inset-0 z-40 pointer-events-none">
      <AnimatePresence>
        {visibleStickers.map((sticker) => {
          const baseDelay = sticker.delay ? sticker.delay * 1000 : 30;
          const typewriterSpeed = isSkipping ? (baseDelay / (skipSpeed * 2)) : baseDelay;

          return (
            <StickerItem
              key={`sticker-${sticker.id}-${sticker._instanceId || 'default'}`}
              sticker={sticker}
              availableUnits={availableHeightUnits(sticker, visibleStickers)}
              sceneHeight={sceneHeight}
              typewriterSpeed={typewriterSpeed}
              skip={isSkipping || shouldSkipTypewriter}
              fontFamily={fontFamily}
              onFinished={() => handleStickerTyped(sticker)}
            />
          );
        })}
      </AnimatePresence>
    </div>
  );
};
