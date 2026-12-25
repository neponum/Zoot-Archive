/**
 * Публикации и адреса ассетов «Канал связи „Родоса“»
 * (罗德岛动态频道 / Rhodes Island Communication Channel).
 *
 * Источники:
 * - В `gamedata/excel/gamedata_const.json` (torappu, клиент 2.8.01) для канала есть только
 *   ключ WebBus `communicationChannelBusType: "communication_channel"`. Сам канал работает
 *   как встроенная веб-страница, поэтому постов, текстов и картинок в excel-таблицах и
 *   asset-бандлах torappu нет.
 * - Полный контент CN-канала (16 публикаций, аватары, фото, обложки, иконки интерфейса,
 *   эмодзи и оформление) собран с зеркала Arknights BWIKI:
 *   `wiki.biligame.com/arknights`, страница «罗德岛动态频道».
 * - По правовой политике проекта (`docs/LEGAL.md`) файлы правообладателя не размещаются у нас:
 *   изображения грузятся с CDN BWIKI (`patchwiki.biligame.com`) через внешний конвертер
 *   `images.weserv.nl` (с прямым фолбэком на CDN) и `referrerPolicy="no-referrer"`.
 * - Аудио музыкального поста (`Music.`) не хостится и не проксируется нами: по клику на «▶»
 *   браузер потоково воспроизводит mp3 напрямую с внешнего CDN BWIKI (`preload="none"`,
 *   без кнопки скачивания и без трафика Vercel, `docs/LEGAL.md` §1–2).
 * - Лента автоматически обновляется из открытого API Arknights BWIKI (`src/services/ridcFeedService.ts`),
 *   а этот JSON — встроенный снимок для мгновенного рендера и офлайн-фолбэка, в котором хранятся
 *   наши русские переводы (`textRu` / `music.titleRu` / `music.artistRu`) и канонические имена авторов.
 * - `textRu` — русский перевод строго по ZH-оригиналу (`textZh`), с соблюдением канона
 *   (`glossary.json`, `operator_names_map.json`): `...`, тире `—`, «ёлочки», имена авторов.
 */

import raw from './ridcFeed.json';

export interface RidcImage {
  src: string;
  w: number;
  h: number;
}

export interface RidcAuthor {
  name: string;
  nameZh: string;
  avatar: string;
  operatorId?: string;
}

export interface RidcMusicMeta {
  title: string;
  titleRu: string;
  artistZh: string;
  artistRu: string;
  /** Внешний URL аудиофайла на CDN BWIKI — только для потокового <audio> воспроизведения. */
  audioUrl?: string;
}

export interface RidcPost {
  id: string;
  type: 'Pic.' | 'Text.' | 'Music.';
  authorId: string;
  cover: RidcImage;
  images: RidcImage[];
  textRu: string;
  textZh: string;
  wide?: boolean;
  coverText?: string;
  coverFontSize?: number;
  coverTextColor?: string;
  music?: RidcMusicMeta;
}

export interface RidcUiAssets {
  likeOff: string;
  likeOn: string;
  filter: string;
  all: string;
  favorites: string;
  doctor: string;
  coverLogo: string;
}

export interface RidcData {
  authors: Record<string, RidcAuthor>;
  emojis: Record<string, string>;
  ui: RidcUiAssets;
  posts: RidcPost[];
}

export const RIDC_DATA = raw as unknown as RidcData;
export const RIDC_UI = RIDC_DATA.ui;
export const RIDC_POSTS = RIDC_DATA.posts;
export const RIDC_AUTHORS = RIDC_DATA.authors;

export const RIDC_STORAGE_KEY = 'ridc:liked';

/**
 * Две колонки ленты в том порядке, в каком публикации стоят в игровом канале
 * (по скриншотам CN-клиента: слева …10 → 7 → 8 … вниз до 5, справа 9 → 12 → 11 … вниз до 6).
 * `编号` на BWIKI — номер в порядке добавления записей на вики, а не порядок в клиенте.
 */
export const RIDC_FEED_COLUMNS: [string[], string[]] = [
  ['10', '7', '8', '3', '4', '13', '2', '5'],
  ['9', '12', '11', '1', '14', '15', '16', '6'],
];

/**
 * Колонки ленты с учётом новых постов из автообновления: известные ID стоят на своих
 * местах, а новые (которых ещё нет в `RIDC_FEED_COLUMNS`) выходят сверху — самые
 * свежие по `编号` первыми, по очереди в левую и правую колонки.
 */
export function buildRidcColumns(posts: ReadonlyArray<Pick<RidcPost, 'id'>>): [string[], string[]] {
  const present = new Set(posts.map((p) => p.id));
  const used = new Set<string>();
  const base: [string[], string[]] = [[], []];

  RIDC_FEED_COLUMNS.forEach((list, col) => {
    for (const id of list) {
      if (present.has(id) && !used.has(id)) {
        base[col].push(id);
        used.add(id);
      }
    }
  });

  const fresh = posts
    .map((p) => p.id)
    .filter((id) => !used.has(id))
    .sort((a, b) => {
      const na = Number(a);
      const nb = Number(b);
      if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return nb - na;
      return b.localeCompare(a);
    });

  const headLeft: string[] = [];
  const headRight: string[] = [];
  fresh.forEach((id, i) => {
    (i % 2 === 0 ? headLeft : headRight).push(id);
  });

  return [
    [...headLeft, ...base[0]],
    [...headRight, ...base[1]],
  ];
}
