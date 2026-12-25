import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  RIDC_AUTHORS,
  RIDC_DATA,
  RIDC_POSTS,
  RIDC_STORAGE_KEY,
  RIDC_UI,
  buildRidcColumns,
  type RidcAuthor,
  type RidcPost,
  type RidcUiAssets,
} from '../data/ridcFeed';
import {
  RIDC_LIVE_CACHE_TTL_MS,
  fetchLiveRidcFeed,
  readRidcLiveCache,
  type RidcFeedData,
} from '../services/ridcFeedService';
import './CommunicationChannelPage.css';

/* ------------------------------------------------------------------ */
/*  Изображения: внешний CDN через weserv (WebP) с прямым фолбэком      */
/* ------------------------------------------------------------------ */

function weservImage(rawUrl: string, width?: number): string {
  const params = new URLSearchParams({ url: rawUrl, output: 'webp', q: '86' });
  if (width) params.set('w', String(width));
  return `https://images.weserv.nl/?${params.toString()}`;
}

const RidcImg: React.FC<{
  src: string;
  alt: string;
  width?: number;
  className?: string;
  eager?: boolean;
}> = ({ src, alt, width, className = '', eager = false }) => {
  const [viaDirect, setViaDirect] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setViaDirect(false);
    setFailed(false);
  }, [src, width]);

  if (failed) {
    return (
      <div
        className={`flex items-center justify-center bg-[#cfd8d6] font-mono text-xs text-[#425c59] ${className}`}
        role="img"
        aria-label={alt}
      >
        {postTypeFallbackLabel(alt)}
      </div>
    );
  }

  return (
    <img
      src={viaDirect ? src : weservImage(src, width)}
      alt={alt}
      className={className}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      draggable={false}
      referrerPolicy="no-referrer"
      onError={() => {
        if (!viaDirect) setViaDirect(true);
        else setFailed(true);
      }}
    />
  );
};

function postTypeFallbackLabel(alt: string): string {
  return alt || 'RHODES ISLAND';
}

const SmallAsset: React.FC<{
  src: string;
  alt?: string;
  className?: string;
  eager?: boolean;
}> = ({ src, alt = '', className, eager = false }) => (
  <img
    src={src}
    alt={alt}
    className={className}
    loading={eager ? 'eager' : 'lazy'}
    decoding="async"
    draggable={false}
    referrerPolicy="no-referrer"
  />
);

/* ------------------------------------------------------------------ */
/*  Текст поста: официальные эмодзи, теги и #хештеги                     */
/* ------------------------------------------------------------------ */

