import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '../../lib/utils';
import { StoryLine } from '../../types';
import { MemoizedTypewriter } from './Typewriter';

interface DialogueUIProps {
  showUI: boolean;
  currentIndex: number;
  currentSpeaker: string | null;
  currentText: string;
  dialogueKey: number;
  isSkipping: boolean;
  skipSpeed: number;
  shouldSkipTypewriter: boolean;
  currentDecision: StoryLine | null;
  currentSubtitle: StoryLine | null;
  activeAnimText: StoryLine | null;
  fontSize: number;
  textSpeed: number;
  fontFamily?: string;
  showSettings: boolean;
  onChoice: (value: string) => void;
  onTypewriterFinished: () => void;
  t: any;
  className?: string;
}

export const DialogueUI: React.FC<DialogueUIProps> = React.memo(({
  showUI,
  currentIndex,
  currentSpeaker,
  currentText,
  dialogueKey,
  isSkipping,
  skipSpeed,
  shouldSkipTypewriter,
  currentDecision,
  currentSubtitle,
  activeAnimText,
  fontSize,
  textSpeed,
  fontFamily = 'sans-serif',
  showSettings,
  onChoice,
  onTypewriterFinished,
  t,
  className
}) => {
  // Печать всегда идёт со скоростью из настроек. `duration` субтитра — это
  // время показа (движок использует его для паузы/авто-скрытия), а не
  // интервал на символ. Раньше duration=3 давал 3 секунды на букву.
  const typewriterSpeed = isSkipping ? Math.max(1, textSpeed / (skipSpeed * 2)) : textSpeed;
  const skip = isSkipping || shouldSkipTypewriter || textSpeed === 0;

  const fontScale = fontSize / 100;

  // Выборы блокируются после первого клика: пока идёт exit-анимация,
  // повторный клик иначе вызывал бы processLine ещё раз и съедал реплику ветки.
  const [choiceLocked, setChoiceLocked] = React.useState(false);
  React.useEffect(() => {
    setChoiceLocked(false);
  }, [currentDecision]);

  // hidden — чисто визуальное скрытие: Typewriter остаётся смонтированным и
  // не теряет прогресс, когда UI прячется по H/тапу.
  const uiHidden = !showUI;

  return (
    <div className={className}>
      {/* Bottom Gradient Overlay (Arknights Style) */}
      {showUI && !currentSubtitle && currentText !== '' && (
        /* Обычный rgba-градиент вместо Tailwind v4 `bg-gradient-to-t`:
           тот использует `in oklab` и в Chromium < 111 (старые Яндекс Браузер /
           WebView) отбрасывается целиком — затемнение под текстом пропадало. */
        <div
          className="absolute inset-x-0 bottom-0 h-[45%] z-[28] pointer-events-none"
          style={{
            backgroundImage:
              'linear-gradient(to top, #000 0%, rgba(0, 0, 0, 0.7) 50%, rgba(0, 0, 0, 0) 100%)',
          }}
        />
      )}

      {/* Subtitle Area */}
      <AnimatePresence mode="wait">
        {currentSubtitle && (
          <motion.div
            key={`subtitle-${currentIndex}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: uiHidden ? 0 : 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.5 }}
            aria-hidden={uiHidden}
            className="absolute z-30 pointer-events-none flex"
            style={{
              left: currentSubtitle.x !== undefined ? `${(currentSubtitle.x / 1280) * 100}%` : '50%',
              top: currentSubtitle.y !== undefined ? `${(currentSubtitle.y / 720) * 100}%` : '50%',
              transform: currentSubtitle.x === undefined && currentSubtitle.y === undefined ? 'translate(-50%, -50%)' : 'none',
              width: currentSubtitle.width !== undefined ? `${(currentSubtitle.width / 1280) * 100}%` : '100%',
              justifyContent: currentSubtitle.alignment === 'center' ? 'center' : currentSubtitle.alignment === 'right' ? 'flex-end' : 'flex-start',
              textAlign: (currentSubtitle.alignment as any) || 'center',
            }}
          >
            <div 
              className="text-white drop-shadow-[0_2px_4px_rgba(0,0,0,0.8)] tracking-wide"
              style={{
                fontSize: currentSubtitle.size !== undefined ? `${(currentSubtitle.size / 720) * 100 * fontScale}cqh` : `${3.33 * fontScale}cqh`,
                fontFamily: fontFamily
              }}
            >
              <MemoizedTypewriter 
                key={`typewriter-subtitle-${currentIndex}`}
                text={currentText}
                speed={typewriterSpeed}
                onFinished={onTypewriterFinished}
                skip={skip}
                paused={showSettings}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Dialogue Area - Stable version without AnimatePresence to prevent duplication */}
      {!currentSubtitle && !activeAnimText && !currentDecision && currentText !== '' && (
        <motion.div 
          initial={{ opacity: 0 }}
          animate={{ opacity: uiHidden ? 0 : 1 }}
          transition={{ duration: 0.2 }}
          aria-hidden={uiHidden}
          className={cn(
            "absolute bottom-0 left-0 right-0 px-[4cqw] sm:px-[13.3cqh] pb-[6.5cqh] z-30 flex justify-center",
            uiHidden ? "pointer-events-none" : ""
          )}
        >
          <div className="w-full max-w-[140cqh] flex items-start gap-[4cqw] sm:gap-[4.4cqh]">
            {/* Name Tag */}
            <div className="w-[25cqw] sm:w-[28cqh] flex-shrink-0 text-right">
              {currentSpeaker && (
                <div 
                  key={currentSpeaker}
                  className="text-white/60 leading-[1.6] font-normal tracking-wider drop-shadow-[0_2px_4px_rgba(0,0,0,0.8)] text-right break-words"
                  style={{ 
                    fontSize: `max(14px, ${2.77 * fontScale}cqh)`,
                    fontFamily: fontFamily
                  }}
                >
                  {currentSpeaker}
                </div>
              )}
            </div>
            
            {/* Text Area: длинная реплика скроллится внутри, а не уходит за кадр */}
            <div className="flex-grow min-w-0">
              <div 
                className="text-white leading-[1.6] font-normal drop-shadow-[0_2px_4px_rgba(0,0,0,0.8)] tracking-wide overflow-y-auto site-scrollbar overscroll-contain touch-pan-y pointer-events-auto pr-1"
                style={{ 
                  fontSize: `max(14px, ${2.77 * fontScale}cqh)`,
                  fontFamily: fontFamily,
                  maxHeight: '38cqh'
                }}
              >
                <MemoizedTypewriter 
                  key={`typewriter-dialogue-${dialogueKey}`}
                  text={currentText}
                  speed={typewriterSpeed}
                  onFinished={onTypewriterFinished}
                  skip={skip}
                  paused={showSettings}
                />
              </div>
            </div>
          </div>
        </motion.div>
      )}

      {/* Decision Overlay */}
      <AnimatePresence mode="wait">
        {currentDecision && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: uiHidden ? 0 : 1 }}
            exit={{ opacity: 0 }}
            aria-hidden={uiHidden}
            className={cn(
              "absolute inset-0 z-50 flex flex-col items-center justify-center bg-black/40 backdrop-blur-sm p-[4cqh] sm:p-[8cqh]",
              uiHidden ? "pointer-events-none" : ""
            )}
          >
            <div className="w-full max-w-[80cqh] space-y-[2.2cqh]">
              {currentDecision.options?.map((option, idx) => (
                <motion.button
                  key={idx}
                  type="button"
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: idx * 0.1 }}
                  disabled={choiceLocked}
                  aria-disabled={choiceLocked}
                  onPointerDown={(e) => e.stopPropagation()}
                  onPointerUp={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (choiceLocked) return;
                    setChoiceLocked(true);
                    onChoice(currentDecision.values?.[idx] || String(idx + 1));
                  }}
                  className="w-full p-[2cqh] sm:p-[3.3cqh] bg-white/10 hover:bg-white/20 active:bg-white/25 border border-white/20 rounded-lg text-white font-medium transition-all text-center backdrop-blur-md pointer-events-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black disabled:pointer-events-none disabled:opacity-60"
                  style={{ 
                    fontFamily: fontFamily,
                    fontSize: `max(14px, ${2.5 * fontScale}cqh)`
                  }}
                >
                  {option}
                </motion.button>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});
