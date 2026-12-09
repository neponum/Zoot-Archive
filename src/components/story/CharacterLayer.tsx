import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { handleImageFallback } from '../../lib/imageFallback';
import { recordLoadedImage, getNaturalSize } from '../../services/storyService';

interface CharacterSlot {
  url: string | null;
  faceUrl?: string | null;
  faceRect?: { x: number; y: number; w: number; h: number };
  size?: { x: number; y: number };
  pos?: { x: number; y: number };
  focus: boolean;
  name: string | null;
  animation?: {
    posFrom?: string;
    posTo?: string;
    aFrom?: number;
    aTo?: number;
    duration?: number;
  };
}

interface CharacterLayerProps {
  characterSlots: Record<string, CharacterSlot>;
}

const CharacterSlotItem: React.FC<{ slot: string; data: CharacterSlot; characterSlots: Record<string, CharacterSlot> }> = ({ slot, data, characterSlots }) => {
  // `faceRect` is expressed in the pixel space of the base texture, so the
  // overlay can only be placed once the real dimensions of the downloaded PNG
  // are known. `data.size` is the in-game sprite size (Unity units) and lives in
  // a different space, so it must never be used as a substitute here.
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(() => {
    if (data.url) {
      return getNaturalSize(data.url) ?? null;
    }
    return null;
  });

  const [faceIsFullBody, setFaceIsFullBody] = useState(false);

  // При смене костюма (`data.url`) контейнер `h-full w-fit` на кадр
  // схлопывается в 0 ширины (новый <img> ещё не загружен), и спрайт прыгает
  // влево. Держим последний загруженный кадр невидимым держателем ширины,
  // пока новый не встанет в размер.
  const [widthHolderUrl, setWidthHolderUrl] = useState<string | null>(data.url);

  useEffect(() => {
    if (!data.url) setWidthHolderUrl(null);
  }, [data.url]);

  // Sync face loaded and naturalSize states when URL or size changes
  useEffect(() => {
    if (data.url) {
      const cached = getNaturalSize(data.url);
      setNaturalSize(cached ?? null);
    } else {
      setNaturalSize(null);
    }
    setFaceIsFullBody(false);
  }, [data.url, data.faceUrl]);

  const handleBodyRef = React.useCallback((img: HTMLImageElement | null) => {
    if (img && img.complete && img.naturalWidth && img.naturalHeight) {
      if (data.url) recordLoadedImage(data.url, img.naturalWidth, img.naturalHeight);
      setNaturalSize({
        w: img.naturalWidth,
        h: img.naturalHeight
      });
    }
  }, [data.url]);

  const handleFaceRef = React.useCallback((img: HTMLImageElement | null) => {
    if (img) {
      if (data.faceUrl) recordLoadedImage(data.faceUrl);
    }
  }, [data.faceUrl]);

  // Dimming logic
  const isDimmed = !data.focus && !Object.values(characterSlots).every((s: any) => !s.focus);

  // Arknights characters coordinate system base (standard 1024 viewport unit)
  const coordinateBase = 1024;
  const baseHeightPercent = 120; // 120% height for standard 1024-unit operator

  // 1. Scale factor based purely on character.json size.y (e.g. 1024 -> 1.0, 460 -> 0.45, 1200 -> 1.17)
  let scaleFactor = 1;
  if (data.size && data.size.y && data.size.y > 0) {
    scaleFactor = data.size.y / coordinateBase;
  }
  const normalizedHeight = baseHeightPercent * scaleFactor;

  // 2. Vertical position adjustment based on Arknights Unity Center Pivot
  // In Unity AVG, character sprites are anchored from their geometric center.
  // Standard 1024 character has center at -28% + 60% = 32% viewport height.
  // Using center-anchoring ensures tall characters expand downwards as well as upwards
  // (lowering their head properly into the frame instead of shooting through the ceiling).
  const defaultPosY = 150;
  const posY = data.pos && data.pos.y !== undefined ? data.pos.y : defaultPosY;
  
  const baseCenterYPercent = -28 + (baseHeightPercent / 2); // 32%
  const posDelta = ((posY - defaultPosY) / coordinateBase) * 100;
  const centerYPercent = baseCenterYPercent + posDelta;

  const bottomOffset = centerYPercent - (normalizedHeight / 2);

  // 3. Horizontal offset from character.json pos.x
  let slotBaseX = '-50%';
  if (data.pos && data.pos.x) {
    // Container has 16:9 aspect ratio relative to 1024 base height -> virtual width is 1820.44
    const coordinateWidth = coordinateBase * (16 / 9);
    const xOffsetPercent = (data.pos.x / coordinateWidth) * 100;
    slotBaseX = `calc(-50% + ${xOffsetPercent.toFixed(2)}%)`;
  }

  const initial: any = { opacity: 0, x: slotBaseX, y: 0 };
  const animate: any = { 
    opacity: 1, 
    x: slotBaseX,
    y: 0,
    filter: isDimmed ? 'brightness(0.7)' : 'brightness(1)'
  };
  
  // Arknights default character transition duration
  const duration = data.animation?.duration !== undefined ? data.animation.duration : 0.25;
  const transition: any = { duration, ease: "easeOut" };
  // TODO(skip-ghosts): при `duration === 0` (skip) вход мгновенный, но exit
  // ниже при отсутствии animation остаётся 0.2 с — поверх следующей сцены
  // на доли секунды висят «призраки». Флаг isSkipping живёт в StoryViewer
  // (другой файл волны), поэтому здесь он недоступен без смены пропсов.

  if (data.animation) {
    const parsePos = (pos: string) => {
      if (!pos || typeof pos !== 'string') return { x: 0, y: 0 };
      const parts = pos.split(',');
      const x = parseFloat(parts[0] || '0');
      const y = parts.length > 1 ? parseFloat(parts[1] || '0') : 0;
      return { 
        x: isNaN(x) ? 0 : x, 
        y: isNaN(y) ? 0 : -y // Invert Y for screen coordinates (in AVG engine +Y is up, in CSS translateY +Y is down)
      };
    };

    if (data.animation.posFrom) {
      const p = parsePos(data.animation.posFrom);
      initial.x = `calc(${slotBaseX} + ${p.x}px)`;
      initial.y = p.y;
    }
    if (data.animation.posTo) {
      const p = parsePos(data.animation.posTo);
      animate.x = `calc(${slotBaseX} + ${p.x}px)`;
      animate.y = p.y;
    }
    if (data.animation.aFrom !== undefined) {
      initial.opacity = data.animation.aFrom;
    }
    if (data.animation.aTo !== undefined) {
      animate.opacity = data.animation.aTo;
    }
    if (data.animation.duration !== undefined) {
      transition.duration = data.animation.duration;
    }
  }

  const baseName = data.name?.split(/[#$]/)[0] || data.name;
  const itemKey = `${slot}-${baseName}`;

  // The overlay rectangle is only meaningful inside the base texture it was
  // measured on. A manifest that lags behind the artwork (a sprite re-rendered
  // at a higher resolution) can carry a rectangle that does not belong to the
  // downloaded PNG at all, and pasting it would put a foreign patch of artwork
  // on the sprite. Such an overlay is dropped instead of being drawn wrong.
  const faceRectFitsTexture = !!(data.faceRect && naturalSize &&
    data.faceRect.x >= 0 && data.faceRect.y >= 0 &&
    data.faceRect.x + data.faceRect.w <= naturalSize.w &&
    data.faceRect.y + data.faceRect.h <= naturalSize.h);
  const showFaceOverlay = !!(data.faceUrl && data.faceRect && naturalSize && faceRectFitsTexture && !faceIsFullBody && data.faceUrl !== data.url);

  // Slot horizontal anchoring: Left at 30%, Center at 50%, Right at 70%
  const slotLeft = slot === 'left' ? '35%' : slot === 'right' ? '65%' : '50%';

  return (
    <motion.div
      key={itemKey}
      initial={initial}
      animate={animate}
      exit={{
        opacity: 0,
        transition: { duration: data.animation?.duration !== undefined ? data.animation.duration : 0.2 }
      }}
      transition={transition}
      style={{ 
        zIndex: data.focus ? 20 : 10,
        willChange: 'transform, opacity, filter',
        left: slotLeft,
        bottom: `${bottomOffset}%`,
        height: `${normalizedHeight}%`
      }}
      className="absolute flex flex-col items-center justify-end"
    >
      <div className="relative h-full w-fit">
        {/* Невидимый держатель ширины: старый кадр остаётся в потоке, пока
            не загрузится новый — контейнер не схлопывается в 0. */}
        {widthHolderUrl && widthHolderUrl !== data.url && (
          <img
            src={widthHolderUrl}
            alt=""
            aria-hidden="true"
            className="h-full w-auto max-w-none object-contain opacity-0 pointer-events-none select-none"
            referrerPolicy="no-referrer"
            draggable="false"
            decoding="async"
          />
        )}
        <div className={
          widthHolderUrl && widthHolderUrl !== data.url
            ? "absolute bottom-0 left-1/2 h-full w-fit -translate-x-1/2"
            : "relative h-full w-fit"
        }>
          <img 
            key={data.url}
            ref={handleBodyRef}
            src={data.url!} 
            alt={`Character ${slot}`} 
            className="h-full w-auto max-w-none object-contain drop-shadow-[0_0_20px_rgba(0,0,0,0.3)] pointer-events-none select-none"
            referrerPolicy="no-referrer"
            draggable="false"
            loading="eager"
            decoding="async"
            onError={(e) => {
              if (!handleImageFallback(e, data.url || '')) {
                e.currentTarget.style.opacity = '0';
              }
            }}
            onLoad={(e) => {
              e.currentTarget.style.display = 'block';
              const w = e.currentTarget.naturalWidth;
              const h = e.currentTarget.naturalHeight;
              if (data.url && w && h) recordLoadedImage(data.url, w, h);
              setNaturalSize({ w, h });
              if (data.url) setWidthHolderUrl(data.url);
            }}

          />
          {/* Render face expression overlay with precise positioning relative to the body image */}
          {showFaceOverlay && data.faceUrl && data.faceRect && naturalSize && (
            <img 
              ref={handleFaceRef}
              src={data.faceUrl} 
              alt="" 
              decoding="async"
              onError={(e) => {
                if (!handleImageFallback(e, data.faceUrl || '')) {
                  e.currentTarget.style.opacity = '0';
                }
              }}
              className="absolute max-w-none pointer-events-none select-none transition-opacity duration-150"
              style={{
                // We use percentages relative to the body image's ACTUAL pixel dimensions (naturalSize)
                // This ensures the face is perfectly aligned even if the asset has padding or different resolution
                left: `${(data.faceRect.x / naturalSize.w) * 100}%`,
                top: `${(data.faceRect.y / naturalSize.h) * 100}%`,
                width: `${(data.faceRect.w / naturalSize.w) * 100}%`,
                height: `${(data.faceRect.h / naturalSize.h) * 100}%`,
              }}
              referrerPolicy="no-referrer"
              draggable="false"
              loading="eager"
              onLoad={(e) => {
                e.currentTarget.style.display = 'block';
                if (data.faceUrl) recordLoadedImage(data.faceUrl);
                const w = e.currentTarget.naturalWidth;
                const h = e.currentTarget.naturalHeight;
                if (naturalSize && w >= naturalSize.w * 0.9 && h >= naturalSize.h * 0.9) {
                  setFaceIsFullBody(true);
                } else {
                  setFaceIsFullBody(false);
                }
              }}

            />
          )}
        </div>
      </div>
    </motion.div>
  );
};

export const CharacterLayer: React.FC<CharacterLayerProps> = React.memo(({ characterSlots }) => {
  const slots = ['left', 'center', 'right'];
  
  return (
    <div className="absolute inset-0 z-10 pointer-events-none flex justify-center items-end overflow-hidden">
      {slots.map(slot => (
        <AnimatePresence key={slot} custom={characterSlots[slot]?.animation?.duration}>
          {characterSlots[slot]?.url && characterSlots[slot]?.name && (
            <CharacterSlotItem 
              key={`${slot}-${characterSlots[slot].name.split(/[#$]/)[0]}`} 
              slot={slot} 
              data={characterSlots[slot]} 
              characterSlots={characterSlots} 
            />
          )}
        </AnimatePresence>
      ))}
    </div>
  );
});