const EMOJI_MAP: Record<string, string> = { ...RIDC_DATA.emojis };
for (const [key, src] of Object.entries(RIDC_DATA.emojis)) {
  const bare = key.replace(/\uFE0F/g, '');
  if (!(bare in EMOJI_MAP)) EMOJI_MAP[bare] = src;
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const EMOJI_ALTERNATION = Object.keys(EMOJI_MAP)
  .sort((a, b) => b.length - a.length)
  .map(escapeRegExp)
  .join('|');

const TOKEN_PATTERN = `(${EMOJI_ALTERNATION})|(#[\\p{L}\\p{N}_]+)`;

function renderInline(line: string, compact: boolean): ReactNode[] {
  const re = new RegExp(TOKEN_PATTERN, 'gu');
  const out: ReactNode[] = [];
  let lastIndex = 0;
  let key = 0;

  for (const match of line.matchAll(re)) {
    const index = match.index ?? 0;
    if (index > lastIndex) out.push(line.slice(lastIndex, index));
    const token = match[0];
    if (match[1]) {
      const src = EMOJI_MAP[token];
      out.push(
        src ? (
          <img
            key={`e-${key++}`}
            src={src}
            alt={token}
            loading="lazy"
            decoding="async"
            draggable={false}
            referrerPolicy="no-referrer"
            className={compact ? 'ridc-emoji-preview' : 'ridc-emoji-img'}
          />
        ) : (
          token
        )
      );
    } else {
      out.push(
        <span key={`h-${key++}`} className="ridc-tag-hashtag">
          {token}
        </span>
      );
    }
    lastIndex = index + token.length;
  }

  if (lastIndex < line.length) out.push(line.slice(lastIndex));
  return out;
}

const RichPostText: React.FC<{ text: string; compact?: boolean }> = ({ text, compact = false }) => {
  const lines = text.split('\n');
  if (compact) {
    return (
      <>
        {lines.map((line, i) => {
          const isPrivate = line.startsWith('<') && line.endsWith('>') && line.length < 48;
          return (
            <React.Fragment key={i}>
              {i > 0 ? ' ' : null}
              <span className={isPrivate ? 'ridc-tag-private' : undefined}>
                {renderInline(line, true)}
              </span>
            </React.Fragment>
          );
        })}
      </>
    );
  }

  return (
    <>
      {lines.map((line, i) => {
        const isPrivate = line.startsWith('<') && line.endsWith('>') && line.length < 48;
        return (
          <p key={i} className={line.trim() ? undefined : 'h-2'}>
            {isPrivate ? (
              <span className="ridc-tag-private">{renderInline(line, false)}</span>
            ) : (
              renderInline(line, false)
            )}
          </p>
        );
      })}
    </>
  );
};

/* ------------------------------------------------------------------ */
/*  Обложка Text. (фон мостика + логотип + надпись как в канале)         */
/* ------------------------------------------------------------------ */

const TextCover: React.FC<{
  post: RidcPost;
  logoSrc: string;
  width?: number;
}> = ({ post, logoSrc, width = 1100 }) => (
  <div
    className="ridc-text-cover"
    style={
      {
        '--ridc-cover-font-size': String(post.coverFontSize ?? 45),
        '--ridc-cover-text-color': post.coverTextColor || '#ffffff',
      } as CSSProperties
    }
  >
    <RidcImg
      src={post.cover.src}
      alt={post.coverText || 'Rhodes Island'}
      width={width}
      className="ridc-text-base"
    />
    <div className="ridc-text-cover-row" aria-hidden="true">
      <SmallAsset src={logoSrc} className="ridc-text-logo" />
      {post.coverText && <span className="ridc-text-title">{post.coverText}</span>}
    </div>
  </div>
);

/* ------------------------------------------------------------------ */
/*  Музыка: кнопка «▶ / ■» и эквалайзер как в канале                     */
/* ------------------------------------------------------------------ */

const PlayStopButton: React.FC<{
  playing: boolean;
  onToggle: () => void;
}> = ({ playing, onToggle }) => (
  <button
    type="button"
    aria-label={playing ? 'Остановить' : 'Воспроизвести'}
    aria-pressed={playing}
    onClick={(event) => {
      event.stopPropagation();
      event.preventDefault();
      onToggle();
    }}
    className="pointer-events-auto grid size-14 shrink-0 place-items-center rounded-full bg-[#c5c5c5] transition-transform active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#24cece]"
  >
    <svg viewBox="0 0 56 56" className="size-full" aria-hidden="true">
      {playing ? (
        <rect x="18" y="18" width="20" height="20" rx="3" fill="#000" />
      ) : (
        <path
          d="M21 15 L43 28 L21 41 Z"
          fill="#000"
          stroke="#000"
          strokeWidth="2"
          strokeLinejoin="round"
        />
      )}
    </svg>
  </button>
);

const EQ_BARS: Array<{ x: number; y: number; h: number }> = [
  { x: 0, y: 4, h: 19 },
  { x: 6, y: 15, h: 8 },
  { x: 11.5, y: 5, h: 18 },
  { x: 17, y: 5, h: 18 },
  { x: 23, y: 1, h: 22 },
  { x: 29, y: 15, h: 8 },
];

const EqualizerIcon: React.FC<{ active: boolean }> = ({ active }) => (
  <svg
    viewBox="0 0 33 25"
    className={`ridc-eq h-6 w-7 shrink-0 ${active ? 'is-playing' : ''}`}
    aria-hidden="true"
  >
    {EQ_BARS.map((bar, i) => (
      <rect
        key={i}
        x={bar.x}
        y={bar.y}
        width="3.8"
        height={bar.h}
        rx="0.4"
        fill="#c5c5c5"
        className="ridc-eq-bar"
        style={active ? { animationDelay: `${(i % 3) * -0.22}s` } : undefined}
      />
    ))}
  </svg>
);

/* ------------------------------------------------------------------ */
/*  Кнопка лайка с официальными иконками                                 */
/* ------------------------------------------------------------------ */

const LikeButton: React.FC<{
  active: boolean;
  onToggle: () => void;
  ui: RidcUiAssets;
  large?: boolean;
}> = ({ active, onToggle, ui, large = false }) => (
  <button
    type="button"
    aria-pressed={active}
    aria-label={active ? 'Убрать лайк' : 'Нравится'}
    onClick={(event) => {
      event.stopPropagation();
      onToggle();
    }}
    className={`inline-flex items-center gap-2.5 rounded-full select-none transition-colors ${
      large ? 'py-1.5 pr-3 text-sm' : 'py-1 pr-2 text-[13px]'
    } ${active ? 'font-medium text-[#0d8a8c]' : 'text-[#7d8282] hover:text-[#4a5252]'}`}
  >
    <SmallAsset
      src={active ? ui.likeOn : ui.likeOff}
      className={large ? 'h-8 w-8 object-contain' : 'h-7 w-7 object-contain'}
      eager
    />
    <span>Нравится</span>
  </button>
);

/* ------------------------------------------------------------------ */
/*  Карточка в ленте                                                     */
/* ------------------------------------------------------------------ */

const PostCard: React.FC<{
  post: RidcPost;
  author: RidcAuthor;
  ui: RidcUiAssets;
  liked: boolean;
  playing: boolean;
  onTogglePlay: () => void;
  onToggleLike: () => void;
  onOpen: () => void;
}> = ({ post, author, ui, liked, playing, onTogglePlay, onToggleLike, onOpen }) => {
  const isMusic = post.type === 'Music.' && Boolean(post.music);

  return (
    <article className="ridc-card">
      <div
        className={`ridc-card-head flex h-6 items-center px-3.5 ${
          isMusic ? 'ridc-card-head--music' : ''
        }`}
      >
        <span className="font-mono text-[11px] tracking-wide text-[#6d7373]">{post.type}</span>
      </div>

      <div className="relative overflow-hidden bg-[#d0d8d6]">
        <button
          type="button"
          onClick={onOpen}
          aria-label={`Публикация ${author.name}`}
          className="block w-full text-left focus:outline-none"
        >
          {post.type === 'Text.' ? (
            <TextCover post={post} logoSrc={ui.coverLogo} width={720} />
          ) : (
            <div className={`${isMusic ? 'aspect-[3/2]' : 'aspect-[3/4]'} w-full bg-[#d0d8d6]`}>
              <RidcImg
                src={post.cover.src}
                alt={`Публикация ${author.name}`}
                width={680}
                className="h-full w-full object-cover object-center"
              />
            </div>
          )}
        </button>

        <div className="ridc-cover-fade-top pointer-events-none absolute inset-x-0 top-0 h-12" />
        <div className="pointer-events-none absolute inset-x-3 top-2 flex items-center gap-2">
          <SmallAsset
            src={author.avatar}
            alt=""
            className="h-7 w-7 rounded-full object-cover"
            eager
          />
          <span
            className="truncate text-xs font-bold text-[#262626]"
            style={{ textShadow: '0 1px 6px rgba(255,255,255,0.95)' }}
          >
            {author.name}
          </span>
        </div>
        <div className="ridc-cover-fade-bottom pointer-events-none absolute inset-x-0 bottom-0 h-12" />

        {isMusic && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <PlayStopButton playing={playing} onToggle={onTogglePlay} />
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={onOpen}
        className="block w-full px-3.5 pt-2.5 text-left focus:outline-none"
      >
        {isMusic ? (
          <div>
            <div className="text-[14px] font-medium leading-[1.35] text-[#262626]">
              {post.music?.titleRu}
            </div>
            <div className="mt-1 text-[13px] leading-[1.3] text-[#7d8282]">
              {post.music?.artistRu}
            </div>
          </div>
        ) : (
          <div className="ridc-preview-fade min-h-[35px] text-[13px] font-medium leading-[1.35] text-[#262626]">
            <RichPostText text={post.textRu} compact />
          </div>
        )}
      </button>

      <div className="px-2.5 pb-2.5 pt-1.5">
        <LikeButton active={liked} onToggle={onToggleLike} ui={ui} />
      </div>
    </article>
  );
};

/* ------------------------------------------------------------------ */
/*  Окно публикации                                                      */
/* ------------------------------------------------------------------ */

const PostModal: React.FC<{
  post: RidcPost;
  author: RidcAuthor;
  ui: RidcUiAssets;
  liked: boolean;
  playing: boolean;
  onTogglePlay: () => void;
  onToggleLike: () => void;
  onClose: () => void;
}> = ({ post, author, ui, liked, playing, onTogglePlay, onToggleLike, onClose }) => {
  const [imageIndex, setImageIndex] = useState(0);
  const total = post.images.length;
  const prev = useCallback(() => setImageIndex((i) => (i - 1 + total) % total), [total]);
  const next = useCallback(() => setImageIndex((i) => (i + 1) % total), [total]);
  const isMusic = post.type === 'Music.' && Boolean(post.music);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (total > 1 && event.key === 'ArrowLeft') {
        event.preventDefault();
        prev();
      } else if (total > 1 && event.key === 'ArrowRight') {
        event.preventDefault();
        next();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, prev, next, total]);

  const currentImage = post.images[Math.min(imageIndex, total - 1)] ?? post.cover;

  return createPortal(
    <div className="ridc-modal-root">
      <div
        className="ridc-modal-backdrop"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Публикация ${author.name}`}
          className="ridc-modal-panel"
        >
          <div className="flex h-8 flex-none items-center justify-between bg-white pl-4 pr-2.5 font-mono text-xs text-[#7a8282]">
            <span>{post.type}</span>
            <button
              type="button"
              onClick={onClose}
              autoFocus
              aria-label="Закрыть"
              className="grid h-8 w-8 place-items-center rounded-full focus:outline-none"
            >
              <span className="grid h-6 w-6 place-items-center rounded-full bg-[#24cece] text-base font-bold leading-none text-black ring-1 ring-black/10">
                ×
              </span>
            </button>
          </div>

          <div className="site-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto md:grid md:grid-cols-[7fr_5fr] md:overflow-hidden">
            {isMusic ? (
              <div className="flex items-center justify-center p-3 pb-0 md:p-5 md:min-h-0">
                <div className="ridc-music-stage relative flex w-full items-center justify-center overflow-hidden rounded-xl bg-[#e8f7f4]">
                  <RidcImg
                    src={post.cover.src}
                    alt={post.music?.title || 'Monster Siren'}
                    width={800}
                    className="aspect-square w-[51%] rounded-full object-cover"
                    eager
                  />
                  <div className="absolute bottom-4 right-5 flex">
                    <PlayStopButton playing={playing} onToggle={onTogglePlay} />
                  </div>
                  <span className="ridc-music-corner" aria-hidden="true" />
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center p-4 md:p-5 md:min-h-0">
                {post.type === 'Text.' ? (
                  <div className="w-full overflow-hidden rounded-lg">
                    <TextCover post={post} logoSrc={ui.coverLogo} width={1280} />
                  </div>
                ) : (
                  <>
                    <div className="flex max-h-[54dvh] md:max-h-[66dvh] w-full flex-1 items-center justify-center">
                      <RidcImg
                        key={currentImage.src}
                        src={currentImage.src}
                        alt={`${author.name}`}
                        width={1280}
                        className="max-h-[50dvh] md:max-h-[64dvh] w-auto max-w-full object-contain rounded-md"
                        eager
                      />
                    </div>
                    {total > 1 && (
                      <div className="mt-2 flex items-center gap-4 font-mono text-xs text-[#3a4b4b]">
                        <button
                          type="button"
                          onClick={prev}
                          aria-label="Предыдущее фото"
                          className="grid h-8 w-8 place-items-center rounded-full bg-white/85 text-[#284b4b] hover:bg-white"
                        >
                          <ChevronLeft className="h-4 w-4" />
                        </button>
                        <span className="min-w-[52px] text-center tabular-nums">
                          {imageIndex + 1} / {total}
                        </span>
                        <button
                          type="button"
                          onClick={next}
                          aria-label="Следующее фото"
                          className="grid h-8 w-8 place-items-center rounded-full bg-white/85 text-[#284b4b] hover:bg-white"
                        >
                          <ChevronRight className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            <div
              className={`site-scrollbar flex flex-col md:min-h-0 md:overflow-y-auto md:overscroll-contain select-text ${
                isMusic
                  ? 'px-5 pb-5 pt-4 sm:px-5 md:pl-4 md:pr-4 md:pt-5'
                  : 'p-5 sm:px-6 sm:py-8'
              }`}
            >
              <div className="flex items-center gap-3">
                <SmallAsset
                  src={author.avatar}
                  alt=""
                  className="h-10 w-10 shrink-0 rounded-full object-cover"
                  eager
                />
                <p className="text-[16px] font-bold leading-tight text-[#242424]">{author.name}</p>
              </div>

              {isMusic ? (
                <div className="mt-5 flex items-center gap-2 rounded-[2px] bg-white/85 px-2.5 py-2.5">
                  <EqualizerIcon active={playing} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium leading-snug text-[#222]">
                      {post.music?.titleRu}
                    </p>
                    <p className="mt-0.5 truncate text-[13px] text-[#7d8282]">
                      {post.music?.artistRu}
                    </p>
                  </div>
                </div>
              ) : null}

              {post.type !== 'Music.' && (
                <div className="mt-4 text-[14px] font-medium leading-[1.75] text-[#262626]">
                  <RichPostText text={post.textRu} />
                </div>
              )}

              <div className="mt-5">
                <LikeButton active={liked} onToggle={onToggleLike} ui={ui} large />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

/* ------------------------------------------------------------------ */
/*  Декор сцены: орнамент из звёзд и wireframe-башня как на скриншотах   */
/* ------------------------------------------------------------------ */

const StarOrnament: React.FC = () => (
  <svg
    viewBox="0 0 280 100"
    className="pointer-events-none fixed left-[7%] top-[68px] z-0 hidden h-[74px] w-[210px] opacity-85 sm:block"
    fill="none"
    aria-hidden="true"
  >
    {Array.from({ length: 12 }).map((_, i) => {
      const row = Math.floor(i / 6);
      const col = i % 6;
      const cx = 14 + col * 25;
      const cy = 18 + row * 30;
      return (
        <path
          key={i}
          d={`M${cx} ${cy - 7} L${cx + 1.8} ${cy - 1.8} L${cx + 7} ${cy} L${cx + 1.8} ${cy + 1.8} L${cx} ${cy + 7} L${cx - 1.8} ${cy + 1.8} L${cx - 7} ${cy} L${cx - 1.8} ${cy - 1.8} Z`}
          fill="rgba(255,255,255,0.85)"
          stroke="rgba(120,120,120,0.5)"
          strokeWidth="0.7"
        />
      );
    })}
    <path d="M2 32 L168 32 L232 5 M168 16 L168 48" stroke="rgba(255,255,255,0.7)" strokeWidth="1" />
    <path d="M168 32 L266 92" stroke="rgba(255,255,255,0.65)" strokeWidth="1" />
    {[0, 1, 2, 3].map((i) => {
      const cx = 196 + i * 23;
      const cy = 52 + i * 14;
      return (
        <path
          key={i}
          d={`M${cx} ${cy - 6} L${cx + 1.6} ${cy - 1.6} L${cx + 6} ${cy} L${cx + 1.6} ${cy + 1.6} L${cx} ${cy + 6} L${cx - 1.6} ${cy + 1.6} L${cx - 6} ${cy} L${cx - 1.6} ${cy - 1.6} Z`}
          fill="rgba(255,255,255,0.85)"
          stroke="rgba(120,120,120,0.5)"
          strokeWidth="0.7"
        />
      );
    })}
  </svg>
);

const RookWireframe: React.FC = () => (
  <svg viewBox="0 0 120 220" className="ridc-rook" fill="none" aria-hidden="true">
    <g stroke="#e8e8e8" strokeWidth="1" strokeOpacity="0.85">
      <ellipse cx="60" cy="200" rx="44" ry="11" />
      <ellipse cx="60" cy="186" rx="38" ry="9" />
      <ellipse cx="60" cy="174" rx="28" ry="7" />
      <ellipse cx="60" cy="58" rx="26" ry="7" />
      <ellipse cx="60" cy="42" rx="36" ry="9" />
      <ellipse cx="60" cy="30" rx="38" ry="9" />
      <path d="M22 30 L22 12 L34 12 L34 22 L46 22 L46 12 L74 12 L74 22 L86 22 L86 12 L98 12 L98 30" />
      <path d="M22 30 L34 38 L34 48 M98 30 L86 38 L86 48 M60 38 L60 48" strokeOpacity="0.5" />
      <path d="M34 48 L42 174 M86 48 L78 174 M60 50 L60 174" strokeOpacity="0.55" />
      <path d="M16 186 L16 200 M104 186 L104 200" />
    </g>
    <g stroke="#6f6f6f" strokeWidth="0.7" strokeOpacity="0.5">
      <path d="M22 30 L34 174 M98 30 L86 174 M34 30 L48 174 M86 30 L72 174" />
      <ellipse cx="60" cy="116" rx="21" ry="5" />
      <path d="M39 92 L81 138 M81 92 L39 138 M37 132 L83 168 M83 132 L37 168" strokeWidth="0.5" />
    </g>
  </svg>
);

function postIdFromHash(hash: string): string | null {
  const m = /^#ridc-(\d{1,5})$/.exec(hash || '');
  if (!m) return null;
  return String(Number(m[1]));
}

function readLiked(): Set<string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(RIDC_STORAGE_KEY) || '[]');
    if (Array.isArray(parsed)) return new Set(parsed.filter((x): x is string => typeof x === 'string'));
  } catch {
    // приватный режим — храним в памяти
  }
  return new Set();
}

function authorOf(authors: Record<string, RidcAuthor>, id: string): RidcAuthor {
  return authors[id] || { name: 'RHODES ISLAND', nameZh: '', avatar: '' };
}

function initialFeed(): RidcFeedData {
  const cached = readRidcLiveCache();
  if (cached && cached.ageMs < RIDC_LIVE_CACHE_TTL_MS) return cached.data;
  return { posts: RIDC_POSTS, authors: RIDC_AUTHORS, ui: RIDC_UI };
}

/* ------------------------------------------------------------------ */
/*  Страница канала                                                      */
/* ------------------------------------------------------------------ */

export const CommunicationChannelPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [feed, setFeed] = useState<RidcFeedData>(initialFeed);
  const [likedIds, setLikedIds] = useState<Set<string>>(() => readLiked());
  const [onlyLiked, setOnlyLiked] = useState(false);
  const [activePostId, setActivePostId] = useState<string | null>(() =>
    typeof window !== 'undefined' ? postIdFromHash(window.location.hash) : null
  );

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);

  const stopAudio = useCallback(() => {
    audioRef.current?.pause();
    setPlayingId(null);
  }, []);

  const togglePlay = useCallback(
    (post: RidcPost) => {
      const url = post.music?.audioUrl;
      if (!url) return;
      let audio = audioRef.current;
      if (!audio) {
        audio = new Audio();
        audio.preload = 'none';
        audio.setAttribute('referrerpolicy', 'no-referrer');
        audio.addEventListener('ended', () => setPlayingId(null));
        audio.addEventListener('pause', () => setPlayingId(null));
        audio.addEventListener('error', () => setPlayingId(null));
        audioRef.current = audio;
      }
      if (playingId === post.id && !audio.paused) {
        audio.pause();
        setPlayingId(null);
        return;
      }
      if (audio.getAttribute('data-post-id') !== post.id) {
        audio.setAttribute('data-post-id', post.id);
        audio.src = url;
        audio.currentTime = 0;
      }
      setPlayingId(post.id);
      void audio.play().catch(() => setPlayingId(null));
    },
    [playingId]
  );

  // Остановка аудио при размонтировании страницы.
  useEffect(() => {
    return () => {
      audioRef.current?.pause();
      audioRef.current = null;
    };
  }, []);

  // Автообновление ленты с BWIKI напрямую из браузера (CORS `origin=*`).
  // При открытии показываем встроенный снимок или свежий кэш, затем тихо
  // подтягиваем актуальные посты и обновляем их; если вкладка долго открыта —
  // перепроверяем при возвращении на неё (не чаще раза в 2 минуты).
  useEffect(() => {
    let disposed = false;
    let controller: AbortController | null = null;
    let lastFetchStarted = 0;

    const refresh = (force: boolean) => {
      if (!force && Date.now() - lastFetchStarted < 2 * 60 * 1000) return;
      lastFetchStarted = Date.now();
      controller?.abort();
      controller = new AbortController();
      fetchLiveRidcFeed(controller.signal)
        .then((live) => {
          if (disposed) return;
          setFeed({ posts: live.posts, authors: live.authors, ui: live.ui });
        })
        .catch(() => {
          // Сеть, WAF или изменение вёрстки — остаёмся на кэше/снимке.
        });
    };

    const cached = readRidcLiveCache();
    if (!cached) {
      refresh(true);
    } else if (cached.ageMs >= RIDC_LIVE_CACHE_TTL_MS) {
      setFeed(cached.data);
      refresh(true);
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh(false);
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      disposed = true;
      controller?.abort();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  useEffect(() => {
    const onPop = () => {
      stopAudio();
      setActivePostId(postIdFromHash(window.location.hash));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [stopAudio]);

  useEffect(() => {
    if (!activePostId) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [activePostId]);

  const toggleLike = useCallback((id: string) => {
    setLikedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        localStorage.setItem(RIDC_STORAGE_KEY, JSON.stringify(Array.from(next)));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const openPost = useCallback((id: string) => {
    setActivePostId(id);
    try {
      window.history.pushState({ ridcPost: id }, '', `#ridc-${id}`);
    } catch {
      // ignore
    }
  }, []);

  const closePost = useCallback(() => {
    stopAudio();
    if (window.history.state && window.history.state.ridcPost) {
      window.history.back();
    } else {
      try {
        window.history.replaceState(window.history.state, '', `${location.pathname}${location.search}`);
      } catch {
        // ignore
      }
      setActivePostId(null);
    }
  }, [location.pathname, location.search, stopAudio]);

  const postById = useMemo(() => {
    const map = new Map<string, RidcPost>();
    for (const p of feed.posts) map.set(p.id, p);
    return map;
  }, [feed.posts]);

  const columns = useMemo(() => {
    return buildRidcColumns(feed.posts).map((ids) =>
      ids
        .map((id) => postById.get(id))
        .filter((p): p is RidcPost => Boolean(p))
        .filter((p) => (onlyLiked ? likedIds.has(p.id) : true))
    );
  }, [onlyLiked, likedIds, postById, feed.posts]);

  const activePost = activePostId ? postById.get(activePostId) ?? null : null;
  const showEndLabel = !onlyLiked || likedIds.size > 0;

  const goBack = () => {
    const idx =
      typeof window !== 'undefined' && typeof window.history.state?.idx === 'number'
        ? window.history.state.idx
        : 0;
    if (idx > 0) navigate(-1);
    else navigate('/terra');
  };

  return (
    <div className="ridc-page site-scrollbar relative h-full w-full overflow-y-auto overflow-x-hidden overscroll-contain select-text">
      {/* Фон как в игровом канале */}
      <div className="ridc-scene" aria-hidden="true">
        <div className="ridc-grid" />
        <div className="ridc-slashes">/// / /</div>
        <div className="ridc-outline" data-text="RHODES ISLAND COMMUNICATION CHANNEL">
          RHODES ISLAND COMMUNICATION CHANNEL
        </div>
        <div className="ridc-orbit" />
        <RookWireframe />
      </div>

      <StarOrnament />

      {/* Левая верхняя пилюля: стрелка назад + знак + название канала */}
      <div className="ridc-pill fixed left-4 top-3 z-40 flex items-center rounded-full px-5 py-2.5 sm:left-[5.5vw] sm:px-7 sm:py-3">
        <button
          type="button"
          onClick={goBack}
          aria-label="Назад"
          className="mr-5 flex h-9 w-12 items-center justify-center text-black transition-opacity hover:opacity-65 sm:mr-8"
        >
          <svg viewBox="0 0 48 20" className="h-5 w-11" fill="none" aria-hidden="true">
            <path d="M46 10 H3 M12 2 L2 10 L12 18" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <SmallAsset src={feed.ui.coverLogo} className="ridc-pill-logo h-9 w-9 object-contain" eager />
        <span className="ml-3 mr-3 font-mono text-sm font-medium text-[#2b2b2b]">-/ </span>
        <div className="font-mono text-[13px] font-medium leading-[1.2] text-[#2b2b2b] sm:text-[15px]">
          Rhodes Island
          <br />
          Communication Channel.
        </div>
      </div>

      {/* Плавающие пузыри «Все / Мои лайки» слева снизу */}
      <button
        type="button"
        onClick={() => setOnlyLiked((v) => !v)}
        aria-pressed={onlyLiked}
        className="fixed bottom-14 left-6 z-40 flex items-center gap-2 select-none focus:outline-none sm:bottom-16 sm:left-[6vw]"
        title={onlyLiked ? 'Показать все публикации' : 'Показать только лайкнутые'}
      >
        <SmallAsset
          src={onlyLiked ? feed.ui.favorites : feed.ui.all}
          alt=""
          className="h-14 w-14 object-contain drop-shadow-sm sm:h-16 sm:w-16"
          eager
        />
        <span className="ridc-bubble-pill -ml-1 rounded-full px-3 py-1 text-xs font-bold text-[#262626]">
          {onlyLiked ? 'Мои лайки' : 'Все'}
        </span>
      </button>

      <div className="ridc-caption" aria-hidden="true">
        LINK UP AND LIVE REAL.
        <br />
        INTRODUCING THE RHODES ISLAND COMMUNICATION CHANNEL. THE ULTIMATE SOLUTION TO OUR OPERATORS&apos; DEMAND FOR SOCIAL CONNECTION.
        <br />
        ACCESS NOW
      </div>

      {/* Лента в две колонки, как в игре */}
      <main className="relative z-10 mx-auto w-[min(680px,88vw)] px-0 pb-32 pt-28 sm:pt-32">
        {columns[0].length === 0 && columns[1].length === 0 ? (
          <div className="mx-auto max-w-sm rounded-xl bg-white/85 p-6 text-center text-sm text-[#4d5656]">
            Нет лайкнутых публикаций
          </div>
        ) : (
          <div className="grid grid-cols-1 items-start gap-8 min-[480px]:grid-cols-2 sm:gap-8">
            {columns.map((col, idx) => (
              <div key={idx} className="flex flex-col gap-8 sm:gap-11">
                {col.map((post) => (
                  <PostCard
                    key={post.id}
                    post={post}
                    author={authorOf(feed.authors, post.authorId)}
                    ui={feed.ui}
                    liked={likedIds.has(post.id)}
                    playing={playingId === post.id}
                    onTogglePlay={() => togglePlay(post)}
                    onToggleLike={() => toggleLike(post.id)}
                    onOpen={() => openPost(post.id)}
                  />
                ))}
              </div>
            ))}
          </div>
        )}

        {showEndLabel && (
          <p className="mt-12 text-center text-sm font-medium text-white">- На этом всё -</p>
        )}
      </main>

      {activePost && (
        <PostModal
          key={activePost.id}
          post={activePost}
          author={authorOf(feed.authors, activePost.authorId)}
          ui={feed.ui}
          liked={likedIds.has(activePost.id)}
          playing={playingId === activePost.id}
          onTogglePlay={() => togglePlay(activePost)}
          onToggleLike={() => toggleLike(activePost.id)}
          onClose={closePost}
        />
      )}
    </div>
  );
};
