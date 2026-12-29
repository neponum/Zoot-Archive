import { StoryLine } from '../types';

/**
 * Data structure for a character slot in the story viewer.
 * Includes positioning and asset URLs for body and face.
 */
export interface CharacterSlotData {
  url: string | null;
  faceUrl?: string | null;
  faceRect?: { x: number; y: number; w: number; h: number };
  size?: { x: number; y: number };
  pos?: { x: number; y: number };
  focus: boolean;
  name: string | null;
  animation?: {
    posFrom?: string;
    posTo?: string;
    aFrom?: number;
    aTo?: number;
    duration?: number;
  };
  // True while the slot plays its fade-out animation: the sprite is still rendered
  // (fading to aTo=0) but is on its way out and must not block a re-entry of the
  // same character in the same scene.
  isExiting?: boolean;
}

export interface StoryBgEffect {
  id: string;
  name: string;
  layer: number;
  x?: number;
  y?: number;
  /** Время фейда появления/исчезновения, сек (`fadetime`). */
  duration?: number;
  /** Кривая фейда (`fadetype`). */
  fadeType?: string;
}

export interface StoryActiveEffect {
  id: string;
  name: string;
  layer: number;
  x?: number;
  y?: number;
  xto?: number;
  yto?: number;
  moveTime?: number;
  /** Время жизни эффекта, сек (`fadetime`/`duration`/`time`). */
  duration?: number;
  /** Кривая фейда (`fadetype`). */
  fadeType?: string;
  /** Ключ эффекта: `[finisheffect(key=…)]` матчится по нему. */
  key?: string;
  /** Поворот эффекта по Z (градусы, `roz`), как в скрипте. */
  roz?: number;
  rox?: number;
  roy?: number;
  /** Отражение эффекта (`flip`). */
  flip?: boolean | number;
}

export interface StoryState {
  lines: StoryLine[];
  currentIndex: number;
  currentBg: string | null;
  bgUrl: string | null;
  bgTween: any | null;
  characterSlots: Record<string, CharacterSlotData>;
  currentSpeaker: string | null;
  currentText: string;
  isTypewriterFinished: boolean;
  shouldSkipTypewriter: boolean;
  currentDecision: StoryLine | null;
  currentSubtitle: StoryLine | null;
  activeAnimText: StoryLine | null;
  stickers: StoryLine[];
  imageUrl: string | null;
  imageTween: any | null;
  isShaking: boolean;
  shakeConfig: { x: number; y: number; vibrato: number } | null;
  isFlashing: { active: boolean, duration: number };
  cameraEffect: { effect: string; duration: number; amount: number } | null;
  /** Фоновые эффекты `[bgeffect]`: на каждом слое свой. */
  bgEffects: StoryBgEffect[];
  /** Эффекты `[effect]` (`playeffect`), могут висеть одновременно. */
  activeEffects: StoryActiveEffect[];
  cameraTransform: { x: number; y: number; scale: number; duration?: number; ease?: string } | null;
  characterCutin: { bodyUrl: string; faceUrl?: string; faceRect?: { x: number; y: number; w: number; h: number }; line: StoryLine } | null;
  blocker: { a: number; r: number; g: number; b: number; duration: number; initr?: number; initg?: number; initb?: number; inita?: number; ease?: string; tweenId?: string; curtain?: { from: number; to: number; direction: number; grad?: boolean } } | null;
  isAuto: boolean;
  isSkipping: boolean;
  showUI: boolean;
  isBlocking: boolean;
  isCinematic: boolean;
  showBackConfirm: boolean;
  showSettings: boolean;
  showLog: boolean;
  predicateMismatch: boolean;
  dialogueKey: number;
  history: { speaker: string | null; text: string; lineIndex: number; stateSnapshot?: string; audioSnapshot?: any }[];
  settings: {
    fontSize: number;
    bgmVolume: number;
    sfxVolume: number;
    voiceVolume: number;
    textSpeed: number;
    autoDelay: number;
    fontFamily: string;
    nickname: string;
    shakeIntensity: number;
    skipSpeed: number;
  };
}

