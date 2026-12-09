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

  // `screenadapt="showall"` (2218 команд) — фон/CG должен влезать в кадр
  // целиком (`object-contain`), иначе край CG теряется под `cover`.
  // Флаг приходит только из `[Background]/[Image]` (парсер кладёт boolean),
  // а `[BackgroundTween]/[ImageTween]/[largebgtween]` его не несут, поэтому
  // запоминаем последний режим по URL: твин не должен возвращать cover.
  const bgAdaptRef = React.useRef<{ url: string | null; adapt: boolean }>({ url: null, adapt: false });
  const bgAdapt = React.useMemo(() => {
    if (bgTween?.screenadapt !== undefined) {
      bgAdaptRef.current = { url: bgUrl, adapt: bgTween.screenadapt === true };
    } else if (bgAdaptRef.current.url !== bgUrl) {
      bgAdaptRef.current = { url: bgUrl, adapt: false };
    }
    return bgAdaptRef.current.adapt;
  }, [bgUrl, bgTween]);

  const imageAdaptRef = React.useRef<{ url: string | null; adapt: boolean }>({ url: null, adapt: false });
  const imageAdapt = React.useMemo(() => {
    if (imageTween?.screenadapt !== undefined) {
      imageAdaptRef.current = { url: imageUrl, adapt: imageTween.screenadapt === true };
    } else if (imageAdaptRef.current.url !== imageUrl) {
      imageAdaptRef.current = { url: imageUrl, adapt: false };
    }
    return imageAdaptRef.current.adapt;
  }, [imageUrl, imageTween]);

  const isImageTween = imageTween?.type === 'imagetween' || (imageTween?.xScaleTo !== undefined || imageTween?.xTo !== undefined || imageTween?.xScaleFrom !== undefined || imageTween?.yTo !== undefined || imageTween?.yFrom !== undefined);

  // 0.4 — это Unity-масштаб «полный экран» для 2.5x CG-текстур.
  // Раньше здесь был порог 0.65 с множителем 2.5: 0.64 → 1.6, а 0.66 → 1.0,
  // то есть на границе порога масштаб рвался, хотя твин шёл плавно.
  // Теперь нормализация непрерывная и монотонная: ниже базы 0.4 — линейно
  // (0.4 → 1.0, 0.3 → 0.75), от базы до 1 — полный кадр (1.0), ≥ 1 — как есть.
  // Известный кейс `act5d0_st03` (0.4 на высоких CG) остаётся 1.0, как и было.
  const SCALE_BASE = 0.4;
  const normalizeScale = (scale: number | undefined): number => {
    if (scale === undefined || !Number.isFinite(scale) || scale <= 0) return 1;
    if (scale >= 1) return scale;
    return scale < SCALE_BASE ? scale / SCALE_BASE : 1;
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
                    className={cn(
                      "w-full h-full pointer-events-none select-none",
                      bgAdapt ? "object-contain" : "object-cover"
                    )}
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
                className={cn(
                  "w-full h-full pointer-events-none select-none",
                  imageAdapt ? "object-contain" : "object-cover"
                )}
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

