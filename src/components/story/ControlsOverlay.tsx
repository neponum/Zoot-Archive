import React from 'react';
import { cn } from '../../lib/utils';
import { platform } from '../../platform';
import { Settings, History, Maximize, Minimize, AlertTriangle } from 'lucide-react';

interface ControlsOverlayProps {
  showUI: boolean;
  isAuto: boolean;
  isSkipping: boolean;
  skipSpeed: number;
  isHoldingSkip: boolean;
  forceHideUI: boolean;
  isFullscreen: boolean;
  currentIndex?: number;
  totalLines?: number;
  lang?: string;
  /** Русские подписи только для русского интерфейса. */
  isRu?: boolean;
  isRead?: boolean;
  onToggleRead?: () => void;
  onToggleAuto: () => void;
  onToggleSkip: () => void;
  onBackClick: () => void;
  onSettingsClick: () => void;
  onLogClick: () => void;
  onBugReportClick?: () => void;
  onToggleFullscreen: () => void;
  setShowUI: (show: boolean) => void;
  t: any;
  className?: string;
}

export const ControlsOverlay: React.FC<ControlsOverlayProps> = ({
  showUI,
  isAuto,
  isSkipping,
  skipSpeed,
  isHoldingSkip,
  forceHideUI,
  isFullscreen,
  currentIndex = 0,
  totalLines = 0,
  isRu = true,
  isRead,
  onToggleRead,
  onToggleAuto,
  onToggleSkip,
  onBackClick,
  onSettingsClick,
  onLogClick,
  onBugReportClick,
  onToggleFullscreen,
  setShowUI,
  t,
  className
}) => {
  const currentLineNum = currentIndex + 1;
  const progressPercent = totalLines > 0 ? Math.min(100, Math.max(0, Math.round((currentLineNum / totalLines) * 100))) : 0;
  // В Android-приложении браузерной панели нет — полноэкранная кнопка не нужна.
  const canUseFullscreen =
    typeof document !== 'undefined' &&
    document.fullscreenEnabled &&
    platform.kind !== 'capacitor';

  return (
    <div className={cn(className, "pwa-ui-element")}>
      {/* Top Reading Progress Bar Line */}
      {totalLines > 0 && (
        <div 
          className={cn(
            "absolute top-0 left-0 right-0 z-50 transition-opacity duration-300 pointer-events-none",
            (showUI && !forceHideUI) ? "opacity-100" : "opacity-60"
          )}
        >
          <div className="w-full h-1 sm:h-1.5 bg-white/[0.04] relative overflow-hidden">
            <div
              className="h-full w-full origin-left bg-white/20 transition-transform duration-300 ease-out"
              style={{ transform: `scaleX(${Math.max(0, Math.min(1, progressPercent / 100))})` }}
            />
          </div>
        </div>
      )}

      {/* Безопасные зоны: в landscape кнопки не уходят под cutout */}
      <div
        className="absolute top-0 left-0 right-0 z-40 pointer-events-none"
        style={{
          paddingTop: 'env(safe-area-inset-top, 0px)',
          paddingLeft: 'env(safe-area-inset-left, 0px)',
          paddingRight: 'env(safe-area-inset-right, 0px)',
        }}
      >
      <div className={cn(
        "px-2 py-1.5 sm:px-4 sm:py-3 md:px-8 md:py-6 flex justify-between items-start transition-opacity duration-300",
        (showUI && !forceHideUI) ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
      )}
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onMouseUp={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      >
        <div className="flex gap-1 sm:gap-2 md:gap-4 items-center">
          <button 
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onTouchEnd={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); onSettingsClick(); }}
            className="text-white/60 hover:text-white transition-all drop-shadow-lg p-1 sm:p-1.5 md:p-2 min-w-[36px] min-h-[36px] sm:min-w-[44px] sm:min-h-[44px] flex items-center justify-center rounded-lg hover:bg-white/10"
            title={t.settings || "Settings"}
          >
            <Settings className="w-4 h-4 sm:w-5 sm:h-5 md:w-6 md:h-6" />
          </button>
          <button 
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onTouchEnd={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); onLogClick(); }}
            className="text-white/60 hover:text-white transition-all drop-shadow-lg p-1 sm:p-1.5 md:p-2 min-w-[36px] min-h-[36px] sm:min-w-[44px] sm:min-h-[44px] flex items-center justify-center rounded-lg hover:bg-white/10"
            title="History"
          >
            <History className="w-4 h-4 sm:w-5 sm:h-5 md:w-6 md:h-6" />
          </button>
          {onBugReportClick && (
            <button 
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              onTouchEnd={(e) => e.stopPropagation()}
              onClick={(e) => { e.stopPropagation(); onBugReportClick(); }}
              className="text-white/60 hover:text-yellow-400 transition-all drop-shadow-lg p-1 sm:p-1.5 md:p-2 min-w-[36px] min-h-[36px] sm:min-w-[44px] sm:min-h-[44px] flex items-center justify-center rounded-lg hover:bg-white/10"
              title={isRu ? 'Ошибка в переводе или тексте' : 'Translation or text error'}
              aria-label={isRu ? 'Ошибка в переводе или тексте' : 'Translation or text error'}
            >
              <AlertTriangle className="w-4 h-4 sm:w-5 sm:h-5 md:w-6 md:h-6" />
            </button>
          )}
          {canUseFullscreen && (
            <button 
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              onTouchEnd={(e) => e.stopPropagation()}
              onClick={(e) => { e.stopPropagation(); onToggleFullscreen(); }}
              className="text-white/60 hover:text-white transition-all drop-shadow-lg p-1 sm:p-1.5 md:p-2 min-w-[36px] min-h-[36px] sm:min-w-[44px] sm:min-h-[44px] flex items-center justify-center rounded-lg hover:bg-white/10"
              title={isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
            >
              {isFullscreen ? <Minimize className="w-4 h-4 sm:w-5 sm:h-5 md:w-6 md:h-6" /> : <Maximize className="w-4 h-4 sm:w-5 sm:h-5 md:w-6 md:h-6" />}
            </button>
          )}
          <button 
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onTouchEnd={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); setShowUI(false); }}
            className="text-white/60 hover:text-white transition-all drop-shadow-lg p-1 sm:p-1.5 md:p-2"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4 sm:w-5 sm:h-5 md:w-6 md:h-6 fill-none stroke-current" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
              <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
              <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
              <line x1="2" y1="2" x2="22" y2="22" />
            </svg>
          </button>
        </div>

        <div className="flex gap-2 sm:gap-4 md:gap-8 items-center">
          <button 
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onTouchEnd={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); onToggleAuto(); }}
            className={cn(
              "font-bold text-[11px] sm:text-sm md:text-base tracking-[0.08em] sm:tracking-[0.15em] transition-all drop-shadow-lg p-1 sm:p-1.5 md:p-2",
              isAuto ? "text-white" : "text-white/60 hover:text-white"
            )}
          >
            {isRu ? 'АВТО' : 'AUTO'}{' '}
            <span className="text-[7px] sm:text-[9px] md:text-[11px] opacity-60">
              {isAuto ? (isRu ? 'ВКЛ' : 'ON') : isRu ? 'ВЫКЛ' : 'OFF'}
            </span>
          </button>
          <button 
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onTouchEnd={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); onToggleSkip(); }}
            aria-pressed={isSkipping}
            className={cn(
              "font-bold text-[11px] sm:text-sm md:text-base tracking-[0.08em] sm:tracking-[0.15em] transition-all drop-shadow-lg p-1 sm:p-1.5 md:p-2 rounded-lg focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/60",
              isSkipping ? "text-white bg-white/10" : "text-white/60 hover:text-white"
            )}
          >
            {isRu ? 'ПРОПУСК' : 'SKIP'}{' '}
            <span className="text-[7px] sm:text-[9px] md:text-[11px] opacity-60">
              {isSkipping ? (isRu ? 'ВКЛ' : 'ON') : isRu ? 'ВЫКЛ' : 'OFF'}
            </span>
          </button>
        </div>
      </div>
      </div>
    </div>
  );
};