export type StoryAction =
  | { type: 'SET_LINES'; payload: StoryLine[] }
  | { type: 'SET_INDEX'; payload: number }
  | { type: 'SET_BG'; payload: { bgUrl: string | null; assetName: string | null; tween?: any } }
  | { type: 'UPDATE_CHARACTER_SLOT'; payload: { slot: string; data: CharacterSlotData } }
  | { type: 'UPDATE_CHARACTER_SLOTS'; payload: Record<string, CharacterSlotData> }
  | { type: 'CLEAR_CHARACTER_SLOTS'; payload?: string | { slot?: string; duration?: number } } // Optional slot to clear
  | { type: 'SET_FOCUS'; payload: number | string }
  | { type: 'SET_DIALOGUE'; payload: { speaker: string | null; text: string; index?: number; isSubtitle?: boolean; line?: StoryLine | null } }
  | { type: 'SET_SUBTITLE'; payload: StoryLine | null }
  | { type: 'SET_TYPEWRITER_FINISHED'; payload: boolean }
  | { type: 'SET_SKIP_TYPEWRITER'; payload: boolean }
  | { type: 'SET_DECISION'; payload: StoryLine | null }
  | { type: 'SET_IMAGE'; payload: { url: string | null; tween?: any } }
  | { type: 'SET_CHARACTER_CUTIN'; payload: { bodyUrl: string; faceUrl?: string; faceRect?: { x: number; y: number; w: number; h: number }; line: StoryLine } | null }
  | { type: 'SET_SHAKE'; payload: { isShaking: boolean; config?: { x: number; y: number; vibrato: number } | null; duration?: number } }
  | { type: 'SET_FLASH'; payload: { active: boolean, duration: number } }
  | { type: 'SET_CAMERA_EFFECT'; payload: { effect: string; duration: number; amount: number } | null }
  | { type: 'SET_BG_EFFECT'; payload: { effect: StoryBgEffect | null; clearLayer?: number } | StoryBgEffect | null }
  | { type: 'REMOVE_BG_EFFECT'; payload: { id: string } }
  | { type: 'ADD_EFFECT'; payload: StoryActiveEffect }
  | { type: 'REMOVE_EFFECT'; payload: string | { id?: string; key?: string; name?: string } }
  | { type: 'CLEAR_EFFECTS' }
  | { type: 'SET_CAMERA_TRANSFORM'; payload: { x?: number; y?: number; scale?: number; duration?: number; ease?: string } | null }
  | { type: 'SET_BLOCKER'; payload: { a: number; r: number; g: number; b: number; duration: number; initr?: number; initg?: number; initb?: number; inita?: number; ease?: string; tweenId?: string; curtain?: { from: number; to: number; direction: number; grad?: boolean } } | null }
  | { type: 'SET_ANIM_TEXT'; payload: StoryLine | null }
  | { type: 'ADD_STICKER'; payload: StoryLine }
  | { type: 'CLEAR_STICKERS' }
  | { type: 'TOGGLE_AUTO' }
  | { type: 'SET_AUTO'; payload: boolean }
  | { type: 'SET_SKIPPING'; payload: boolean }
  | { type: 'SET_SHOW_UI'; payload: boolean }
  | { type: 'SET_BLOCKING'; payload: boolean }
  | { type: 'SET_CINEMATIC'; payload: boolean }
  | { type: 'SET_SHOW_BACK_CONFIRM'; payload: boolean }
  | { type: 'SET_SHOW_SETTINGS'; payload: boolean }
  | { type: 'SET_SHOW_LOG'; payload: boolean }
  | { type: 'SET_PREDICATE_MISMATCH'; payload: boolean }
  | { type: 'ADD_TO_HISTORY'; payload: { speaker: string | null; text: string; lineIndex: number; stateSnapshot?: string; audioSnapshot?: any } }
  | { type: 'UPDATE_SETTINGS'; payload: Partial<StoryState['settings']> }
  | { type: 'RESTORE_STATE'; payload: Omit<StoryState, 'history' | 'settings'> & { historyIndex?: number } }
  | { type: 'RESET_STATE' };

