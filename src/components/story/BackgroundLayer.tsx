import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '../../lib/utils';
import { CssTransformBox } from './CssTransformBox';
import { handleImageFallback } from '../../lib/imageFallback';

interface BackgroundLayerProps {
  bgUrl: string | null;
  imageUrl: string | null;
  imageTween: any;
  bgTween: any;
}

export const normalizeCoordX = (x?: number, scaleX: number = 1): number => {
  if (x === undefined || isNaN(x)) return 0;
  const rawPercent = (x / 1920) * 100;
  if (scaleX > 1) {
    // When zoomed in, maximum pan is the overflow margin
    const maxBound = ((scaleX - 1) / 2) * 100;
    return Math.max(-maxBound, Math.min(maxBound, rawPercent));
  }
  // When scale <= 1, prevent extreme values (> 35%) from pushing image out of screen
  return Math.max(-35, Math.min(35, rawPercent));
};

export const normalizeCoordY = (y?: number, scaleY: number = 1): number => {
  if (y === undefined || isNaN(y)) return 0;
  // Invert Y because in Arknights Unity AVG +Y is up, in CSS translateY +Y is down
  const rawPercent = (-y / 1080) * 100;
  if (scaleY > 1) {
    // When zoomed in, maximum pan is the overflow margin
    const maxBound = ((scaleY - 1) / 2) * 100;
    return Math.max(-maxBound, Math.min(maxBound, rawPercent));
  }
  // When scale <= 1, prevent extreme values (> 35%) from pushing image out of screen
  return Math.max(-35, Math.min(35, rawPercent));
};

/**
 * Камера двигается в противоположную сторону от контента: +Y в Unity
 * поднимает камеру, поэтому сцена в CSS должна уехать вниз (+translateY).
 * Отдельная функция, потому что normalizeCoordY инвертирует знак для картинок.
 */
export const normalizeCameraY = (y?: number, scaleY: number = 1): number => {
  if (y === undefined || isNaN(y)) return 0;
  const rawPercent = (y / 1080) * 100;
  if (scaleY > 1) {
    const maxBound = ((scaleY - 1) / 2) * 100;
    return Math.max(-maxBound, Math.min(maxBound, rawPercent));
  }
  return Math.max(-35, Math.min(35, rawPercent));
};

