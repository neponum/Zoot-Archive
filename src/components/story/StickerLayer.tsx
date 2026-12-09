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

  const getStickerText = React.useCallback((sticker: StoryLine) => sticker.text?.replace(/\\n/g, '\n') || '', []);
  const getStickerKey = React.useCallback(
    (sticker: StoryLine) => sticker._instanceId || `${sticker.id ?? ''}|${getStickerText(sticker)}`,
    [getStickerText]
  );

  // sticker instance key -> text that instance has already fully typed
  const typedStickerTextsRef = React.useRef<Map<string, string>>(new Map());

  const areAllTyped = React.useCallback(() => (
    typingStickers.every(s => typedStickerTextsRef.current.get(getStickerKey(s)) === getStickerText(s))
  ), [typingStickers, getStickerKey, getStickerText]);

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
  }, [typingStickers, getStickerKey, getStickerText, areAllTyped, onTypewriterFinished]);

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
  }, [typingStickersSignature, typingStickers, areAllTyped, onTypewriterFinished, getStickerKey, getStickerText]);

  return (
    <div className="absolute inset-0 z-40 pointer-events-none">
      <AnimatePresence>
        {stickers.filter(s => !s.isExiting).map((sticker) => {
          const baseDelay = sticker.delay ? sticker.delay * 1000 : 30;
          const typewriterSpeed = isSkipping ? (baseDelay / (skipSpeed * 2)) : baseDelay;

          // `alignment="center"` раньше работал только через `textAlign`, а у
          // shrink-wrap блока (`width: auto`) это ничего не центрирует.
          // Как в DialogueUI: без явного `width` блок занимает всю доступную
          // ширину, поэтому center/right реально выравнивают текст, а `x`
          // остаётся левым краем (в корпусе есть `x=0, alignment="center"`).
          // Центрируем саму коробку по x только когда `x` не задан.
          const centerX = sticker.x === undefined;
          const centerY = sticker.y === undefined;
          const centering = `translate(${centerX ? '-50%' : '0'}, ${centerY ? '-50%' : '0'})`;
          
          return (
            <motion.div
              key={`sticker-${sticker.id}-${sticker._instanceId || 'default'}`}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, transition: { duration: sticker.exitDuration !== undefined ? sticker.exitDuration : 0.5 } }}
              transition={{ duration: 0.5, ease: "easeOut" }}
              className="absolute"
              style={{
                left: sticker.x !== undefined ? `${(sticker.x / 1280) * 100}%` : '50%',
                top: sticker.y !== undefined ? `${(sticker.y / 720) * 100}%` : '50%',
                width: sticker.width !== undefined ? `${(sticker.width / 1280) * 100}%` : '100%',
              }}
            >
              {/* Центрирование живёт на отдельном узле: motion анимирует `y`
                  трансформом родителя и иначе сносит translate(-50%,-50%). */}
              <div 
                className="text-white font-medium drop-shadow-[0_2px_8px_rgba(0,0,0,1)] tracking-[0.04em] whitespace-pre-wrap"
                style={{
                  transform: centering,
                  textAlign: (sticker.alignment as any) || 'left',
                  // Размер стикера задан в единицах 720p-сцены, как у субтитров.
                  fontSize: sticker.size ? `${(sticker.size / 720) * 100}cqh` : '2.3cqh',
                  fontFamily: fontFamily,
                  lineHeight: '1.3',
                }}
              >
                <MemoizedTypewriter 
                  text={getStickerText(sticker)}
                  speed={typewriterSpeed}
                  skip={isSkipping || shouldSkipTypewriter}
                  onFinished={() => handleStickerTyped(sticker)}
                />
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
};