const getInitialSettings = () => {
  let initialNick = '';
  try {
    const savedDocName = localStorage.getItem('ak-doc-name');
    if (savedDocName && savedDocName !== 'NUM' && savedDocName.trim() !== '') {
      initialNick = savedDocName.trim();
    }
  } catch {}

  const defaultSettings = {
    fontSize: 100, // Percentage
    bgmVolume: 1.0,
    sfxVolume: 1.0,
    voiceVolume: 1.0,
    textSpeed: 30, // ms per character
    autoDelay: 2000, // ms delay after typing
    fontFamily: 'sans-serif',
    nickname: initialNick,
    shakeIntensity: 1.0,
    skipSpeed: 4,
  };

  try {
    const saved = localStorage.getItem('ak-story-settings');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed.nickname === '{@nickname}') {
        parsed.nickname = initialNick;
      }
      return { ...defaultSettings, ...parsed };
    }
  } catch (e) {
    console.error('Failed to load settings', e);
  }
  return defaultSettings;
};

export const initialState: StoryState = {
  lines: [],
  currentIndex: 0,
  currentBg: null,
  bgUrl: 'BLACK_FALLBACK',
  bgTween: null,
  characterSlots: {
    left: { url: null, focus: false, name: null },
    center: { url: null, focus: false, name: null },
    right: { url: null, focus: false, name: null },
  },
  currentSpeaker: null,
  currentText: '',
  isTypewriterFinished: true,
  shouldSkipTypewriter: false,
  currentDecision: null,
  currentSubtitle: null,
  activeAnimText: null,
  stickers: [],
  imageUrl: null,
  imageTween: null,
  isShaking: false,
  shakeConfig: null,
  isFlashing: { active: false, duration: 0.5 },
  cameraEffect: null,
  bgEffects: [],
  activeEffects: [],
  cameraTransform: null,
  characterCutin: null,
  blocker: null,
  isAuto: false,
  isSkipping: false,
  showUI: true,
  isBlocking: false,
  isCinematic: false,
  showBackConfirm: false,
  showSettings: false,
  showLog: false,
  predicateMismatch: false,
  dialogueKey: 0,
  history: [],
  settings: getInitialSettings(),
};

