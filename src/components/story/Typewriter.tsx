import React, { useState, useEffect, useRef, useMemo } from 'react';
import { parseTags } from '../../lib/textUtils';

interface TypewriterProps {
  text: string;
  speed?: number;
  onFinished?: () => void;
  skip?: boolean;
  paused?: boolean;
  className?: string;
  style?: React.CSSProperties;
  // Aliases for compatibility
  isSkipping?: boolean;
  skipSpeed?: number;
  forceComplete?: boolean;
  onComplete?: () => void;
}

/**
 * Дополнительная пауза после знака: запятая/тире — короткая, конец фразы —
 * длинная. Возвращает множитель к базовому интервалу на символ.
 */
const punctuationFactor = (ch: string): number => {
  switch (ch) {
    case '.':
    case '!':
    case '?':
    case '…':
    case '。':
    case '！':
    case '？':
      return 3;
    case ',':
    case ';':
    case ':':
    case '—':
    case '–':
    case '，':
    case '；':
    case '：':
    case '、':
      return 1.6;
    default:
      return 1;
  }
};

export const Typewriter: React.FC<TypewriterProps> = ({
  text,
  speed = 30,
  onFinished,
  skip = false,
  paused = false,
  className,
  style,
  isSkipping = false,
  skipSpeed,
  forceComplete = false,
  onComplete,
}) => {
  const effectiveSkip = skip || forceComplete || isSkipping;
  const effectiveSpeed = skipSpeed !== undefined ? skipSpeed : speed;
  const effectiveOnFinished = onFinished || onComplete;

  const segments = useMemo(() => parseTags(text), [text]);
  // Считаем по code points: эмодзи и суррогатные пары не должны разрезаться
  // пополам (старый slice по UTF-16 показывал половину символа).
  const segmentChars = useMemo(
    () => segments.map((seg) => Array.from(seg.text)),
    [segments]
  );
  const totalVisibleLength = useMemo(
    () => segmentChars.reduce((acc, chars) => acc + chars.length, 0),
    [segmentChars]
  );

  const [visibleChars, setVisibleChars] = useState(0);
  const finishedCalledRef = useRef<string | null>(null);
  const currentCharsRef = useRef(0);

  const handleFinished = () => {
    if (finishedCalledRef.current !== text) {
      finishedCalledRef.current = text;
      effectiveOnFinished?.();
    }
  };

  useEffect(() => {
    if (effectiveSkip || effectiveSpeed <= 0) {
      setVisibleChars(totalVisibleLength);
      currentCharsRef.current = totalVisibleLength;
      handleFinished();
      return;
    }

    if (paused) return;

    if (currentCharsRef.current >= totalVisibleLength && finishedCalledRef.current === text) {
      return;
    }

    if (currentCharsRef.current === 0 || finishedCalledRef.current !== null) {
      // If the new text simply appends to the old text that just finished,
      // we shouldn't reset the typed characters. We just clear the finished flag.
      if (finishedCalledRef.current !== null && text.startsWith(finishedCalledRef.current)) {
        finishedCalledRef.current = null;
      } else {
        setVisibleChars(0);
        currentCharsRef.current = 0;
        finishedCalledRef.current = null;
      }
    }

    if (totalVisibleLength === 0) {
      handleFinished();
      return;
    }

    // Плоский список code points для расчёта пауз по последнему символу.
    const allChars = segmentChars.flat();
    const baseDelay = Math.max(1, effectiveSpeed);
    const now = () =>
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();
    const raf =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame
        : (cb: FrameRequestCallback) => setTimeout(() => cb(now()), 16) as unknown as number;
    const cancel =
      typeof cancelAnimationFrame === 'function'
        ? cancelAnimationFrame
        : (id: number) => { clearTimeout(id); };

    let rafId = 0;
    let nextCharAt = now() + baseDelay;

    const tick = (ts: number) => {
      // За один кадр добавляем не больше пачки символов, чтобы вкладка,
      // вернувшаяся из фона, не выплюнула всю реплику мгновенно.
      let guard = 0;
      while (ts >= nextCharAt && currentCharsRef.current < totalVisibleLength && guard < 64) {
        const ch = allChars[currentCharsRef.current] || '';
        currentCharsRef.current++;
        guard++;
        nextCharAt += baseDelay * punctuationFactor(ch);
      }

      if (currentCharsRef.current >= totalVisibleLength) {
        setVisibleChars(totalVisibleLength);
        handleFinished();
        return;
      }

      setVisibleChars(currentCharsRef.current);
      rafId = raf(tick);
    };

    rafId = raf(tick);

    return () => cancel(rafId);
  }, [text, effectiveSpeed, totalVisibleLength, effectiveSkip, paused, segmentChars]);

  const renderSegments = () => {
    let charsLeft = visibleChars;
    return segmentChars.map((chars, idx) => {
      if (charsLeft <= 0) return null;

      const textToShow = chars.slice(0, charsLeft).join('');
      charsLeft -= chars.length;
      const seg = segments[idx];

      return (
        <span 
          key={idx} 
          style={{ 
            color: seg.color,
            fontWeight: seg.bold ? 'bold' : undefined,
            fontStyle: seg.italic ? 'italic' : undefined,
            textDecoration: seg.underline ? 'underline' : undefined,
            fontSize: seg.size ? seg.size : undefined,
          }}
        >
          {textToShow.split('\n').map((chunk, lineIndex) => (
            <React.Fragment key={lineIndex}>
              {lineIndex > 0 && <br />}
              {chunk}
            </React.Fragment>
          ))}
        </span>
      );
    });
  };

  return (
    <span className={className} style={style}>
      {renderSegments()}
    </span>
  );
};

export const MemoizedTypewriter = React.memo(Typewriter);