export const BackgroundLayer: React.FC<BackgroundLayerProps> = React.memo(({
  bgUrl,
  imageUrl,
  imageTween,
  bgTween,
}) => {
  const bgScaleX = bgTween ? (bgTween.xScaleTo !== undefined ? bgTween.xScaleTo : (bgTween.xScale ?? 1)) : 1;
  const bgScaleY = bgTween ? (bgTween.yScaleTo !== undefined ? bgTween.yScaleTo : (bgTween.yScale ?? 1)) : 1;
  const rawBgX = bgTween ? (bgTween.xTo !== undefined ? bgTween.xTo : (bgTween.x ?? 0)) : 0;
  const rawBgY = bgTween ? (bgTween.yTo !== undefined ? bgTween.yTo : (bgTween.y ?? 0)) : 0;
  const bgX = normalizeCoordX(rawBgX, bgScaleX);
  const bgY = normalizeCoordY(rawBgY, bgScaleY);
  const bgScaleXFrom = bgTween?.xScaleFrom;
  const bgScaleYFrom = bgTween?.yScaleFrom;
  const bgXFrom = bgTween?.xFrom !== undefined ? normalizeCoordX(bgTween.xFrom, bgScaleXFrom ?? bgScaleX) : undefined;
  const bgYFrom = bgTween?.yFrom !== undefined ? normalizeCoordY(bgTween.yFrom, bgScaleYFrom ?? bgScaleY) : undefined;
  const bgDuration = bgTween?.duration !== undefined ? bgTween.duration : 1.0;
  const bgEase = bgTween?.ease || "easeInOut";
  // Кроссфейд фона должен идти столько же, сколько fadetime из скрипта,
  // а не всегда 0.5 с. Верхний слой появляется поверх старого, а старый
  // остаётся непрозрачным до конца — иначе суммарная яркость проваливается.
  const bgFadeDuration = Math.max(0, Math.min(20, bgTween?.duration ?? 0.5));

  const isImageTween = imageTween?.type === 'imagetween' || (imageTween?.xScaleTo !== undefined || imageTween?.xTo !== undefined || imageTween?.xScaleFrom !== undefined || imageTween?.yTo !== undefined || imageTween?.yFrom !== undefined);

  // In Arknights, 0.4 is the base 1.0 (100% screen cover) scale for high-res 2.5x CG textures.
  // We normalize scale <= 0.65 by multiplying by 2.5 so that 0.4 becomes 1.0 full screen.
  const normalizeScale = (scale: number | undefined): number => {
    if (scale === undefined) return 1;
    let s = scale;
    if (s > 0 && s <= 0.65) {
      s = s * 2.5; // 0.4 -> 1.0, 0.5 -> 1.25, etc.
    }
    return s;
  };

  const rawScaleX = imageTween ? (imageTween.xScaleTo !== undefined ? imageTween.xScaleTo : (imageTween.xScale ?? 1)) : 1;
  const rawScaleY = imageTween ? (imageTween.yScaleTo !== undefined ? imageTween.yScaleTo : (imageTween.yScale ?? 1)) : 1;

  // CG всегда должен закрывать экран: масштаб меньше 1 даёт «рамку» вокруг
  // картинки и просвет фона, чего в игре нет. Уменьшать можно только зумом
  // внутри (scale > 1), поэтому нижнюю границу держим на 1.
  const coverScale = (value: number): number => Math.max(1, value);

  const imgScaleX = coverScale(normalizeScale(rawScaleX));
  const imgScaleY = coverScale(normalizeScale(rawScaleY));
  const rawImgX = imageTween ? (imageTween.xTo !== undefined ? imageTween.xTo : (imageTween.x ?? 0)) : 0;
  const rawImgY = imageTween ? (imageTween.yTo !== undefined ? imageTween.yTo : (imageTween.y ?? 0)) : 0;
  const imgX = normalizeCoordX(rawImgX, imgScaleX);
  const imgY = normalizeCoordY(rawImgY, imgScaleY);
  const imgScaleXFrom = imageTween?.xScaleFrom !== undefined ? coverScale(normalizeScale(imageTween.xScaleFrom)) : undefined;
  const imgScaleYFrom = imageTween?.yScaleFrom !== undefined ? coverScale(normalizeScale(imageTween.yScaleFrom)) : undefined;
  const imgXFrom = imageTween?.xFrom !== undefined ? normalizeCoordX(imageTween.xFrom, imgScaleXFrom ?? imgScaleX) : undefined;
  const imgYFrom = imageTween?.yFrom !== undefined ? normalizeCoordY(imageTween.yFrom, imgScaleYFrom ?? imgScaleY) : undefined;
  const imgDuration = isImageTween ? (imageTween?.duration !== undefined ? imageTween.duration : 1.0) : 0;
  const imgEase = imageTween?.ease || "easeInOut";
  const imageFadeDuration = !isImageTween && imageTween?.duration !== undefined ? imageTween.duration : 0.4;

  return (
    <>
      {/* Background Layer */}
      <div className="absolute inset-0 bg-black pointer-events-none overflow-hidden">
        <AnimatePresence>
          {bgUrl && (
            <motion.div
              key={bgUrl === 'BLACK_FALLBACK' ? 'black' : bgUrl}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 1, transition: { duration: bgFadeDuration } }}
              transition={{ opacity: { duration: bgFadeDuration } }}
              className="absolute inset-0"
            >
              <CssTransformBox
                x={bgX}
                y={bgY}
                scaleX={bgScaleX}
                scaleY={bgScaleY}
                xFrom={bgXFrom}
                yFrom={bgYFrom}
                scaleXFrom={bgScaleXFrom}
                scaleYFrom={bgScaleYFrom}
                duration={bgDuration}
                ease={bgEase}
                tweenId={bgTween?.tweenId}
                className={cn("w-full h-full origin-center", bgTween?.tiled ? "bg-repeat" : "")}
              >
                {bgUrl !== 'BLACK_FALLBACK' && (
                  <img 
                    key={bgUrl}
                    src={bgUrl} 
                    alt="Background" 
                    className="w-full h-full object-cover pointer-events-none select-none"
                    referrerPolicy="no-referrer"
                    draggable="false"
                    loading="eager"
                    onLoad={(e) => {
                      e.currentTarget.style.display = 'block';
                    }}
                    decoding="async"
                    onError={(e) => {
                      if (handleImageFallback(e, bgUrl || '')) return;
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                )}
              </CssTransformBox>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Image Layer (CGs / Unique illustrations that overlay the background) */}
      <AnimatePresence mode="sync">
        {imageUrl && (
          <motion.div
            key={imageUrl}
            initial={{ opacity: imageFadeDuration === 0 ? 1 : 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 1, transition: { duration: imageFadeDuration } }}
            transition={{ opacity: { duration: imageFadeDuration } }}
            className="absolute inset-0 z-[24] pointer-events-none overflow-hidden flex items-center justify-center"
          >
            <CssTransformBox
              x={imgX}
              y={imgY}
              scaleX={imgScaleX}
              scaleY={imgScaleY}
              xFrom={imgXFrom}
              yFrom={imgYFrom}
              scaleXFrom={imgScaleXFrom}
              scaleYFrom={imgScaleYFrom}
              duration={imgDuration}
              ease={imgEase}
              tweenId={imageTween?.tweenId}
              className="w-full h-full origin-center flex items-center justify-center"
            >
              <img 
                key={imageUrl}
                src={imageUrl} 
                alt="Image" 
                className="w-full h-full object-cover pointer-events-none select-none"
                referrerPolicy="no-referrer"
                draggable="false"
                loading="eager"
                onLoad={(e) => {
                  e.currentTarget.style.display = 'block';
                }}
                decoding="async"
                onError={(e) => {
                  if (handleImageFallback(e, imageUrl || '')) return;
                  e.currentTarget.style.display = 'none';
                }}
              />
            </CssTransformBox>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
});