export function storyReducer(state: StoryState, action: StoryAction): StoryState {
  switch (action.type) {
    case 'RESET_STATE':
      return { 
        ...initialState, 
        settings: state.settings,
        // Make sure we keep the audio manager settings from the current state
      };
    case 'SET_LINES':
      return { ...state, lines: action.payload };
    case 'SET_INDEX':
      const safeIndex = isNaN(action.payload) ? 0 : Math.max(0, action.payload);
      return { ...state, currentIndex: safeIndex };
    case 'SET_BG':
      return { 
        ...state, 
        bgUrl: action.payload.bgUrl, 
        currentBg: action.payload.assetName,
        bgTween: action.payload.tween || null
      };
    case 'UPDATE_CHARACTER_SLOT': {
      const { slot, data } = action.payload;
      const nextSlots = { ...state.characterSlots };
      const existingSlot = nextSlots[slot];

      // If character is already in this slot and no animation, skip update to avoid re-renders.
      // Exiting slots are never skipped: the same character may walk back in right after
      // its fade-out, and skipping would leave the sprite stuck at opacity 0.
      // The face rectangle is compared as well: a refreshed character manifest may
      // carry a corrected overlay rectangle for the very same artwork.
      if (!data.animation &&
          !existingSlot?.isExiting &&
          existingSlot?.name === data.name &&
          existingSlot?.url === data.url &&
          existingSlot?.faceUrl === data.faceUrl &&
          existingSlot?.faceRect?.x === data.faceRect?.x &&
          existingSlot?.faceRect?.y === data.faceRect?.y &&
          existingSlot?.faceRect?.w === data.faceRect?.w &&
          existingSlot?.faceRect?.h === data.faceRect?.h &&
          existingSlot?.focus === data.focus) {
        return state;
      }

      // Logic for slot clearing when center is used
      if (slot === 'center' && data.url) {
        nextSlots.left = { url: null, focus: false, name: null };
        nextSlots.right = { url: null, focus: false, name: null };
      } else if ((slot === 'left' || slot === 'right') && data.url) {
        nextSlots.center = { url: null, focus: false, name: null };
      }
      
      nextSlots[slot] = data;
      return { ...state, characterSlots: nextSlots };
    }
    case 'UPDATE_CHARACTER_SLOTS': {
      const updates = action.payload;
      const nextSlots = { ...state.characterSlots };
      let hasChanges = false;

      Object.entries(updates).forEach(([slot, data]) => {
        if (data.animation ||
            nextSlots[slot]?.isExiting ||
            nextSlots[slot]?.name !== data.name ||
            nextSlots[slot]?.url !== data.url ||
            nextSlots[slot]?.faceUrl !== data.faceUrl ||
            nextSlots[slot]?.faceRect?.x !== data.faceRect?.x ||
            nextSlots[slot]?.faceRect?.y !== data.faceRect?.y ||
            nextSlots[slot]?.faceRect?.w !== data.faceRect?.w ||
            nextSlots[slot]?.faceRect?.h !== data.faceRect?.h ||
            nextSlots[slot]?.focus !== data.focus) {
          
          // Logic for slot clearing when center is used
          if (slot === 'center' && data.url) {
            nextSlots.left = { url: null, focus: false, name: null };
            nextSlots.right = { url: null, focus: false, name: null };
          } else if ((slot === 'left' || slot === 'right') && data.url) {
            nextSlots.center = { url: null, focus: false, name: null };
          }

          nextSlots[slot] = data;
          hasChanges = true;
        }
      });

      return hasChanges ? { ...state, characterSlots: nextSlots } : state;
    }
    case 'CLEAR_CHARACTER_SLOTS': {
      let targetSlot: string | undefined = undefined;
      let duration: number | undefined = undefined;
      
      if (typeof action.payload === 'string') {
        targetSlot = action.payload;
      } else if (action.payload) {
        targetSlot = action.payload.slot;
        duration = action.payload.duration;
      }

      if (duration && duration > 0) {
        const nextSlots = { ...state.characterSlots };
        const doFade = (s: string) => {
          if (nextSlots[s]?.url) {
            // Keep name/url so the fade-out is actually visible. The slot is flagged as
            // exiting so it is removed once the animation ends and never deduplicated away
            // when the same character re-enters the scene.
            nextSlots[s] = { ...nextSlots[s], isExiting: true, animation: { ...(nextSlots[s].animation || {}), aTo: 0, duration } };
          }
        };
        
        if (targetSlot) {
          doFade(targetSlot);
        } else {
          Object.keys(nextSlots).forEach(doFade);
        }
        return { ...state, characterSlots: nextSlots };
      }

      if (targetSlot) {
        return {
          ...state,
          characterSlots: {
            ...state.characterSlots,
            [targetSlot]: { url: null, focus: false, name: null },
          },
        };
      }
      return {
        ...state,
        characterSlots: {
          left: { url: null, focus: false, name: null },
          center: { url: null, focus: false, name: null },
          right: { url: null, focus: false, name: null },
        },
      };
    }
    case 'SET_FOCUS': {
      // focus в скриптах бывает числом (1/2/3 — слот) и строкой:
      // l/m/r, left/center/right, none/n, all/a. Раньше строки превращались
      // в NaN, и подсветка говорящего не включалась вообще.
      const raw = action.payload;
      const value = typeof raw === 'string' ? raw.trim().toLowerCase() : raw;
      const slotByNumber: Record<number, string> = { 1: 'left', 2: 'center', 3: 'right' };
      const slotByName: Record<string, string> = {
        l: 'left', left: 'left',
        m: 'center', c: 'center', center: 'center',
        r: 'right', right: 'right',
      };
      const occupied = (slot: string) => Boolean(state.characterSlots[slot]?.url);
      const nextSlots = { ...state.characterSlots };
      Object.keys(nextSlots).forEach((slot) => {
        let focus = false;
        if (value === 'all' || value === 'a') {
          focus = occupied(slot);
        } else if (typeof value === 'number') {
          if (Number.isFinite(value) && slotByNumber[value] === slot) {
            focus = occupied(slot);
          }
        } else if (typeof value === 'string' && slotByName[value] === slot) {
          focus = occupied(slot);
        }
        nextSlots[slot] = { ...nextSlots[slot], focus };
      });
      return { ...state, characterSlots: nextSlots };
    }
    case 'SET_DIALOGUE': {
      const nextKey = action.payload.index !== undefined ? action.payload.index : state.dialogueKey + 1;
      const isEmpty = !action.payload.text || action.payload.text.trim().length === 0;
      if (action.payload.isSubtitle) {
        return {
          ...state,
          currentSubtitle: action.payload.line || null,
          currentSpeaker: null,
          currentText: action.payload.text,
          currentIndex: action.payload.index !== undefined ? action.payload.index : state.currentIndex,
          dialogueKey: nextKey,
          isTypewriterFinished: isEmpty,
          shouldSkipTypewriter: false,
        };
      }
      return {
        ...state,
        currentSubtitle: null,
        currentSpeaker: action.payload.speaker,
        currentText: action.payload.text,
        currentIndex: action.payload.index !== undefined ? action.payload.index : state.currentIndex,
        dialogueKey: nextKey,
        isTypewriterFinished: isEmpty,
        shouldSkipTypewriter: false,
      };
    }
    case 'SET_SUBTITLE':
      return {
        ...state,
        currentSubtitle: action.payload,
        currentText: action.payload ? state.currentText : '',
      };
    case 'SET_TYPEWRITER_FINISHED':
      return { ...state, isTypewriterFinished: action.payload };
    case 'SET_SKIP_TYPEWRITER':
      return { ...state, shouldSkipTypewriter: action.payload };
    case 'SET_DECISION':
      return { ...state, currentDecision: action.payload };
    case 'SET_IMAGE':
      return { ...state, imageUrl: action.payload.url, imageTween: action.payload.tween || null };
    case 'SET_CHARACTER_CUTIN':
      return { ...state, characterCutin: action.payload };
    case 'SET_SHAKE': {
      const isShaking = action.payload.isShaking !== undefined ? action.payload.isShaking : state.isShaking;
      const shakeConfig = action.payload.config !== undefined 
        ? action.payload.config 
        : (isShaking ? state.shakeConfig : null);
      return {
        ...state,
        shakeConfig,
        isShaking
      };
    }
    case 'SET_FLASH':
      return { ...state, isFlashing: action.payload };
    case 'SET_CAMERA_EFFECT':
      return { ...state, cameraEffect: action.payload };
    case 'SET_BG_EFFECT': {
      // Новый контракт — `{ effect, clearLayer }`. Старый прямой объект/null
      // оставлен для совместимости на время параллельных правок.
      const raw = action.payload as any;
      const hasWrapper = raw !== null && typeof raw === 'object' && 'effect' in raw;
      const effect: StoryBgEffect | null = hasWrapper ? raw.effect : raw;
      const clearLayer: number | undefined = hasWrapper ? raw.clearLayer : undefined;

      if (!effect) {
        // null + layer — снять только этот слой; null без layer — все.
        if (clearLayer !== undefined) {
          return {
            ...state,
            bgEffects: state.bgEffects.filter((item) => item.layer !== clearLayer),
          };
        }
        return { ...state, bgEffects: [] };
      }

      // Непустой эффект заменяет только свой слой, остальные слои живут.
      return {
        ...state,
        bgEffects: [
          ...state.bgEffects.filter((item) => item.layer !== effect.layer),
          effect,
        ],
      };
    }
    case 'REMOVE_BG_EFFECT': {
      // Одноразовый `[bgeffect]` доиграл сам: снимаем только свой экземпляр,
      // не трогая новый эффект, который сценарий уже поставил на тот же слой.
      const removeId = action.payload.id;
      return {
        ...state,
        bgEffects: state.bgEffects.filter((item) => item.id !== removeId),
      };
    }
    case 'ADD_EFFECT': {
      // Каждый `[effect]` — независимый экземпляр: сценарии ставят несколько
      // слэшей/выстрелов одного префаба одновременно на разных координатах и
      // слоях (например, пять `$e_shot_01` подряд или три `$e_talulah_hit`
      // на одном слое). Дедупликация по имени стирала все, кроме последнего.
      return {
        ...state,
        activeEffects: [...state.activeEffects, action.payload],
      };
    }
    case 'REMOVE_EFFECT': {
      // Строкой A передаёт имя префаба (иногда это уже `key` из
      // `[finisheffect]`), объектом — явные `key`/`name`.
      const payload = action.payload;
      const normalize = (value: string) => value.replace(/^\$/, '').toLowerCase();

      if (typeof payload === 'string') {
        const key = normalize(payload);
        return {
          ...state,
          activeEffects: state.activeEffects.filter(
            (effect) =>
              normalize(effect.name) !== key &&
              (!effect.key || normalize(effect.key) !== key)
          ),
        };
      }

      if (payload.id) {
        const removeId = payload.id;
        return {
          ...state,
          activeEffects: state.activeEffects.filter((effect) => effect.id !== removeId),
        };
      }

      const name = payload.name ? normalize(payload.name) : undefined;
      const effectKey = payload.key ? normalize(payload.key) : undefined;
      return {
        ...state,
        activeEffects: state.activeEffects.filter((effect) => {
          // `key` матчим и как ключ, и как имя: у `[finisheffect]` имя
          // префаба в старых данных совпадает с ключом.
          if (
            effectKey &&
            (normalize(effect.name) === effectKey ||
              (effect.key !== undefined && normalize(effect.key) === effectKey))
          ) {
            return false;
          }
          if (name && normalize(effect.name) === name) return false;
          return true;
        }),
      };
    }
    case 'CLEAR_EFFECTS':
      return { ...state, activeEffects: [] };
    case 'SET_CAMERA_TRANSFORM':
      return {
        ...state,
        cameraTransform: action.payload ? {
          x: action.payload.x ?? state.cameraTransform?.x ?? 0,
          y: action.payload.y ?? state.cameraTransform?.y ?? 0,
          scale: action.payload.scale ?? state.cameraTransform?.scale ?? 1,
          duration: action.payload.duration,
          ease: action.payload.ease
        } : null
      };
    case 'SET_BLOCKER':
      return { ...state, blocker: action.payload };
    case 'SET_ANIM_TEXT':
      return { ...state, activeAnimText: action.payload };
    case 'ADD_STICKER': {
      let newStickers = [...state.stickers];
      
      if (action.payload.text === undefined) {
        // If text is not provided, it's a command to clear this specific sticker
        // We must only clear the one that is currently active (not already exiting)
        const existingIndex = newStickers.findLastIndex(s => s.id === action.payload.id && !s.isExiting);
        if (existingIndex >= 0) {
          newStickers[existingIndex] = { ...newStickers[existingIndex], isExiting: true, exitDuration: action.payload.duration };
        }
      } else {
        // If multi is false, mark existing stickers as exiting
        if (!action.payload.multi) {
          newStickers = newStickers.map(s => ({ ...s, isExiting: true, exitDuration: 0.5 }));
        }
        
        // If a sticker with the same id exists, replace it, otherwise add it
        const existingIndex = newStickers.findLastIndex(s => s.id === action.payload.id && !s.isExiting);
        if (existingIndex >= 0) {
          const existing = newStickers[existingIndex];
          const shouldAppend = !!(existing.text && action.payload.text && action.payload.multi);
          // В переводах иногда теряется ведущий `\n` из оригинала.
          // Не склеиваем конец предыдущей фразы с новым словом: ".Думаю" → ". Думаю".
          const appendText = action.payload.text || '';
          const needsSpace =
            shouldAppend &&
            appendText.length > 0 &&
            !/^\s/.test(appendText) &&
            !/\s$/.test(existing.text || '');
          const nextText = shouldAppend
            ? existing.text + (needsSpace ? ' ' : '') + appendText
            : (action.payload.text !== undefined ? action.payload.text : existing.text);
          
          // При `multi` последующие строки не содержат x/y/width/alignment.
          // Не затираем ими уже заданную геометрию стикера, иначе текст
          // прыгает в центр/вправо.
          const definedPayload = Object.fromEntries(
            Object.entries(action.payload).filter(([, value]) => value !== undefined)
          ) as Partial<StoryLine>;
          newStickers[existingIndex] = {
            ...existing,
            ...definedPayload,
            _instanceId: shouldAppend 
              ? existing._instanceId 
              : (nextText !== existing.text ? Date.now().toString() + Math.random().toString() : existing._instanceId),
            text: nextText
          };
        } else {
          // Если новый стикер с тем же `id` не указал геометрию
          // (x/y/width/alignment/size), наследуем её у прошлого такого же —
          // иначе он уедет в центр и наложится на остальные.
          const previousIndex = newStickers.findLastIndex(s => s.id === action.payload.id);
          const previous = previousIndex >= 0 ? newStickers[previousIndex] : undefined;
          const nextSticker: StoryLine = {
            ...action.payload,
            // Если прошлый стикер с тем же id ещё гаснет (duration=1), новый
            // должен занять его место в AnimatePresence, а не рисоваться поверх
            // старого текста. Тот же _instanceId отменяет exit и заменяет текст.
            _instanceId: previous?.isExiting
              ? previous._instanceId
              : Date.now().toString() + Math.random().toString(),
          };
          if (previous?.isExiting) {
            newStickers = newStickers.filter((s, idx) => !(idx === previousIndex && s.isExiting));
          }
          if (previous) {
            const geometryKeys = [
              'x', 'y', 'width', 'height', 'alignment', 'size', 'z', 'scale', 'color',
            ] as const;
            for (const key of geometryKeys) {
              if (nextSticker[key] === undefined && previous[key] !== undefined) {
                (nextSticker as unknown as Record<string, unknown>)[key] = previous[key];
              }
            }
          }
          newStickers.push(nextSticker);
        }
      }
      return { 
        ...state, 
        stickers: newStickers,
        shouldSkipTypewriter: action.payload.text !== undefined ? false : state.shouldSkipTypewriter,
        isTypewriterFinished: action.payload.text !== undefined ? false : state.isTypewriterFinished
      };
    }
    case 'CLEAR_STICKERS':
      return { ...state, stickers: state.stickers.map(s => ({ ...s, isExiting: true, exitDuration: 0.5 })) };
    case 'TOGGLE_AUTO':
      return { ...state, isAuto: !state.isAuto, isSkipping: false };
    case 'SET_AUTO':
      return { ...state, isAuto: action.payload, isSkipping: action.payload ? false : state.isSkipping };
    case 'SET_SKIPPING':
      return { ...state, isSkipping: action.payload, isAuto: action.payload ? false : state.isAuto };
    case 'SET_SHOW_UI':
      return { ...state, showUI: action.payload };
    case 'SET_BLOCKING':
      return { ...state, isBlocking: action.payload };
    case 'SET_CINEMATIC':
      return { ...state, isCinematic: action.payload };
    case 'SET_SHOW_BACK_CONFIRM':
      return { ...state, showBackConfirm: action.payload };
    case 'SET_SHOW_SETTINGS':
      return { ...state, showSettings: action.payload };
    case 'SET_SHOW_LOG':
      return { ...state, showLog: action.payload };
    case 'SET_PREDICATE_MISMATCH':
      return { ...state, predicateMismatch: action.payload };
    case 'ADD_TO_HISTORY':
      const { speaker, text, lineIndex, audioSnapshot } = action.payload;
      // Use structuredClone-like parsing via JSON stringify/parse to deeply copy without react refs
      const snapshot = {
        currentIndex: state.currentIndex,
        currentBg: state.currentBg,
        bgUrl: state.bgUrl,
        bgTween: state.bgTween,
        characterSlots: state.characterSlots,
        currentSpeaker: state.currentSpeaker,
        currentText: state.currentText,
        isTypewriterFinished: state.isTypewriterFinished,
        shouldSkipTypewriter: state.shouldSkipTypewriter,
        currentDecision: state.currentDecision,
        currentSubtitle: state.currentSubtitle,
        activeAnimText: state.activeAnimText,
        stickers: state.stickers,
        imageUrl: state.imageUrl,
        imageTween: state.imageTween,
        isShaking: state.isShaking,
        shakeConfig: state.shakeConfig,
        isFlashing: state.isFlashing,
        cameraEffect: state.cameraEffect,
        bgEffects: state.bgEffects,
        activeEffects: state.activeEffects,
        cameraTransform: state.cameraTransform,
        characterCutin: state.characterCutin,
        blocker: state.blocker,
        isAuto: state.isAuto,
        isSkipping: state.isSkipping,
        showUI: state.showUI,
        isBlocking: state.isBlocking,
        isCinematic: state.isCinematic,
        showBackConfirm: state.showBackConfirm,
        showSettings: state.showSettings,
        showLog: state.showLog,
        predicateMismatch: state.predicateMismatch,
        dialogueKey: state.dialogueKey
      };
      
      return { 
        ...state, 
        history: [...state.history, { 
          speaker, 
          text, 
          lineIndex, 
          audioSnapshot,
          stateSnapshot: JSON.stringify(snapshot)
        }] 
      };
    case 'RESTORE_STATE':
      return { 
        ...state, 
        ...action.payload,
        // Make sure we keep lines, history and settings from the current state!
        lines: state.lines,
        history: typeof action.payload.historyIndex === 'number' 
          ? state.history.slice(0, action.payload.historyIndex) 
          : state.history,
        settings: state.settings
      };
    case 'UPDATE_SETTINGS':
      return { ...state, settings: { ...state.settings, ...action.payload } };
    default:
      return state;
  }
}
