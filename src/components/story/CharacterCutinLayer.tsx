import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { StoryLine } from '../../types';
import { handleImageFallback } from '../../lib/imageFallback';

interface CharacterCutinLayerProps {
  characterCutin: {
    bodyUrl: string;
    faceUrl?: string;
    faceRect?: { x: number; y: number; w: number; h: number };
    line: StoryLine;
  } | null;
}

export function CharacterCutinLayer({ characterCutin }: CharacterCutinLayerProps) {
  // Use explicit width from line or default to 50% width
  const refWidth = 1920;
  const panelWidthPercent = characterCutin?.line.width ? (characterCutin.line.width / refWidth) * 100 : 125;

  // Calculate offset relative to reference width for consistent scaling.
  // Дефолт — -300px на 1920 (≈ -15.6%), как в игре: панель кат-ина стоит почти
  // по центру. Раньше здесь лежало -30, и оно трактовалось как -30% (уехало влево).
  const offsetXPercent = characterCutin?.line.offsetx !== undefined
    ? (characterCutin.line.offsetx / refWidth) * 100
    : (-300 / refWidth) * 100;
  const leftPositionPercent = 50 + offsetXPercent;

  // `fadestyle="horiz_expand_center"` (19 кат-инов, из них 2 в CharacterCutin):
  // панель раскрывается из центра по горизонтали. Режем clip-path'ом, а не
  // scaleX — иначе сплющился бы сам портрет внутри панели.
  const expandFromCenter = characterCutin?.line.fadestyle === 'horiz_expand_center';

  const [natural, setNatural] = React.useState<{ w: number; h: number } | null>(null);
  const [faceLoaded, setFaceLoaded] = React.useState(false);
  const [faceIsFullBody, setFaceIsFullBody] = React.useState(false);

  React.useEffect(() => {
    setNatural(null);
    setFaceLoaded(false);
    setFaceIsFullBody(false);
  }, [characterCutin?.bodyUrl]);

  const faceRect = characterCutin?.faceRect;
  const faceFits =
    !!(faceRect && natural &&
      faceRect.x >= 0 && faceRect.y >= 0 &&
      faceRect.x + faceRect.w <= natural.w &&
      faceRect.y + faceRect.h <= natural.h);

  return (
    <div className="absolute inset-0 pointer-events-none overflow-hidden" style={{ zIndex: 12 }}>
      <AnimatePresence>
        {characterCutin && (
          <motion.div
            key={characterCutin.line.assetName || 'cutin'}
            initial={
              expandFromCenter
                ? { opacity: 0, x: '-50%', clipPath: 'inset(0% 50% 0% 50%)' }
                : { opacity: 0, x: '-50%' }
            }
            animate={
              expandFromCenter
                ? { opacity: 1, x: '-50%', clipPath: 'inset(0% 0% 0% 0%)' }
                : { opacity: 1, x: '-50%' }
            }
            exit={{ 
              opacity: 0, 
              x: '-50%', 
              ...(expandFromCenter ? { clipPath: 'inset(0% 50% 0% 50%)' } : {}),
              transition: { duration: characterCutin.line.duration !== undefined ? characterCutin.line.duration : 0.3 } 
            }}
            transition={{ duration: characterCutin.line.duration !== undefined ? characterCutin.line.duration : 0.3, ease: 'easeOut' }}
            className="absolute top-0 bottom-0 overflow-hidden"
            style={{ 
              left: `${leftPositionPercent}%`,
              width: `${panelWidthPercent}%`,
              // Add a subtle shadow to the container itself
              boxShadow: '10px 0 20px rgba(0,0,0,0.5)',
              backgroundColor: 'rgba(43, 43, 43, 0.95)'
            }}
          >
            {/* Image container anchored to the center of the panel */}
            <div className="absolute inset-0 flex items-end justify-center overflow-hidden z-10">
              <div className="relative h-[150%] w-fit flex items-end justify-center translate-y-[50%]">
                <img 
                   src={characterCutin.bodyUrl} 
                   alt="Cut-in"
                   decoding="async"
                   onLoad={(e) => {
                     const w = e.currentTarget.naturalWidth;
                     const h = e.currentTarget.naturalHeight;
                     if (w && h) setNatural({ w, h });
                   }}
                   onError={(e) => {
                     if (!handleImageFallback(e, characterCutin.bodyUrl)) {
                       e.currentTarget.style.opacity = '0';
                     }
                   }}
                   className="h-full w-auto max-w-none origin-bottom object-contain object-bottom pointer-events-none drop-shadow-2xl"
                />
                {characterCutin.faceUrl && faceFits && !faceIsFullBody && natural && faceRect && (
                  <img 
                    src={characterCutin.faceUrl} 
                    alt="Cut-in expression"
                    decoding="async"
                    onLoad={(e) => {
                      const w = e.currentTarget.naturalWidth;
                      const h = e.currentTarget.naturalHeight;
                      if (natural && w >= natural.w * 0.9 && h >= natural.h * 0.9) {
                        setFaceIsFullBody(true);
                      }
                      setFaceLoaded(true);
                    }}
                    onError={(e) => {
                      if (!handleImageFallback(e, characterCutin.faceUrl || '')) {
                        e.currentTarget.style.opacity = '0';
                      }
                    }}
                    className={`absolute max-w-none pointer-events-none transition-opacity duration-150 ${
                      faceLoaded ? 'opacity-100' : 'opacity-0'
                    }`}
                    style={{
                      left: `${(faceRect.x / natural.w) * 100}%`,
                      top: `${(faceRect.y / natural.h) * 100}%`,
                      width: `${(faceRect.w / natural.w) * 100}%`,
                      height: `${(faceRect.h / natural.h) * 100}%`,
                    }}
                  />
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
