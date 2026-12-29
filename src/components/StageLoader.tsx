import React from 'react';

/**
 * Нейтральный экран загрузки раздела.
 *
 * Раньше здесь показывался главный экран с MONSTER: при переходе в любой
 * ленивый раздел или по прямой ссылке казалось, что сайт сначала выбросил
 * на главную, а потом открыл нужную страницу. Теперь только тёмный фон,
 * эмблема и тонкая полоса загрузки.
 */
export const StageLoader: React.FC = () => (
  <main className="stage-loader stage-loader--route" aria-label="Загрузка">
    <div className="stage-loader__route-mark" aria-hidden="true">
      <img src="/assets/rhodes_island_logo.png" alt="" />
      <span className="stage-loader__route-line" />
    </div>
  </main>
);
