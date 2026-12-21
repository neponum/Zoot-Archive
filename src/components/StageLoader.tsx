import React from 'react';
import { StageHeader } from './StageHeader';
import { StageFooter } from './StageFooter';
import { FULLSCREEN_MONSTER_OUTLINE_PATH } from './MonsterTextStage';
import {
  MONSTER_BG_HEX,
  MONSTER_EXACT_SVG_PATH,
  MONSTER_MASK_DATA_URI,
  MONSTER_MASK_HEIGHT,
  MONSTER_MASK_WIDTH,
} from '../monsterExactMask';

/**
 * Экран загрузки: показывает главный экран с мерцающими буквами MONSTER,
 * пока подгружается чанк раздела или данные. Тот же рисунок, что у
 * статической оболочки из index.html, поэтому переход незаметен.
 */
export const StageLoader: React.FC = () => (
  <main
    style={{ backgroundColor: MONSTER_BG_HEX }}
    className="relative w-screen min-h-screen md:h-screen flex flex-col justify-center items-center select-none overflow-x-hidden md:overflow-hidden px-4 sm:px-8"
  >
    <StageHeader
      locale="ru"
      activeNav={null}
      theme="dark"
      onNavSelect={() => {}}
      onEmblemClick={() => {}}
    />

    <div
      className="fixed inset-0 w-screen h-screen z-10 flex items-center justify-center pointer-events-none overflow-hidden"
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 1000 500"
        preserveAspectRatio="none"
        className="w-[195vw] h-[42vh] sm:w-[155vw] sm:h-[72vh] md:w-[138vw] md:h-[92vh] shrink-0 block"
      >
        <path
          d={FULLSCREEN_MONSTER_OUTLINE_PATH}
          fill="none"
          stroke="#565a66"
          strokeWidth="1.8"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </div>

    <div
      className="relative z-20 w-[86vw] max-w-[1420px] flex items-center justify-center pointer-events-none"
      aria-hidden="true"
    >
      <div
        className="relative w-full"
        style={{ aspectRatio: `${MONSTER_MASK_WIDTH} / ${MONSTER_MASK_HEIGHT}` }}
      >
        <svg
          viewBox={`0 0 ${MONSTER_MASK_WIDTH} ${MONSTER_MASK_HEIGHT}`}
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full pointer-events-none block overflow-visible"
          aria-hidden="true"
        >
          <path
            d={MONSTER_EXACT_SVG_PATH}
            fill={MONSTER_BG_HEX}
            stroke={MONSTER_BG_HEX}
            strokeWidth="28"
            strokeLinejoin="round"
          />
        </svg>
        <div
          className="stage-loader-monster absolute inset-0 w-full h-full overflow-hidden"
          style={{
            WebkitMaskImage: `url("${MONSTER_MASK_DATA_URI}")`,
            maskImage: `url("${MONSTER_MASK_DATA_URI}")`,
            WebkitMaskSize: '100% 100%',
            maskSize: '100% 100%',
            WebkitMaskRepeat: 'no-repeat',
            maskRepeat: 'no-repeat',
            transform: 'translateZ(0)',
          }}
        >
          <video
            src="/assets/monster_loop.mp4"
            autoPlay
            loop
            muted
            playsInline
            preload="auto"
            className="w-full h-full object-cover pointer-events-none"
          />
        </div>
      </div>
    </div>

    <StageFooter
      locale="ru"
      onLocaleChange={() => {}}
      className="absolute bottom-5 sm:bottom-7 inset-x-0 z-30"
    />
  </main>
);
