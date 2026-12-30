import React, { useEffect, useRef } from 'react';
import {
  FxAnimation,
  FxCurve,
  FxGradient,
  FxMaterial,
  FxMesh,
  FxNode,
  FxSystem,
  StoryFxBundle,
  loadStoryFx,
} from '../../services/story/storyFxAssets';

/**
 * Рисует игровые фоновые эффекты (`[bgeffect]`) по данным, выгруженным
 * `scripts/avgfx/export.py`.
 *
 * Координаты префаба — пиксели сцены 1280×720 с центром посередине и Y вверх,
 * а размеры/скорости частиц — в мировых юнитах: 1 юнит = 100 px (ортокамера
 * эффектов игры, 7.2 юнита в высоту).
 */

const DESIGN_W = 1280;
const DESIGN_H = 720;
const UNIT = 100;
const MAX_PARTICLES = 1400;
/** Лимиты глобальных кэшей: без вытеснения 287 эффектов копили сотни МБ. */
const MAX_TINTED = 60;
const MAX_MESH_SPRITES = 24;

type Vec3 = [number, number, number];

interface Transform {
  pos: Vec3;
  rot: number[];
  scale: Vec3;
}

interface RuntimeSystem {
  system: FxSystem;
  transform: Transform;
  texture: HTMLImageElement | HTMLCanvasElement | null;
  blend: 'add' | 'alpha';
  /** Базовое направление в экранных координатах (y вверх). */
  direction: [number, number];
  spread: number;
  /** Постоянная скорость эмиссии — для предпрогрева и грубой оценки. */
  rate: number;
  /** `rateOverDistance`: у анимированных эмиттеров это единственный источник. */
  rateDistance: number;
  accumulator: number;
  elapsed: number;
  particles: Particle[];
  max: number;
  tintAlpha: number;
  /** RGB тинта материала (`renderer.tint`), умножается на цвет частицы. */
  tint: [number, number, number];
  /** Сколько раз уже сработал каждый burst в текущем цикле `duration`. */
  burstFired: number[];
  /** Номер текущего цикла `duration`: на новом цикле счётчики сбрасываются. */
  cycle: number;
  /** Размах меша у mesh-частиц (`startSize` масштабирует его вершины). */
  meshX: number;
  meshY: number;
  /**
   * `lengthScale` у stretched billboard (`renderer.mode === 1`): частица
   * растягивается вдоль скорости на `|lengthScale| × скорость`.
   */
  stretch: number;
  /** Масштаб эмиттера при `scalingMode = 1` (Local). */
  sizeScaleX: number;
  sizeScaleY: number;
  /** `delay` модуля эмиссии: до него система молчит. */
  delay: number;
  /** Суб-эмиттеры: рождённая частица запускает частицы другой системы. */
  subEmitters: Array<{ target: RuntimeSystem; probability: number }>;
  /** Скролл текстуры (`_MainUSpeed`/`_MainVSpeed`), UV/сек. */
  scroll: [number, number];
  /** Значение `system.elapsed`, после которого система перестаёт выпускать частицы. */
  emitStopAt: number;
  pattern: CanvasPattern | null;
  /** Trail-модуль: полоса за частицей. */
  trail: {
    lifetime: number;
    minDistance: number;
    width?: FxCurve | null;
    color?: FxGradient | null;
  } | null;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

/** CRC32 пути узла — так Unity адресует кривые клипа. */
function crc32(text: string): number {
  let crc = 0xffffffff;
  for (let index = 0; index < text.length; index += 1) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ text.charCodeAt(index)) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Хэш имени свойства `_Amount` в `Animator`-клипе.
 *
 * Unity хранит в биндинге CRC имени, но со сдвинутым старшим байтом
 * (`crc32("_Amount") ^ 0xF0000000`). Раньше кривые матчились только по пути
 * узла, и из библиотеки клипов бралась чужая кривая (`_Opacity` соседнего
 * эффекта) — dissolve-маска отключалась.
 */
const AMOUNT_ATTRIBUTE = (crc32('_Amount') ^ 0xf0000000) >>> 0;
/** Альфа `_MainColor` и `_TintColor` в биндингах `m_ColorCurves` клипов Unity. */
const MAIN_COLOR_ALPHA_ATTRIBUTE = (crc32('_MainColor') ^ 0xa0000000) >>> 0;
const TINT_COLOR_ALPHA_ATTRIBUTE = (crc32('_TintColor') ^ 0x10000000) >>> 0;

function sampleKeys(keys: Array<[number, number]>, time: number, fallback: number): number {
  if (!keys.length) return fallback;
  if (time <= keys[0][0]) return keys[0][1];
  for (let index = 1; index < keys.length; index += 1) {
    if (time > keys[index][0]) continue;
    const [t0, v0] = keys[index - 1];
    const [t1, v1] = keys[index];
    const span = Math.max(1e-6, t1 - t0);
    return v0 + ((v1 - v0) * (time - t0)) / span;
  }
  return keys[keys.length - 1][1];
}

/**
 * Статичный квад `MeshRenderer` — вторая половина AVG-эффектов.
 *
 * Часть префабов (слэши, линии, вспышки, «блики» камеры) состоит не из
 * частиц, а из квадов с материалом: у них в данных нет ни одной живой
 * системы частиц, поэтому без квадов эффект был полностью пустым.
 */
interface RuntimeQuad {
  texture: HTMLImageElement | HTMLCanvasElement;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  alpha: number;
  blend: 'add' | 'alpha';
  /** Кривая `_Amount` из клипа: растворение, которое в игре анимируется. */
  amountKeys: Array<[number, number]> | null;
  /** `_Amount`, на котором запечена маска: относительно него считаем альфу. */
  amountBase: number;
  /** Кривая альфы материала (`_MainColor.a`/`_TintColor.a`) из клипа эффекта. */
  opacityKeys: Array<[number, number]> | null;
  /** Длительность клипа: после неё значение держится последним ключом. */
  stop: number;
  /** Скролл текстуры материала (`_MainUSpeed`/`_MainVSpeed`), UV/сек. */
  scroll: [number, number];
  /** Смещение центра спрайта от узла: у мешей пивот не в центре. */
  offset: [number, number];
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  /** Размер в пикселях сцены: у искр он вытянутый (startSize ≠ startSizeY). */
  sizeX: number;
  sizeY: number;
  /** Поворот в радианах (Unity: против часовой стрелки в Y-вверх). */
  rotation: number;
  /** Угловая скорость, рад/с: `rotationOverLife` интегрируется по времени. */
  omega: number;
  alpha: number;
  /** Базовый RGB частицы: `startColor × tint` (умножается на `colorOverLife`). */
  r: number;
  g: number;
  b: number;
  /** Строка атласа, если у системы несколько кадров по вертикали. */
  uvRow: number;
  /** История позиций для trail-полосы. */
  history: Array<{ x: number; y: number; age: number }>;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const random = (min: number, max: number) => min + Math.random() * (max - min);

function qmul(a: number[], b: number[]): number[] {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

function qrot(q: number[], v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  const ix = w * v[0] + y * v[2] - z * v[1];
  const iy = w * v[1] + z * v[0] - x * v[2];
  const iz = w * v[2] + x * v[1] - y * v[0];
  const iw = -x * v[0] - y * v[1] - z * v[2];
  return [
    ix * w + iw * -x + iy * -z - iz * -y,
    iy * w + iw * -y + iz * -x - ix * -z,
    iz * w + iw * -z + ix * -y - iy * -x,
  ];
}

function buildTransforms(prefabs: FxNode[]): Map<string, Transform> {
  const map = new Map<string, Transform>();
  const walk = (node: FxNode, parent: Transform, isRoot = false) => {
    // Корневой узел префаба задаёт точку привязки эффекта, а не смещение
    // относительно неё: в игре позиция берётся из `[bgeffect(x,y)]`/`[effect]`.
    // В нескольких префабах (`avg_spotlight_*`, `avg_sunlight_*`, `avg_079_ice`)
    // root.pos сохранён из сцены-заготовки — если его прибавлять, эффект
    // уезжает (у льда и ветра это сдвигало кадр вниз и обрезало его).
    const localPos = isRoot ? ([0, 0, 0] as Vec3) : ((node.pos ?? [0, 0, 0]) as Vec3);
    const localRot = node.rot ?? [0, 0, 0, 1];
    const localScale = (node.scale ?? [1, 1, 1]) as Vec3;
    const scaled: Vec3 = [
      localPos[0] * parent.scale[0],
      localPos[1] * parent.scale[1],
      localPos[2] * parent.scale[2],
    ];
    const rotated = qrot(parent.rot, scaled);
    const transform: Transform = {
      pos: [
        parent.pos[0] + rotated[0],
        parent.pos[1] + rotated[1],
        parent.pos[2] + rotated[2],
      ],
      rot: qmul(parent.rot, localRot),
      scale: [
        parent.scale[0] * localScale[0],
        parent.scale[1] * localScale[1],
        parent.scale[2] * localScale[2],
      ],
    };
    map.set(node.path, transform);
    for (const kid of node.kids ?? []) walk(kid, transform);
  };
  const root: Transform = { pos: [0, 0, 0], rot: [0, 0, 0, 1], scale: [1, 1, 1] };
  for (const node of prefabs) walk(node, root, true);
  return map;
}

/** Локальный масштаб узла: `scalingMode = Local` умножает на него размер. */
function buildLocalScales(prefabs: FxNode[]): Map<string, Vec3> {
  const map = new Map<string, Vec3>();
  const walk = (node: FxNode) => {
    map.set(node.path, (node.scale ?? [1, 1, 1]) as Vec3);
    for (const kid of node.kids ?? []) walk(kid);
  };
  for (const node of prefabs) walk(node);
  return map;
}

/**
 * Видимость узла с учётом выключенных родителей (`m_IsActive`).
 *
 * Unity-контроллер эффекта включает часть выключенных узлов сам: у
 * `avg_073_smoke_01` и `avg_079_dynameicmask` `m_IsActive = false` стоит на
 * корне, и прежняя проверка отбрасывала весь префаб. Поэтому корень считается
 * активным. У `avg_slbell_glow_01` две взаимоисключающие группы `loop`/`once`:
 * выбираем ту, что соответствует флагу лупа, а не отбрасываем обе.
 */
function buildActivity(prefabs: FxNode[], loop: boolean): Map<string, boolean> {
  const map = new Map<string, boolean>();
  const variant = loop ? 'loop' : 'once';
  const walk = (
    node: FxNode,
    parentActive: boolean,
    suppressed: boolean,
    siblings: Set<string>,
    isRoot: boolean
  ) => {
    const name = (node.name ?? '').toLowerCase();
    const isVariant =
      (name === 'loop' || name === 'once') && siblings.has('loop') && siblings.has('once');
    let active: boolean;
    if (isRoot) {
      active = true;
    } else if (isVariant) {
      active = !suppressed && parentActive && name === variant;
    } else {
      active = parentActive && node.active !== false;
    }
    map.set(node.path, active);
    const childNames = new Set(
      (node.kids ?? []).map((kid) => (kid.name ?? '').toLowerCase())
    );
    const nextSuppressed = suppressed || (isVariant && !active);
    for (const kid of node.kids ?? []) walk(kid, active, nextSuppressed, childNames, false);
  };
  const rootNames = new Set(prefabs.map((node) => (node.name ?? '').toLowerCase()));
  for (const node of prefabs) {
    // Корень префаба активен всегда: включение делает контроллер эффекта.
    walk(node, true, false, rootNames, true);
  }
  return map;
}

function walkNodes(prefabs: FxNode[]): FxNode[] {
  const list: FxNode[] = [];
  const walk = (node: FxNode) => {
    list.push(node);
    for (const kid of node.kids ?? []) walk(kid);
  };
  for (const node of prefabs) walk(node);
  return list;
}

function hermite(keys: number[][], t: number, fallback: number): number {
  if (!keys.length) return fallback;
  if (t <= keys[0][0]) return keys[0][1];
  for (let index = 1; index < keys.length; index += 1) {
    if (t > keys[index][0]) continue;
    const [t0, v0, , outSlope] = keys[index - 1];
    const [t1, v1, inSlope] = keys[index];
    const span = Math.max(1e-6, t1 - t0);
    const u = (t - t0) / span;
    const u2 = u * u;
    const u3 = u2 * u;
    return (
      (2 * u3 - 3 * u2 + 1) * v0 +
      (u3 - 2 * u2 + u) * span * (outSlope ?? 0) +
      (-2 * u3 + 3 * u2) * v1 +
      (u3 - u2) * span * (inSlope ?? 0)
    );
  }
  return keys[keys.length - 1][1];
}

/** Значение кривой в момент `t` (0..1 внутри жизни частицы). */
function sampleCurve(curve: FxCurve | null | undefined, t: number, fallback = 0): number {
  if (!curve) return fallback;
  if (curve.state >= 2) return hermite(curve.keys ?? [], t, curve.scalar);
  return curve.scalar;
}

/** Значение на старте частицы: диапазоны (state 1/3) разыгрываются случайно. */
function spawnValue(curve: FxCurve | null | undefined, fallback = 0): number {
  if (!curve) return fallback;
  if (curve.state === 1) return random(curve.min, curve.scalar);
  if (curve.state === 3) {
    const max = hermite(curve.keys ?? [], Math.random(), curve.scalar);
    const min = hermite(curve.minKeys ?? [], Math.random(), curve.min);
    return random(Math.min(min, max), Math.max(min, max));
  }
  if (curve.state === 2) return hermite(curve.keys ?? [], Math.random(), curve.scalar);
  return curve.scalar;
}

/**
 * Верхняя оценка кривой значения (без случайного розыгрыша и сентинелов Unity).
 * Учитываем `state` MinMaxCurve: при `state = 0` поле `minScalar` в Unity хранит
 * старый дефолт (часто 5.0 при реальной константе `scalar = 0.6`), и чтение его
 * растягивало жизнь искр и слэшей до 5–6 секунд после фактического исчезновения.
 */
function estimateMaxCurve(
  curve: FxCurve | null | undefined,
  fallback: number
): number {
  if (!curve) return fallback;
  const ok = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 1e5;
  const values: number[] = [];
  if (curve.state === 0) {
    if (ok(curve.scalar)) values.push(Math.abs(curve.scalar));
  } else if (curve.state === 1) {
    if (ok(curve.scalar)) values.push(Math.abs(curve.scalar));
    if (ok(curve.min)) values.push(Math.abs(curve.min));
  } else {
    const lists = curve.state === 3 ? [curve.keys, curve.minKeys] : [curve.keys];
    for (const list of lists) {
      for (const key of list ?? []) {
        if (Array.isArray(key) && ok(key[1])) values.push(Math.abs(key[1]));
      }
    }
    if (!values.length) {
      if (ok(curve.scalar)) values.push(Math.abs(curve.scalar));
      if (ok(curve.min)) values.push(Math.abs(curve.min));
    }
  }
  return values.length ? Math.max(...values) : fallback;
}

/** Контроллер затухания на корневом узле префаба (`_effectDuration`). */
function rootEffectDuration(bundle: StoryFxBundle): number {
  const root = bundle.index.prefabs?.[0];
  for (const component of root?.components ?? []) {
    const value = (component.fields as Record<string, unknown> | undefined)?._effectDuration;
    if (typeof value === 'number' && Number.isFinite(value) && value > 0 && value < 60) {
      return value;
    }
  }
  return 0;
}

/**
 * Окно реальной эмиссии системы внутри одного цикла `duration`.
 * Системы с `rate = 0` и только burst'ом в `t = 0` выпускают частицы мгновенно,
 * а не всю `duration`; системы вообще без эмиттера (`emits: false`) не должны
 * удерживать эффект на экране.
 */
function systemEmissionWindow(system: RuntimeSystem): { window: number; emits: boolean } {
  const duration = Math.max(0.1, system.system.duration || 0.1);
  const rateMax = estimateMaxCurve(system.system.rate, system.rate);
  const rateOn =
    system.rate > 0.01 ||
    system.rateDistance > 0.01 ||
    rateMax > 0.01;

  let burstOn = false;
  let lastBurst = 0;
  for (const burst of system.system.bursts ?? []) {
    if (estimateMaxCurve(burst.count, 1) <= 0.01) continue;
    const t0 = Math.max(0, burst.time || 0);
    if (t0 >= duration) continue;
    const cycles = Math.max(1, Math.floor(burst.cycles || 1));
    const interval = Math.max(0, burst.interval || 0);
    const lastT = Math.min(duration - 1e-3, t0 + (cycles - 1) * interval);
    lastBurst = Math.max(lastBurst, lastT);
    burstOn = true;
  }

  if (!rateOn && !burstOn) return { window: 0, emits: false };
  const window = Math.max(rateOn ? duration : 0, burstOn ? lastBurst : 0);
  return { window, emits: true };
}

/**
 * Настраивает окна эмиссии систем (`emitStopAt`) и возвращает срок жизни
 * одноразового показа либо `null` для бесконечного фонового слота `[bgeffect]`.
 *
 * `[bgeffect]` (`bgSlot = true`): префаб с циклическими эмиттерами (огонь, снег,
 * дым, дисторшн-поля) или чисто квадовый фон живёт, пока его не снимет сценарий.
 * Префаб только из одноразовых эмиттеров (`$eb_signalInterference`, ветер,
 * ударная волна) отыгрывает один раз и гаснет — сценарии после него часто не
 * ставят `[bgeffect]` на том же слое.
 *
 * `[effect]` (`bgSlot = false`): всегда конечный срок. В скриптах у тега `[effect]`
 * не бывает `duration`, а снимающий `[effect]` встречается 5 раз на весь корпус —
 * поэтому даже префаб с циклящимися частицами (`$e_slash_cross`, `$e_shot_01`,
 * маски) должен завершиться по таймеру и удалиться, а не висеть до конца главы.
 */
function configureLifetime(
  bundle: StoryFxBundle,
  systems: RuntimeSystem[],
  quads: RuntimeQuad[],
  bgSlot: boolean
): number | null {
  const rootDur = rootEffectDuration(bundle);
  let end = 0;
  let anyLoopingEmit = false;
  let anyNonLoopingEmit = false;

  for (const system of systems) {
    const { window, emits } = systemEmissionWindow(system);
    const lifeMax = Math.min(8, Math.max(0.05, estimateMaxCurve(system.system.life, 1)));
    if (!emits) {
      system.emitStopAt = system.delay;
      continue;
    }

    if (system.system.loop) {
      if (bgSlot) {
        anyLoopingEmit = true;
        system.emitStopAt = Infinity;
        continue;
      }
      // Циклящий эмиттер в одноразовом `[effect]`: даём ему окно показа по
      // контроллеру эффекта (не длиннее 5 с), затем прекращаем выпуск и ждём
      // недолгого догорания уже выпущенных частиц.
      const loopWindow =
        rootDur > 0 ? Math.min(rootDur, Math.max(window, 2.5), 5) : Math.min(window, 5);
      system.emitStopAt = system.delay + loopWindow;
      end = Math.max(end, system.emitStopAt + Math.min(lifeMax, 1.2));
    } else {
      anyNonLoopingEmit = true;
      system.emitStopAt = system.delay + window;
      const trailLife = system.trail ? Math.min(4, system.trail.lifetime) : 0;
      end = Math.max(end, system.emitStopAt + lifeMax + trailLife * 0.5);
    }
  }

  if (bgSlot) {
    if (anyLoopingEmit || !anyNonLoopingEmit) return null;
    if (end <= 0) end = rootDur > 0 ? rootDur : 1.5;
    return Math.min(12, Math.max(1.2, end + 0.15));
  }

  // Квады `MeshRenderer` — основной слой слэшей и масок: они должны оставаться
  // на экране до конца своего показа, а не срезаться первым кадром `isIdle`.
  // Верхняя граница — `_effectDuration` корня, если он задан на префабе.
  for (const quad of quads) {
    const rawQLife =
      quad.amountKeys || quad.opacityKeys
        ? quad.stop > 0
          ? quad.stop
          : 1.5
        : quad.stop > 0
          ? Math.min(quad.stop, 6)
          : rootDur > 0
            ? rootDur
            : 1.2;
    const qLife = rootDur > 0 ? Math.min(rawQLife, rootDur) : Math.min(rawQLife, 12);
    end = Math.max(end, qLife);
  }

  if (end <= 0) end = rootDur > 0 ? rootDur : 1.2;
  return Math.min(12, Math.max(1.0, end + 0.15));
}

function sampleStops(stops: number[][], t: number, fallback: number[]): number[] {
  if (!stops.length) return fallback;
  if (t <= stops[0][0]) return stops[0];
  for (let index = 1; index < stops.length; index += 1) {
    if (t > stops[index][0]) continue;
    const a = stops[index - 1];
    const b = stops[index];
    const span = Math.max(1e-6, b[0] - a[0]);
    const u = (t - a[0]) / span;
    const out = [...b];
    for (let channel = 1; channel < out.length; channel += 1) {
      out[channel] = (a[channel] ?? out[channel]) + ((b[channel] ?? 0) - (a[channel] ?? 0)) * u;
    }
    return out;
  }
  return stops[stops.length - 1];
}

function sampleGradient(
  gradient: FxGradient | null | undefined,
  t: number
): [number, number, number, number] {
  if (!gradient) return [1, 1, 1, 1];
  const constant = (gradient.color ?? [1, 1, 1, 1]) as number[];
  if (gradient.state <= 0 || !gradient.colors?.length) {
    return [constant[0], constant[1], constant[2], constant[3]];
  }
  const color = sampleStops(gradient.colors, t, [0, 1, 1, 1, 1]);
  let alpha = color[4] ?? constant[3];
  if (gradient.alphas?.length) {
    const stop = sampleStops(
      gradient.alphas.map((entry) => [entry[0], entry[1]]),
      t,
      [0, alpha]
    );
    alpha = stop[1] ?? alpha;
  }
  return [color[1] ?? 1, color[2] ?? 1, color[3] ?? 1, alpha];
}

function textureHint(bundle: StoryFxBundle, texture: string): string {
  return `${bundle.index.stem} ${texture}`.toLowerCase();
}

/**
 * Базовое направление в плоскости экрана и угол разброса.
 *
 * Раньше `random(-spread, spread)` разыгрывался здесь, один раз на систему, и
 * 926 систем с конусом летели одним лучом. Теперь угол разыгрывается на
 * каждую частицу в `spawnParticle`, а функция возвращает только ось.
 */
function resolveDirection(
  transform: Transform,
  shapeAngle: number,
  hint: string,
  speed: number
): { direction: [number, number]; spread: number } {
  const axis = qrot(transform.rot, [0, 0, 1]);
  const length = Math.hypot(axis[0], axis[1]);
  const spread = clamp((shapeAngle * Math.PI) / 180, 0, Math.PI);

  if (length > 0.15) {
    return { direction: [axis[0] / length, axis[1] / length], spread };
  }

  // Сначала семантика: огонь, пар, дым и блики поднимаются, снег/дождь/пыль
  // падают. `speed > 2` — только грубый fallback для систем без подсказки:
  // раньше он стоял раньше `rises`, и пламя с паром падали вниз.
  const rises = /smoke|yanwu|steam|glow|light|flame|smog|fire_|firec|firework|dust_glow/.test(
    hint
  );
  const falls = /snow|xue|rain|storm|blizzard|avalanche|ash|dust|sand|fengsha|spark/.test(hint);

  if (rises) {
    return { direction: [0, 1], spread };
  }
  if (falls) {
    return { direction: [0, -1], spread };
  }
  if (speed > 2) {
    return { direction: [0, -1], spread };
  }
  // Светлячки и искры без подсказки — во все стороны (угол на частицу).
  return { direction: [1, 0], spread: Math.PI };
}

function rotated(direction: [number, number], angle: number): [number, number] {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [
    direction[0] * cos - direction[1] * sin,
    direction[0] * sin + direction[1] * cos,
  ];
}

/** Эйлеровы углы Unity (`ShapeModule.rotation`, градусы) в кватернион. */
function eulerDegreesToQuat(rotation: number[] | null | undefined): number[] {
  if (!rotation || rotation.length < 3) return [0, 0, 0, 1];
  const [x, y, z] = rotation;
  if (!x && !y && !z) return [0, 0, 0, 1];
  const half = Math.PI / 360;
  const sx = Math.sin(x * half);
  const cx = Math.cos(x * half);
  const sy = Math.sin(y * half);
  const cy = Math.cos(y * half);
  const sz = Math.sin(z * half);
  const cz = Math.cos(z * half);
  // Unity Quaternion.Euler(x, y, z) = qy * qx * qz.
  return qmul([0, sy, 0, cy], qmul([sx, 0, 0, cx], [0, 0, sz, cz]));
}

/** Точка внутри формы эмиттера (типы Unity ParticleSystemShapeType). */
function shapeOffset(system: FxSystem, transform: Transform): Vec3 {
  const shape = system.shape;
  if (!shape) return [0, 0, 0];
  const type = shape.type ?? 5;
  const radius = Math.max(0, (shape.radius ?? 0) * UNIT);
  let local: Vec3 = [0, 0, 0];

  if (type === 5 || type === 15 || type === 16) {
    // Box / BoxShell / BoxEdge.
    if (!shape.scale) return [0, 0, 0];
    const half: Vec3 = [
      (Math.abs(shape.scale[0]) * UNIT) / 2,
      (Math.abs(shape.scale[1]) * UNIT) / 2,
      (Math.abs(shape.scale[2]) * UNIT) / 2,
    ];
    if (half.every((size) => size < 1)) return [0, 0, 0];
    local = [
      random(-half[0], half[0]),
      random(-half[1], half[1]),
      random(-half[2], half[2]),
    ];
    if (type === 15 || type === 16) {
      const axes = [0, 1, 2].filter((axis) => half[axis] > 1);
      if (axes.length) {
        const axis = axes[Math.floor(Math.random() * axes.length)];
        local[axis] = Math.random() < 0.5 ? -half[axis] : half[axis];
      }
    }
  } else if (type === 10 || type === 11) {
    // Circle / CircleEdge.
    const angle = random(0, Math.PI * 2);
    const r = type === 11 ? radius : radius * Math.sqrt(Math.random());
    local = [Math.cos(angle) * r, Math.sin(angle) * r, 0];
  } else if (type === 0 || type === 1 || type === 2 || type === 3) {
    // Sphere / Shell / Hemisphere / HemisphereShell.
    const angle = random(0, Math.PI * 2);
    const phi =
      type === 2 || type === 3 ? random(0, Math.PI / 2) : random(0, Math.PI);
    const r = type === 1 || type === 3 ? radius : radius * Math.cbrt(Math.random());
    local = [
      r * Math.sin(phi) * Math.cos(angle),
      r * Math.cos(phi),
      r * Math.sin(phi) * Math.sin(angle),
    ];
  } else if (type === 4 || type === 7 || type === 8 || type === 9) {
    // Cone / ConeShell / ConeVolume / ConeVolumeShell: основание у z = 0.
    const angle = random(0, Math.PI * 2);
    const r =
      type === 4 || type === 7 ? radius : radius * Math.sqrt(Math.random());
    local = [Math.cos(angle) * r, Math.sin(angle) * r, 0];
  } else {
    return [0, 0, 0];
  }
  // Поворот формы (`noise_01` у плёночной маски: Box [15, 0, 10] повёрнут
  // на 90° вокруг X) задаёт, вдоль какой оси раскладывается толщина бокса.
  // Без него «зерно» сыпалось одной горизонтальной полосой по центру кадра.
  const localRotation = eulerDegreesToQuat(shape.rot);
  return qrot(transform.rot, qrot(localRotation, local));
}

const tintedCache = new Map<string, HTMLCanvasElement>();

/** Стабильный числовой id текстуры для ключей кэшей (у canvas нет `src`). */
let textureSequence = 0;
const textureIds = new WeakMap<object, number>();

function textureId(source: HTMLImageElement | HTMLCanvasElement): number {
  const known = textureIds.get(source);
  if (known) return known;
  textureSequence += 1;
  textureIds.set(source, textureSequence);
  return textureSequence;
}

/** LRU-чтение: использованная запись переезжает в конец. */
function touchTinted(key: string): HTMLCanvasElement | undefined {
  const cached = tintedCache.get(key);
  if (!cached) return undefined;
  tintedCache.delete(key);
  tintedCache.set(key, cached);
  return cached;
}

/** LRU-запись: вытесняем старейшую, но canvas не обнуляем — он может быть
 * ещё нужен текущему эффекту, и ссылка на него живёт в `RuntimeQuad`. */
function storeTinted(key: string, canvas: HTMLCanvasElement): HTMLCanvasElement {
  tintedCache.set(key, canvas);
  while (tintedCache.size > MAX_TINTED) {
    const oldest = tintedCache.keys().next().value;
    if (oldest === undefined) break;
    tintedCache.delete(oldest);
  }
  return canvas;
}

/** Маска растворения материала (`_DissolveTex` + `_Amount`/`_BorderWidth`). */
interface DissolveMask {
  image: HTMLImageElement;
  amount: number;
  border: number;
}

/**
 * Тонирует текстуру цветом материала и применяет маску растворения.
 *
 * Шейдер AVG считает альфу как `saturate((dissolve.r - _Amount) / _BorderWidth)`:
 * у `avg_062_black_01` dissolve-текстура — радиальный градиент (в центре 0,
 * по краям 1) при `_Amount = 0.451`, то есть это виньетка «темнота по краям»,
 * а не сплошная пелена. Без маски чёрный квад закрывал весь кадр.
 */
function prepareTexture(
  image: HTMLImageElement,
  color: [number, number, number],
  dissolve?: DissolveMask | null
): HTMLCanvasElement | HTMLImageElement {
  const near = color.map((value) => Math.round(clamp(value, 0, 1) * 255)) as [
    number,
    number,
    number,
  ];
  const plain = near.every((value) => value > 245);
  if (plain && !dissolve) return image;
  const key = `${textureId(image)}|${near.join(',')}|${
    dissolve ? `${textureId(dissolve.image)}|${dissolve.amount}|${dissolve.border}` : ''
  }`;
  const cached = touchTinted(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return image;
  context.drawImage(image, 0, 0);

  if (!plain) {
    context.globalCompositeOperation = 'multiply';
    context.fillStyle = `rgb(${near[0]}, ${near[1]}, ${near[2]})`;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.globalCompositeOperation = 'destination-in';
    context.drawImage(image, 0, 0);
    context.globalCompositeOperation = 'source-over';
  }

  if (dissolve) {
    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = canvas.width;
    maskCanvas.height = canvas.height;
    const maskContext = maskCanvas.getContext('2d', { willReadFrequently: true });
    if (maskContext) {
      maskContext.drawImage(dissolve.image, 0, 0, canvas.width, canvas.height);
      const mask = maskContext.getImageData(0, 0, canvas.width, canvas.height).data;
      const data = context.getImageData(0, 0, canvas.width, canvas.height);
      const pixels = data.data;
      const border = Math.max(0.0001, dissolve.border);
      for (let index = 0; index < pixels.length; index += 4) {
        const value = (mask[index] / 255 - dissolve.amount) / border;
        pixels[index + 3] = Math.round(
          pixels[index + 3] * clamp(value, 0, 1)
        );
      }
      context.putImageData(data, 0, 0);
    }
  }

  return storeTinted(key, canvas);
}

/**
 * RGB-вариант готовой текстуры частицы (`colorOverLife × tint`).
 *
 * Цвет квантуем по 10 ступеням на канал: градиент пламени даёт десяток
 * вариантов, а каждый уникальный цвет — лишний canvas на 256–1024 px.
 */
function tintTexture(
  texture: HTMLImageElement | HTMLCanvasElement,
  rgb: [number, number, number]
): HTMLImageElement | HTMLCanvasElement {
  const quantized = rgb.map(
    (value) => Math.round(clamp(value, 0, 1) * 9) / 9
  ) as [number, number, number];
  const near = quantized.map((value) => Math.round(value * 255)) as [
    number,
    number,
    number,
  ];
  if (near.every((value) => value > 245)) return texture;
  const key = `p|${textureId(texture)}|${near.join(',')}`;
  const cached = touchTinted(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = texture.width;
  canvas.height = texture.height;
  const context = canvas.getContext('2d');
  if (!context) return texture;
  context.drawImage(texture, 0, 0);
  context.globalCompositeOperation = 'multiply';
  context.fillStyle = `rgb(${near[0]}, ${near[1]}, ${near[2]})`;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.globalCompositeOperation = 'destination-in';
  context.drawImage(texture, 0, 0);
  context.globalCompositeOperation = 'source-over';
  return storeTinted(key, canvas);
}

/** Материал системы с растворением, если оно включено (`_Amount > 0`). */
function dissolveMask(
  bundle: StoryFxBundle,
  materialNames: string[] | undefined
): DissolveMask | null {
  const materials = bundle.index.materials;
  if (!materials || !materialNames?.length) return null;
  for (const name of materialNames) {
    const material = materials[name];
    const floats = material?.floats;
    // Явный выключатель растворения в шейдере: текстура `_DissolveTex` в слоте
    // лежит, но шейдер её не использует.
    if (floats?._UseDissolveTex === 0 || floats?._ToggleUseDissolve === 0) continue;
    const file = material?.textures?._DissolveTex?.file;
    const amount = floats?._Amount;
    if (!file || typeof amount !== 'number' || amount <= 0.001) continue;
    const image = bundle.images.get(file);
    if (!image) continue;
    const border = floats?._BorderWidth;
    return {
      image,
      amount,
      border: typeof border === 'number' && border > 0 ? border : 1,
    };
  }
  return null;
}

/** Маска растворения конкретного материала квада. */
function dissolveMaskForMaterial(
  bundle: StoryFxBundle,
  material: FxMaterial | null | undefined
): DissolveMask | null {
  const floats = material?.floats;
  if (floats?._UseDissolveTex === 0 || floats?._ToggleUseDissolve === 0) return null;
  const file = material?.textures?._DissolveTex?.file;
  const amount = floats?._Amount;
  if (!file || typeof amount !== 'number' || amount <= 0.001) return null;
  const image = bundle.images.get(file);
  if (!image) return null;
  const border = material?.floats?._BorderWidth;
  return {
    image,
    amount,
    border: typeof border === 'number' && border > 0 ? border : 1,
  };
}

/**
 * Средняя альфа и яркость готовой текстуры (по сетке 24×24).
 *
 * Нужна, чтобы не рисовать слой, который всё равно невидим (`_Amount`
 * растворил его целиком), и чтобы не накрыть кадр сплошной заливкой:
 * у `avg_073_blink_01` есть чёрный квад на весь экран.
 */
const textureStatsCache = new WeakMap<
  HTMLImageElement | HTMLCanvasElement,
  { alpha: number; luminance: number; edge: number }
>();

function textureStats(texture: HTMLImageElement | HTMLCanvasElement): {
  alpha: number;
  luminance: number;
  /** Средняя альфа по краю: у «листов» на весь экран края непрозрачные. */
  edge: number;
} {
  // Одна и та же текстура встречается у десятков квадов: без кэша
  // `getImageData` пересчитывался на каждый квад при каждом компилировании.
  const cached = textureStatsCache.get(texture);
  if (cached) return cached;
  const size = 24;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return { alpha: 1, luminance: 0.5, edge: 1 };
  context.drawImage(texture, 0, 0, size, size);
  const data = context.getImageData(0, 0, size, size).data;
  let alpha = 0;
  let luminance = 0;
  let edge = 0;
  let edgeCount = 0;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = (y * size + x) * 4;
      const a = data[index + 3] / 255;
      alpha += a;
      luminance += ((0.299 * data[index] + 0.587 * data[index + 1] + 0.114 * data[index + 2]) / 255) * a;
      if (x === 0 || y === 0 || x === size - 1 || y === size - 1) {
        edge += a;
        edgeCount += 1;
      }
    }
  }
  const total = Math.max(1, data.length / 4);
  const result = {
    alpha: alpha / total,
    luminance: luminance / Math.max(1e-6, alpha),
    edge: edge / Math.max(1, edgeCount),
  };
  textureStatsCache.set(texture, result);
  return result;
}

const seamlessCache = new WeakMap<
  HTMLImageElement | HTMLCanvasElement,
  { h: boolean; v: boolean }
>();

/**
 * Периодичность текстуры по краям.
 *
 * Скролл UV заворачивает текстуру, поэтому «ехать» могут только бесшовные
 * тайлы (лучи `AVG_flow_19`, полосы `mask_102`). У остальных на стыке был бы
 * видимый шов, а у текстур с прозрачной рамкой — скачущий по кадру блик.
 */
function seamlessAxes(texture: HTMLImageElement | HTMLCanvasElement): {
  h: boolean;
  v: boolean;
} {
  const cached = seamlessCache.get(texture);
  if (cached) return cached;
  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const result = { h: false, v: false };
  if (context) {
    context.drawImage(texture, 0, 0, size, size);
    const data = context.getImageData(0, 0, size, size).data;
    let horizontal = 0;
    let vertical = 0;
    let borderAlpha = 0;
    for (let index = 0; index < size; index += 1) {
      const left = index * size * 4;
      const right = (index * size + size - 1) * 4;
      const top = index * 4;
      const bottom = ((size - 1) * size + index) * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        horizontal += Math.abs(data[left + channel] - data[right + channel]) / 255;
        vertical += Math.abs(data[top + channel] - data[bottom + channel]) / 255;
      }
      borderAlpha += data[left + 3] / 255 + data[right + 3] / 255;
      borderAlpha += data[top + 3] / 255 + data[bottom + 3] / 255;
    }
    const norm = size * 4;
    // Прозрачная рамка даёт «бесшовность» обманом: такой блик нельзя гонять.
    const solid = borderAlpha / (size * 4) > 0.05;
    result.h = solid && horizontal / norm < 0.06;
    result.v = solid && vertical / norm < 0.06;
  }
  seamlessCache.set(texture, result);
  return result;
}

interface MeshSprite {
  canvas: HTMLCanvasElement;
  /** Размер в дизайн-пикселях (до масштаба окна). */
  width: number;
  height: number;
  /** Центр спрайта относительно узла. */
  offset: [number, number];
}

const meshSpriteCache = new Map<string, MeshSprite | null>();

function touchMeshSprite(key: string): MeshSprite | null | undefined {
  if (!meshSpriteCache.has(key)) return undefined;
  const value = meshSpriteCache.get(key) ?? null;
  meshSpriteCache.delete(key);
  meshSpriteCache.set(key, value);
  return value;
}

function storeMeshSprite(key: string, sprite: MeshSprite | null): MeshSprite | null {
  meshSpriteCache.set(key, sprite);
  while (meshSpriteCache.size > MAX_MESH_SPRITES) {
    const oldest = meshSpriteCache.keys().next().value;
    if (oldest === undefined) break;
    meshSpriteCache.delete(oldest);
  }
  return sprite;
}

/**
 * Запекает квад по настоящей геометрии меша.
 *
 * Меш квада — не единичный прямоугольник: лучи солнца (`AVG_plane_06`) это
 * лента из 108 треугольников, кольца и конусы тоже имеют свою форму. Каждый
 * треугольник рисуется аффинным отображением UV → экран и обрезается по
 * контуру, поэтому силуэт совпадает с игрой. Результат кешируется: спрайт
 * статичен, пересобирается только при смене материала.
 */
function bakeMeshSprite(
  mesh: FxMesh,
  texture: HTMLImageElement | HTMLCanvasElement,
  scale: [number, number],
  key: string
): MeshSprite | null {
  const cached = touchMeshSprite(key);
  if (cached !== undefined) return cached;
  const verts = mesh.v ?? [];
  const uvs = mesh.uv ?? [];
  const indices = mesh.idx ?? [];
  if (verts.length < 3 || uvs.length < verts.length || indices.length < 3) {
    return storeMeshSprite(key, null);
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const point of verts) {
    minX = Math.min(minX, point[0]);
    maxX = Math.max(maxX, point[0]);
    minY = Math.min(minY, point[1]);
    maxY = Math.max(maxY, point[1]);
  }
  const spanX = Math.abs(scale[0]) || 1;
  const spanY = Math.abs(scale[1]) || 1;
  const width = Math.max(1, (maxX - minX) * spanX);
  const height = Math.max(1, (maxY - minY) * spanY);

  // Плотность спрайта: 2× дизайна, но не больше 1200 px по длинной стороне.
  const density = Math.min(2, 1200 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * density));
  canvas.height = Math.max(1, Math.round(height * density));
  const context = canvas.getContext('2d');
  if (!context) {
    return storeMeshSprite(key, null);
  }

  const textureWidth = texture.width || 1;
  const textureHeight = texture.height || 1;
  const project = (index: number): [number, number] => [
    (verts[index][0] - minX) * spanX * density,
    (maxY - verts[index][1]) * spanY * density,
  ];

  for (let index = 0; index + 2 < indices.length; index += 3) {
    const [x0, y0] = project(indices[index]);
    const [x1, y1] = project(indices[index + 1]);
    const [x2, y2] = project(indices[index + 2]);
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(area) < 1e-6) continue;

    const t0x = uvs[indices[index]][0] * textureWidth;
    const t0y = (1 - uvs[indices[index]][1]) * textureHeight;
    const t1x = uvs[indices[index + 1]][0] * textureWidth;
    const t1y = (1 - uvs[indices[index + 1]][1]) * textureHeight;
    const t2x = uvs[indices[index + 2]][0] * textureWidth;
    const t2y = (1 - uvs[indices[index + 2]][1]) * textureHeight;

    const f1x = t1x - t0x;
    const f1y = t1y - t0y;
    const f2x = t2x - t0x;
    const f2y = t2y - t0y;
    const det = f1x * f2y - f2x * f1y;
    if (Math.abs(det) < 1e-6) continue;

    const e1x = x1 - x0;
    const e1y = y1 - y0;
    const e2x = x2 - x0;
    const e2y = y2 - y0;
    const a = (e1x * f2y - e2x * f1y) / det;
    const c = (e2x * f1x - e1x * f2x) / det;
    const b = (e1y * f2y - e2y * f1y) / det;
    const d = (e2y * f1x - e1y * f2x) / det;
    const e = x0 - (a * t0x + c * t0y);
    const f = y0 - (b * t0x + d * t0y);

    // Треугольник расширяем на полпикселя: иначе между соседними
    // треугольниками проступают просветы-швы.
    const cx = (x0 + x1 + x2) / 3;
    const cy = (y0 + y1 + y2) / 3;
    const push = (x: number, y: number): [number, number] => {
      const dx = x - cx;
      const dy = y - cy;
      const length = Math.hypot(dx, dy) || 1;
      return [x + (dx / length) * 0.5, y + (dy / length) * 0.5];
    };
    const [px0, py0] = push(x0, y0);
    const [px1, py1] = push(x1, y1);
    const [px2, py2] = push(x2, y2);

    context.save();
    context.beginPath();
    context.moveTo(px0, py0);
    context.lineTo(px1, py1);
    context.lineTo(px2, py2);
    context.closePath();
    context.clip();
    context.setTransform(a, b, c, d, e, f);
    context.drawImage(texture, 0, 0);
    context.restore();
  }

  const sprite: MeshSprite = {
    canvas,
    width,
    height,
    offset: [((minX + maxX) / 2) * scale[0], ((minY + maxY) / 2) * scale[1]],
  };
  return storeMeshSprite(key, sprite);
}

/**
 * Ключ имени клипа: без регистра, разделителей и хвостов `_loop`/`_end`.
 * В `animations` лежит библиотека клипов всего пакета (у `avg_062_black_02`
 * их 47), поэтому без привязки к имени эффекта бралась чужая кривая.
 */
function clipKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[_\s-]*(loop|end|once|start)$/, '')
    .replace(/[^a-z0-9]+/g, '');
}

/**
 * Ядро имени без префикса `avg` и порядкового номера эффекта:
 * `avg_064_a_flash_of_knife_01` и `AVG_a_flash_of_knife_01` → одно ядро.
 */
function clipCore(key: string): string {
  return key.replace(/^avg/, '').replace(/^\d+/, '');
}

/**
 * Порядковый номер эффекта в имени (`avg_066_...` → 66): `avg_066` и
 * `AVG_66_...` — один и тот же эффект, а `AVG_070_daoguang_01` из библиотеки
 * чужого пакета — уже нет.
 */
function clipNumber(name: string): number | null {
  const match = /^avg[_\s-]*0*(\d+)/i.exec(name);
  return match ? Number(match[1]) : null;
}

const CLIP_END = /(?:^|[_\s-])(end|once)$/i;
const CLIP_LOOP = /(?:^|[_\s-])loop$/i;

/**
 * Клип самого эффекта, а не первый попавшийся из библиотеки.
 *
 * Приоритет: совпадение ядра имени, затем общий префикс; для пар
 * `loop`/`end` выбираем вариант по флагу лупа. Если клип эффекта в выгрузке
 * не нашёлся (в `animations` лежат только чужие клипы), возвращаем null:
 * растворение тогда статично, и маска печётся по `material._Amount`.
 */
function selectAnimation(bundle: StoryFxBundle): FxAnimation | null {
  const animations = bundle.index.animations ?? [];
  if (!animations.length) return null;

  const stemKey = clipCore(clipKey(bundle.index.stem));
  if (!stemKey) return null;
  const stemNumber = clipNumber(bundle.index.stem);
  const loop = Boolean(bundle.index.loop);

  let best: FxAnimation | null = null;
  let bestScore = 0;
  for (const animation of animations) {
    const number = clipNumber(animation.name);
    // Номер эффекта в имени должен совпадать (если он вообще есть).
    if (stemNumber !== null && number !== null && stemNumber !== number) continue;
    const core = clipCore(clipKey(animation.name));
    let score = 0;
    if (core === stemKey) score = 4;
    else if (
      core &&
      (core.startsWith(stemKey) || stemKey.startsWith(core)) &&
      Math.min(core.length, stemKey.length) >= 4
    ) {
      score = 2;
    }
    if (score > 0) {
      if (loop) {
        if (CLIP_LOOP.test(animation.name)) score += 2;
        else if (CLIP_END.test(animation.name)) score -= 1;
      } else if (CLIP_END.test(animation.name)) {
        score += 1;
      }
    }
    if (score > bestScore) {
      best = animation;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Квады `MeshRenderer`: слэши, линии, вспышки, блики.
 *
 * Размер — геометрия меша, умноженная на масштаб узла (`sunshine_01` —
 * лента `AVG_plane_06`, а не экранный прямоугольник), поворот — из мирового
 * кватерниона. Если меша в выгрузке нет, рисуем прямоугольником по масштабу.
 */
function compileQuads(bundle: StoryFxBundle): RuntimeQuad[] {
  const prefabs = bundle.index.prefabs ?? [];
  const transforms = buildTransforms(prefabs);
  const activity = buildActivity(prefabs, Boolean(bundle.index.loop));
  const quads: RuntimeQuad[] = [];
  const meshLibrary = bundle.index.meshes ?? {};

  interface QuadSource {
    transform: Transform;
    material: FxMaterial;
    image: HTMLImageElement;
    pathKey: number;
    meshName: string | null;
  }

  const sources: QuadSource[] = [];
  for (const node of walkNodes(prefabs)) {
    if (activity.get(node.path) === false) continue;
    const transform = transforms.get(node.path);
    if (!transform) continue;
    const meshName = (node.components ?? []).find(
      (component) => component.type === 'MeshFilter'
    )?.mesh ?? null;
    const relative = node.path.split('/').slice(1).join('/');
    const pathKey = crc32(relative);

    for (const component of node.components ?? []) {
      if (component.type !== 'MeshRenderer') continue;
      for (const material of component.materials ?? []) {
        const file = material?.textures?._MainTex?.file;
        if (!file) continue;
        const image = bundle.images.get(file);
        if (!image) continue;
        sources.push({ transform, material, image, pathKey, meshName });
      }
    }
  }

  // Свой клип эффекта и только его кривые `_Amount` (не из чужих клипов
  // библиотеки и не `_Opacity`). При совпадении пути берём кривую с меньшим
  // `index` — это первая материальная дорожка узла.
  const animation = selectAnimation(bundle);
  const amountCurves = new Map<number, { index: number; keys: Array<[number, number]> }>();
  const mainAlphaCurves = new Map<number, { index: number; keys: Array<[number, number]> }>();
  const tintAlphaCurves = new Map<number, { index: number; keys: Array<[number, number]> }>();
  let clipStop = 0;
  if (animation) {
    clipStop = Math.max(0, animation.stop || 0);
    for (const curve of animation.curves) {
      if (!curve.keys?.length) continue;
      const target =
        curve.attribute === AMOUNT_ATTRIBUTE
          ? amountCurves
          : curve.attribute === MAIN_COLOR_ALPHA_ATTRIBUTE
            ? mainAlphaCurves
            : curve.attribute === TINT_COLOR_ALPHA_ATTRIBUTE
              ? tintAlphaCurves
              : null;
      if (!target) continue;
      const current = target.get(curve.path);
      if (!current || curve.index < current.index) {
        target.set(curve.path, { index: curve.index, keys: curve.keys });
      }
    }
  }

  for (const { transform, material, image, pathKey, meshName } of sources) {
    // Кривая растворения и кривая альфы именно этого узла (если клип их содержит).
    const amountKeys = amountCurves.get(pathKey)?.keys ?? null;
    const opacityKeys =
      mainAlphaCurves.get(pathKey)?.keys ?? tintAlphaCurves.get(pathKey)?.keys ?? null;
    const floats = material?.floats;

    // Тинт и прозрачность квада живут в `_MainColor` (`_Color` почти
    // всегда белый): у `avg_sunshine_01` это тёплый `[.53,.50,.44]` с
    // альфой 0.116, без него луч заливал кадр белым.
    const colors = material?.colors ?? {};
    const color = (colors._MainColor ?? colors._Color ?? [1, 1, 1, 1]) as number[];
    const baseColor: [number, number, number] = [
      color[0] ?? 1,
      color[1] ?? 1,
      color[2] ?? 1,
    ];

    // Маску печём по наименьшему (максимально открытому) `_Amount` из кривой:
    // тогда в спрайте сохраняется полная форма слоя, а по кадрам его прячет
    // альфа-фактор ниже. Запекание по стартовому `_Amount` (например 0.685 у
    // маски `black_02`) навсегда вырезало ту часть узора, что должна была
    // проступать при анимации.
    const baseMask = dissolveMaskForMaterial(bundle, material);
    let bakeAmount = baseMask?.amount ?? 0;
    if (amountKeys && baseMask) {
      bakeAmount = Math.max(0, Math.min(...amountKeys.map((key) => key[1])));
    }
    let dissolve = baseMask ? { ...baseMask, amount: bakeAmount } : null;
    const dstBlend = floats?._DstBlend;
    const additive = dstBlend === 0 || dstBlend === 1;

    const makeSprite = (
      tex: HTMLImageElement | HTMLCanvasElement,
      amount: number,
      useMask: boolean
    ) =>
      meshName
        ? bakeMeshSprite(
            meshLibrary[meshName] ?? { v: [], uv: [], idx: [] },
            tex,
            [transform.scale[0], transform.scale[1]],
            `${meshName}|${material?.name ?? ''}|${textureId(tex)}|${amount}|${
              useMask ? textureId(baseMask!.image) : ''
            }|${baseColor.join(',')}|${transform.scale[0]},${transform.scale[1]}`
          )
        : null;

    let prepared = prepareTexture(image, baseColor, dissolve);
    let sprite = makeSprite(prepared, bakeAmount, Boolean(dissolve));
    let stats = textureStats(sprite?.canvas ?? prepared);

    // Если у префаба нет клипа растворения узла, а статичный `_Amount` сохранён
    // на стадии почти полного растворения (`slash` `a1` с `_Amount = 0.926`),
    // запечённая текстура пуста. Показываем квад без этой маски.
    if (dissolve && !amountKeys && stats.alpha < 0.025) {
      dissolve = null;
      bakeAmount = 0;
      prepared = prepareTexture(image, baseColor, null);
      sprite = makeSprite(prepared, bakeAmount, false);
      stats = textureStats(sprite?.canvas ?? prepared);
    }

    // Растворённый слой или сплошная заливка кадра — не рисуем.
    if (stats.alpha < 0.02) continue;
    // Маска растворения сама задаёт силуэт: эвристики «лист на весь кадр»
    // к ней не применимы, иначе `avg_062_black_02` снова отбрасывался бы.
    if (!dissolve) {
      if (
        !sprite &&
        !additive &&
        stats.alpha > 0.9 &&
        (stats.luminance < 0.12 || stats.luminance > 0.94)
      ) {
        continue;
      }
      // Непрозрачные края — «лист» на весь кадр (снег, дым): в игре он
      // маскируется другими слоями, статично даёт видимый прямоугольник.
      // У аддитивных материалов чёрный край ничего не накрывает.
      if (!sprite && !additive && stats.edge > 0.15) continue;
    }

    const axis = qrot(transform.rot, [1, 0, 0]);
    const rotation = Math.atan2(axis[1], axis[0]);

    // Скролл `_MainUSpeed/_MainVSpeed`: в игре лучи, дым и блики камеры
    // едут по UV. Маску растворения не двигаем — если она своя, текстура
    // остаётся статичной, иначе застывшая виньетка уехала бы с кадра.
    const dissolveFile = material?.textures?._DissolveTex?.file;
    const scrollable = !dissolveFile || dissolveFile === material?.textures?._MainTex?.file;
    const scroll: [number, number] = scrollable
      ? [
          typeof floats?._MainUSpeed === 'number' ? floats._MainUSpeed : 0,
          typeof floats?._MainVSpeed === 'number' ? floats._MainVSpeed : 0,
        ]
      : [0, 0];

    quads.push({
      texture: sprite?.canvas ?? prepared,
      x: transform.pos[0],
      y: transform.pos[1],
      width: sprite?.width ?? (Math.abs(transform.scale[0]) || 1),
      height: sprite?.height ?? (Math.abs(transform.scale[1]) || 1),
      rotation,
      alpha: clamp(color[3] ?? 1, 0, 1),
      blend: additive ? 'add' : 'alpha',
      amountKeys: dissolve ? amountKeys : null,
      amountBase: bakeAmount,
      opacityKeys,
      stop: clipStop,
      // Запечённый спрайт статичен: UV внутри него уже не подвинуть.
      scroll: sprite ? [0, 0] : scroll,
      offset: sprite?.offset ?? [0, 0],
    });
  }

  return quads;
}

function compileSystems(bundle: StoryFxBundle): RuntimeSystem[] {
  const transforms = buildTransforms(bundle.index.prefabs ?? []);
  const localScales = buildLocalScales(bundle.index.prefabs ?? []);
  const activity = buildActivity(bundle.index.prefabs ?? [], Boolean(bundle.index.loop));
  const systems: RuntimeSystem[] = [];

  for (const system of bundle.index.systems ?? []) {
    const renderer = system.renderer;
    // Выключенный узел не рисуется: у части префабов системы остаются в
    // дереве, но `m_IsActive = false`.
    if (activity.get(system.node) === false) continue;
    // `mode = 5` (None) — невидимые системы-эмиттеры, которые в игре
    // кормят trails/суб-эмиттеры. Рисовать их квадами нельзя.
    if (renderer?.mode === 5) continue;
    const textureName = renderer?.texture ?? null;
    const source = textureName ? bundle.images.get(textureName) ?? null : null;
    // Default-Particle — заглушка материала, а не картинка эффекта.
    if (!source || !textureName || /default-particle/i.test(textureName)) continue;

    // Базовую текстуру частицы держим белой: цвет (`startColor × tint ×
    // colorOverLife`) накладывается при отрисовке, иначе RGB градиента
    // терялся и пламя не переходило из жёлтого в красный.
    const mask = dissolveMask(bundle, renderer?.materials);
    let texture: HTMLImageElement | HTMLCanvasElement = prepareTexture(
      source,
      [1, 1, 1],
      mask
    );
    if (mask) {
      // Часть префабов сохранена с `_Amount` на стадии уже растворённого
      // материала (у `$e_lightup` `_Amount = 1`, у TV-шума выжигается до 1%
      // альфы). Статичное запекание такой маски делает частицы невидимыми
      // навсегда: оставляем маску только если она сохраняет силуэт (виньетки).
      const bakedAlpha = textureStats(texture).alpha;
      const sourceAlpha = textureStats(source).alpha;
      if (bakedAlpha < 0.025 || bakedAlpha < sourceAlpha * 0.12) {
        texture = prepareTexture(source, [1, 1, 1], null);
      }
    }

    const transform = transforms.get(system.node) ?? {
      pos: [0, 0, 0] as Vec3,
      rot: [0, 0, 0, 1],
      scale: [1, 1, 1] as Vec3,
    };
    const hint = textureHint(bundle, textureName ?? '');
    const speed = spawnValue(system.startSpeed, 0);
    const { direction, spread } = resolveDirection(
      transform,
      system.shape?.angle ?? 0,
      hint,
      speed
    );
    const tint = renderer?.tint ?? [1, 1, 1, 1];
    const rate = Math.max(
      0,
      sampleCurve(system.rate, 0, spawnValue(system.rate, 0))
    );
    // У снега/слэшей `rateOverTime` = 0, а весь поток задан `rateOverDistance`.
    // Анимации эмиттера в выгрузке нет, поэтому считаем его как поток во
    // времени: иначе такие эффекты молчат.
    const rateDistance = Math.max(
      0,
      sampleCurve(system.rateOverDistance, 0, spawnValue(system.rateOverDistance, 0))
    );
    // В режиме Mesh `startSize` — множитель вершин меша, а не размер в
    // юнитах. У маски `avg_062_black_01` меш — единичный квад, у дыма
    // `avg_071_smock_01` — вытянутая плоскость: без размаха частицы
    // выходили квадратами неверного размера.
    const span = renderer?.mode === 4 ? renderer?.meshSize : null;
    const meshX = span && span[0] > 0 ? span[0] : 1;
    const meshY = span && span[1] > 0 ? span[1] : meshX;
    // `ParticleSystemScalingMode.Local` умножает размер на масштаб самого
    // эмиттера. Маска `avg_062_black_01` увеличена на 1.17/0.85 и без этого
    // не закрывала экран — по краям оставались полосы фона. Иерархический
    // режим (0) не применяем: у AVG-контейнеров масштаб в сотни раз больше
    // экрана, и размеры выходят в миллионы пикселей.
    const local = localScales.get(system.node) ?? ([1, 1, 1] as Vec3);
    const useLocal = system.scalingMode === 1;
    const sizeScaleX = useLocal ? Math.abs(local[0]) || 1 : 1;
    const sizeScaleY = useLocal ? Math.abs(local[1]) || 1 : 1;

    // `_Opacity` материала гасит частицу целиком (у части эффектов 0.5).
    const materialOpacity = (renderer?.materials ?? []).reduce((value, name) => {
      const opacity = bundle.index.materials?.[name]?.floats?._Opacity;
      return typeof opacity === 'number' && opacity >= 0 && opacity < value ? opacity : value;
    }, 1);

    // Скролл текстуры: дым и вода в игре «ползут», а не стоят на месте.
    let scrollX = 0;
    let scrollY = 0;
    for (const name of renderer?.materials ?? []) {
      const floats = bundle.index.materials?.[name]?.floats;
      const u = floats?._MainUSpeed;
      const v = floats?._MainVSpeed;
      if (typeof u === 'number' && Math.abs(u) > 0.0001) scrollX = u;
      if (typeof v === 'number' && Math.abs(v) > 0.0001) scrollY = v;
      if (scrollX || scrollY) break;
    }

    const trailModule = system.trail;
    const trail = trailModule
      ? {
          lifetime: Math.max(0.05, sampleCurve(trailModule.lifetime, 0, 0.5)),
          minDistance: Math.max(1, (trailModule.minVertexDistance || 0.1) * UNIT),
          width: trailModule.widthOverTrail,
          color: trailModule.colorOverTrail,
        }
      : null;

    systems.push({
      system,
      transform,
      texture,
      blend: renderer?.blend === 'alpha' ? 'alpha' : 'add',
      direction,
      spread,
      rate: Number.isFinite(rate) ? rate : 0,
      rateDistance: Number.isFinite(rateDistance) ? rateDistance : 0,
      accumulator: 0,
      elapsed: 0,
      particles: [],
      max: Math.min(system.max || 600, 600),
      tintAlpha: clamp((tint[3] ?? 1) * materialOpacity, 0, 1),
      tint: [
        clamp(tint[0] ?? 1, 0, 1),
        clamp(tint[1] ?? 1, 0, 1),
        clamp(tint[2] ?? 1, 0, 1),
      ],
      burstFired: [],
      cycle: 0,
      meshX,
      meshY,
      stretch:
        renderer?.mode === 1 && Number.isFinite(renderer?.lengthScale)
          ? Math.abs(renderer?.lengthScale ?? 0)
          : 0,
      sizeScaleX,
      sizeScaleY,
      delay: Math.max(0, sampleCurve(system.delay, 0, 0)),
      scroll: [scrollX, scrollY],
      emitStopAt: Infinity,
      pattern: null,
      trail,
      subEmitters: [],
    });
  }

  // Второй проход: суб-эмиттеры ссылаются на системы по PathID.
  const byId = new Map<number, RuntimeSystem>();
  for (const runtime of systems) {
    const id = runtime.system.id ?? 0;
    if (id) byId.set(id, runtime);
  }
  for (const runtime of systems) {
    for (const emitter of runtime.system.subEmitters ?? []) {
      // 0 — Birth; столкновения и смерть в статичной сцене не воспроизвести.
      if (emitter.type !== 0) continue;
      const target = byId.get(emitter.emitter);
      if (!target || target === runtime) continue;
      runtime.subEmitters.push({
        target,
        probability: clamp(emitter.probability ?? 1, 0, 1),
      });
    }
  }

  return systems;
}

function spawnParticle(runtime: RuntimeSystem, age = 0): Particle | null {
  const { system, transform } = runtime;
  const life = Math.max(0.2, spawnValue(system.life, 1));
  if (age >= life) return null;

  const speed = Math.max(0, spawnValue(system.startSpeed, 0)) * UNIT;
  // Размер — в юнитах префаба (1 юнит = 100 px); у mesh-частиц он ещё
  // умножается на размах меша. `startSizeY` задан у вытянутых частиц
  // (искры, слэши): рисовать их квадратом — заметная ошибка.
  // Масштаб узлов префаба здесь намеренно не применяется: у AVG-эффектов
  // контейнеры (`scale`, `ab`, `cross_star_01`) увеличены в сотни раз под
  // меши, и умножение размера частицы на такой масштаб даёт миллионы
  // пикселей. Размер задан в `startSize` уже в мировых юнитах камеры.
  const size = Math.max(0.01, spawnValue(system.startSize, 1));
  const sizeY = system.startSizeY
    ? Math.max(0.01, spawnValue(system.startSizeY, 1))
    : size;
  let baseX = Math.max(0.1, size * UNIT) * runtime.meshX * runtime.sizeScaleX;
  let baseY = Math.max(0.1, sizeY * UNIT) * runtime.meshY * runtime.sizeScaleY;
  const start = sampleGradient(system.startColor, 0);

  // Spread разыгрывается на каждую частицу: раньше угол брался один раз на
  // систему, и все частицы конуса летели одним лучом.
  const baseDirection =
    runtime.spread > 0
      ? rotated(runtime.direction, random(-runtime.spread, runtime.spread))
      : runtime.direction;
  const vx = baseDirection[0] * speed;
  const vy = baseDirection[1] * speed;
  // Stretched Billboard: ширина — `startSize`, длина — скорость × lengthScale.
  // Без растяжения искры и слэши выглядят квадратами вместо полос.
  let rotation = spawnValue(system.startRotation, 0);
  if (runtime.stretch > 0) {
    // Unity's stretched billboard: длина полосы — это размер частицы,
    // умноженный на `lengthScale`, а не скорость. На скорости формула давала
    // искре 10 px полосу в 1500 px (пламя до середины кадра), а дождю и
    // спидлайнам — десятки тысяч пикселей. Сверху ограничиваем 2/3 кадра:
    // этого хватает длинным слэшам и speedline, но не даёт уйти в бесконечность.
    const length = Math.min(runtime.stretch * baseY, 480);
    if (length > baseY) {
      baseY = length;
      // Квад растягивается по локальной оси Y — разворачиваем её по скорости.
      rotation = Math.atan2(vy, vx) - Math.PI / 2;
    }
  }
  const offset = shapeOffset(system, transform);

  const uv = system.uv;
  const uvRow =
    uv && uv.rowMode === 1 ? Math.floor(Math.random() * Math.max(1, uv.tilesY)) : 0;

  return {
    x: transform.pos[0] + offset[0],
    y: transform.pos[1] + offset[1],
    vx,
    vy,
    age,
    life,
    sizeX: baseX,
    sizeY: baseY,
    rotation,
    // `rotationOverLife` — угловая скорость (рад/с), а не абсолютный угол:
    // значение берём на спавне и интегрируем по времени.
    omega: spawnValue(system.rotationOverLife, 0),
    alpha: clamp(start[3] * runtime.tintAlpha, 0, 1),
    r: clamp(start[0] * runtime.tint[0], 0, 1),
    g: clamp(start[1] * runtime.tint[1], 0, 1),
    b: clamp(start[2] * runtime.tint[2], 0, 1),
    uvRow,
    history: [],
  };
}

/** Планировщик подготовки: тяжёлые `getImageData` не должны давать hitch. */
function scheduleIdle(callback: () => void): () => void {
  const request = (
    window as unknown as {
      requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number;
    }
  ).requestIdleCallback;
  if (typeof request === 'function') {
    const id = request(callback, { timeout: 250 });
    return () => {
      (
        window as unknown as { cancelIdleCallback?: (handle: number) => void }
      ).cancelIdleCallback?.(id);
    };
  }
  const id = window.setTimeout(callback, 16);
  return () => window.clearTimeout(id);
}

export interface StoryFxCanvasProps {
  name: string;
  /** Явный срок жизни из тега (`duration`), сек. */
  duration?: number;
  /** true в слоте `[bgeffect]`: циклические префабы живут до снятия сценарием. */
  bgSlot?: boolean;
  /** Вызывается один раз, когда одноразовый эффект завершён или затих. */
  onComplete?: () => void;
}

export const StoryFxCanvas: React.FC<StoryFxCanvasProps> = ({
  name,
  duration,
  bgSlot = false,
  onComplete,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  // Колбэки и длительность держим в ref: их смена не должна перезапускать
  // дорогую загрузку и компиляцию эффекта.
  const durationRef = useRef(duration);
  durationRef.current = duration;
  const bgSlotRef = useRef(bgSlot);
  bgSlotRef.current = bgSlot;
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    let cancelled = false;
    let finished = false;
    let frame = 0;
    let started = false;
    let last = 0;
    let runtime: RuntimeSystem[] = [];
    let quads: RuntimeQuad[] = [];
    let clock = 0;
    // Автоматический срок жизни одноразового префаба (когда `duration` в теге
    // не задан). Считаем время по `clock` — игровым секундам после загрузки
    // и без учёта фоновой вкладки, чтобы медленная сеть не «съедала» показ.
    let autoLimit: number | null = null;

    // Размер и DPR кэшируются по ResizeObserver, а не читаются каждый кадр.
    let cssWidth = 0;
    let cssHeight = 0;
    let ratio = 1;

    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const context = canvas.getContext('2d');
    if (!context) return undefined;
    const ctx: CanvasRenderingContext2D = context;

    const measure = () => {
      cssWidth = canvas.clientWidth;
      cssHeight = canvas.clientHeight;
      ratio = Math.min(window.devicePixelRatio || 1, 2);
    };
    measure();
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure);
      observer.observe(canvas);
    }
    // Смена DPR (перетаскивание окна между мониторами) не меняет размер.
    window.addEventListener('resize', measure);

    const finish = () => {
      if (finished) return;
      finished = true;
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      onCompleteRef.current?.();
    };

    const step = (now: number) => {
      if (cancelled || finished) return;
      if (document.hidden) {
        last = now;
        frame = requestAnimationFrame(step);
        return;
      }
      const delta = last ? Math.min(0.05, (now - last) / 1000) : 0;
      last = now;
      update(runtime, delta);
      clock += delta;
      draw(runtime, quads, clock);

      const explicit = durationRef.current;
      const limit =
        typeof explicit === 'number' && explicit > 0 ? explicit : autoLimit;
      // `limit === null` — бесконечный фоновый слот `[bgeffect]`: его снимает
      // сценарий (размонтирование слота), а не внутренний таймер или `isIdle`.
      if (typeof limit === 'number' && limit > 0) {
        if (clock >= limit) {
          finish();
          return;
        }
        // Одноразовый эффект без живых частиц и квадов больше ничего не
        // нарисует: не жжём rAF вхолостую.
        if (isIdle()) {
          finish();
          return;
        }
      }
      frame = requestAnimationFrame(step);
    };

    const start = () => {
      if (started || cancelled || finished) return;
      started = true;
      prewarm(runtime);
      last = 0;
      frame = requestAnimationFrame(step);
    };

    function prewarm(systems: RuntimeSystem[]) {
      for (const system of systems) {
        if (!system.system.prewarm) continue;
        const life = spawnValue(system.system.life, 1);
        const count = Math.min(
          system.max,
          Math.round((system.rate + system.rateDistance) * life)
        );
        for (let index = 0; index < count; index += 1) {
          const age = Math.random() * life;
          const particle = spawnParticle(system, 0);
          if (!particle) continue;
          // Прогреваем не только возраст, но и позицию/скорость: иначе
          // первые секунды у эмиттера висело плотное пятно.
          warmParticle(particle, system, age);
          system.particles.push(particle);
        }
      }
    }

    function warmParticle(particle: Particle, system: RuntimeSystem, age: number) {
      if (age <= 0) return;
      const steps = Math.min(40, Math.max(1, Math.ceil(age / 0.05)));
      const dt = age / steps;
      for (let index = 0; index < steps; index += 1) {
        updateParticle(particle, system, dt);
      }
      particle.age = age;
    }

    function isIdle(): boolean {
      // Статичные и скроллящиеся квады видны и без частиц: раньше `isIdle()`
      // возвращал true на первом же кадре чисто-квадовых слэшей (`slash_01_l`
      // умирал за 0.06 с вместо ~1 с). Пока квады есть, ждём их `limit`.
      if (quads.length > 0) return false;
      for (const system of runtime) {
        if (system.elapsed < system.emitStopAt) return false;
      }
      if (runtime.some((system) => system.particles.length > 0)) return false;
      return true;
    }

    let cancelIdle: (() => void) | null = null;
    void loadStoryFx(name).then((loaded) => {
      if (cancelled || finished) return;
      if (!loaded) {
        finish();
        return;
      }
      // Компиляция делает `getImageData/putImageData` и растеризацию мешей:
      // у тяжёлых эффектов это давало hitch на первом кадре. Уводим её в idle.
      cancelIdle = scheduleIdle(() => {
        if (cancelled || finished) return;
        // Квады `MeshRenderer` — не только «эффекты без частиц»: у слэшей и
        // линий это основной слой, а частицы лишь добавляют искры.
        runtime = compileSystems(loaded);
        quads = compileQuads(loaded);
        autoLimit = configureLifetime(loaded, runtime, quads, bgSlotRef.current);
        if (!runtime.length && !quads.length) {
          finish();
          return;
        }
        start();
      });
    });

    function emit(system: RuntimeSystem, count: number, total: number): number {
      let guard = 0;
      while (
        count >= 1 &&
        system.particles.length < system.max &&
        total < MAX_PARTICLES &&
        guard < 60
      ) {
        count -= 1;
        const particle = spawnParticle(system);
        if (particle) {
          system.particles.push(particle);
          total += 1;
          for (const sub of system.subEmitters) {
            if (Math.random() > sub.probability) continue;
            if (sub.target.particles.length >= sub.target.max) continue;
            const child = spawnParticle(sub.target);
            if (!child) continue;
            child.x = particle.x;
            child.y = particle.y;
            sub.target.particles.push(child);
            total += 1;
          }
        }
        guard += 1;
      }
      return total;
    }

    /** Один шаг физики частицы: гравитация, velocity-модуль, поворот. */
    function updateParticle(particle: Particle, system: RuntimeSystem, delta: number) {
      particle.age += delta;
      const progress = clamp(particle.age / particle.life, 0, 1);

      // Unity: gravityModifier умножает гравитацию мира (9.81 м/с²),
      // а не «единицу» — без коэффициента падение было в 9.81 раза слабее.
      const gravity = sampleCurve(system.system.gravity, progress, 0);
      particle.vy -= gravity * 9.81 * UNIT * delta;

      const velocity = system.system.velocity;
      if (velocity?.enabled) {
        particle.x += sampleCurve(velocity.x, progress, 0) * UNIT * delta;
        particle.y += sampleCurve(velocity.y, progress, 0) * UNIT * delta;
      }

      particle.x += particle.vx * delta;
      particle.y += particle.vy * delta;
      // `rotationOverLife` — рад/с, угол интегрируется по времени.
      particle.rotation += particle.omega * delta;

      // Trail: запоминаем точки, пока частица не ушла дальше
      // `minVertexDistance`; старые отваливаются по времени жизни полосы.
      if (system.trail) {
        const previous = particle.history[particle.history.length - 1];
        const moved = previous
          ? Math.hypot(particle.x - previous.x, particle.y - previous.y)
          : Infinity;
        if (moved >= system.trail.minDistance) {
          particle.history.push({ x: particle.x, y: particle.y, age: particle.age });
        }
        const cutoff = particle.age - system.trail.lifetime;
        while (particle.history.length && particle.history[0].age < cutoff) {
          particle.history.shift();
        }
        if (particle.history.length > 64) particle.history.shift();
      }
    }

    function update(systems: RuntimeSystem[], delta: number) {
      let total = systems.reduce((count, system) => count + system.particles.length, 0);
      for (const system of systems) {
        const duration = Math.max(0.1, system.system.duration || 0.1);
        system.elapsed += delta;

        // Номер цикла `duration`: на новом цикле счётчики burst сбрасываются,
        // иначе glitch/tvnoise/вспышки срабатывали один раз и замирали.
        const cycle = Math.floor(system.elapsed / duration);
        if (cycle !== system.cycle) {
          system.cycle = cycle;
          system.burstFired = [];
        }
        const cycleTime = system.elapsed - cycle * duration;

        // `rateOverTime` — кривая по времени системы, а не константа: у части
        // эффектов она стартует с нуля и растёт. Раньше значение бралось
        // один раз в t=0, и такие системы не выпускали ни одной частицы.
        const oneShotDone =
          !system.system.loop
            ? system.elapsed > duration || system.elapsed > system.emitStopAt
            : system.elapsed > system.emitStopAt;
        const phase = oneShotDone ? 1 : cycleTime / duration;
        const rate = oneShotDone || system.elapsed < system.delay
          ? 0
          : Math.max(
              Math.max(0, sampleCurve(system.system.rate, phase, system.rate)),
              Math.max(
                0,
                sampleCurve(system.system.rateOverDistance, phase, system.rateDistance)
              )
            );
        if (rate > 0) {
          system.accumulator += rate * delta;
          const count = Math.floor(system.accumulator);
          system.accumulator -= count;
          total = emit(system, count, total);
          if (system.accumulator > 4) system.accumulator = 4;
        }

        // Bursts: `[time, count, cycles, interval]` — вспышки и взрывы.
        const bursts = system.system.bursts ?? [];
        for (let index = 0; index < bursts.length; index += 1) {
          const burst = bursts[index];
          if (oneShotDone || system.elapsed < system.delay) continue;
          const cycles = Math.max(1, burst.cycles ?? 1);
          const interval = Math.max(0.0001, burst.interval ?? 0);
          let fired = system.burstFired[index] ?? 0;
          while (fired < cycles) {
            // Время вспышки — внутри текущего цикла `duration`.
            const time = burst.time + fired * interval;
            if (cycleTime < time) break;
            fired += 1;
            const count = Math.max(0, sampleCurve(burst.count, phase, 0));
            total = emit(system, count, total);
          }
          system.burstFired[index] = fired;
        }

        const alive: Particle[] = [];
        for (const particle of system.particles) {
          updateParticle(particle, system, delta);
          if (particle.age >= particle.life) continue;
          alive.push(particle);
        }
        system.particles = alive;
      }
    }

    function draw(systems: RuntimeSystem[], layers: RuntimeQuad[], elapsed: number) {
      if (!canvas || !cssWidth || !cssHeight) return;

      const pixelWidth = Math.round(cssWidth * ratio);
      const pixelHeight = Math.round(cssHeight * ratio);
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }

      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, cssWidth, cssHeight);

      // Фон сцены растягивается как `object-cover`, поэтому эффект
      // масштабируется по большей стороне: иначе на широком/высоком окне
      // частицы выглядят мельче фона и смещаются к центру.
      const factor = Math.max(cssWidth / DESIGN_W, cssHeight / DESIGN_H);
      const centerX = cssWidth / 2;
      const centerY = cssHeight / 2;

      for (const quad of layers) {
        const width = quad.width * factor;
        const height = quad.height * factor;
        if (width < 1 || height < 1) continue;

        // Клип играет один раз: после `stop` держим последний ключ.
        const time = quad.stop > 0 ? Math.min(elapsed, quad.stop) : elapsed;
        // Кривая альфы материала (`_MainColor.a` / `_TintColor.a`) задаёт
        // появление слоя (дым, вспышки, вторая и третья волны виньеток).
        let alpha = quad.opacityKeys
          ? clamp(sampleKeys(quad.opacityKeys, time, quad.alpha), 0, 1)
          : quad.alpha;
        if (quad.amountKeys) {
          const amount = Math.max(0, sampleKeys(quad.amountKeys, time, quad.amountBase));
          // Маска запечена на наименьшем `_Amount` (`amountBase`); чем выше
          // `_Amount`, тем сильнее слой растворён относительно этого запечённого
          // состояния. Так корректно работают и «1 → 0» (раскрытие), и
          // «0.685 → 0.025» (затемнение маски).
          alpha *= clamp(
            (1 - amount) / Math.max(0.05, 1 - quad.amountBase),
            0,
            1
          );
        }
        if (alpha < 0.01) continue;

        ctx.globalCompositeOperation = quad.blend === 'add' ? 'lighter' : 'source-over';
        ctx.globalAlpha = alpha;
        ctx.save();
        ctx.translate(centerX + quad.x * factor, centerY - quad.y * factor);
        if (quad.rotation) ctx.rotate(-quad.rotation);

        // Пивот меша не в центре: спрайт смещаем в повёрнутой системе.
        const cos = Math.cos(quad.rotation);
        const sin = Math.sin(quad.rotation);
        const left = (quad.offset[0] * cos - quad.offset[1] * sin) * factor - width / 2;
        const top = -(quad.offset[0] * sin + quad.offset[1] * cos) * factor - height / 2;

        const texture = quad.texture;
        const axes = quad.scroll[0] || quad.scroll[1] ? seamlessAxes(texture) : { h: false, v: false };
        const dx = axes.h ? -(((quad.scroll[0] * elapsed) % 1) * width) : 0;
        const dy = axes.v ? -(((quad.scroll[1] * elapsed) % 1) * height) : 0;

        if (dx || dy) {
          // Скролл UV: тайл сдвигается и заворачивается по краям.
          ctx.beginPath();
          ctx.rect(left, top, width, height);
          ctx.clip();
          for (let kx = dx ? -1 : 0; kx <= (dx ? 1 : 0); kx += 1) {
            for (let ky = dy ? -1 : 0; ky <= (dy ? 1 : 0); ky += 1) {
              ctx.drawImage(
                texture,
                left + dx + kx * width,
                top + dy + ky * height,
                width,
                height
              );
            }
          }
          ctx.restore();
          continue;
        }

        ctx.drawImage(texture, left, top, width, height);
        ctx.restore();
      }

      // Скролл текстуры задаётся один раз на кадр: смещение в пикселях
      // текстуры, а не в пикселях частицы.
      for (const system of systems) {
        if (!system.scroll[0] && !system.scroll[1]) continue;
        const uv = system.system.uv;
        if (uv && uv.tilesX * uv.tilesY > 1) continue;
        if (!system.texture) continue;
        if (!system.pattern) system.pattern = ctx.createPattern(system.texture, 'repeat');
        if (!system.pattern) continue;
        const texture = system.texture as HTMLImageElement | HTMLCanvasElement;
        system.pattern.setTransform(
          new DOMMatrix().translate(
            system.scroll[0] * system.elapsed * texture.width,
            -system.scroll[1] * system.elapsed * texture.height
          )
        );
      }

      // Trail-полосы рисуем до частиц: голова должна быть поверх хвоста.
      for (const system of systems) {
        if (!system.trail || !system.texture || !system.particles.length) continue;
        ctx.globalCompositeOperation = system.blend === 'add' ? 'lighter' : 'source-over';
        for (const particle of system.particles) {
          if (particle.history.length < 2) continue;
          const trailTexture = tintTexture(system.texture, [
            particle.r,
            particle.g,
            particle.b,
          ]);
          const points = [
            ...particle.history,
            { x: particle.x, y: particle.y, age: particle.age },
          ];
          for (let index = 1; index < points.length; index += 1) {
            const from = points[index - 1];
            const to = points[index];
            const progress = index / (points.length - 1);
            // Ширина полосы задана в юнитах сцены, а не в размере частицы:
            // у искр и линий `startSize` может быть нулевым, и полоса — это
            // единственное, что видно.
            const width = Math.max(
              1,
              sampleCurve(system.trail.width, progress, 1) * UNIT * factor
            );
            const color = sampleGradient(system.trail.color, progress);
            const alpha = clamp(particle.alpha * color[3] * progress, 0, 1);
            if (alpha < 0.01) continue;
            const dx = (to.x - from.x) * factor;
            const dy = -(to.y - from.y) * factor;
            const length = Math.hypot(dx, dy) + width;
            if (length < 1) continue;
            ctx.globalAlpha = alpha;
            ctx.save();
            ctx.translate(centerX + to.x * factor, centerY - to.y * factor);
            ctx.rotate(Math.atan2(dy, dx));
            ctx.drawImage(trailTexture, -length, -width / 2, length, width);
            ctx.restore();
          }
        }
      }

      for (const system of systems) {
        if (!system.particles.length || !system.texture) continue;
        ctx.globalCompositeOperation = system.blend === 'add' ? 'lighter' : 'source-over';
        for (const particle of system.particles) {
          const progress = particle.age / particle.life;
          const color = sampleGradient(system.system.colorOverLife, progress);
          const alpha = clamp(particle.alpha * color[3], 0, 1);
          if (alpha < 0.01) continue;

          // Размер меняется по Size over Lifetime, а не фиксируется при
          // рождении; иначе дым/искры не растут и не угасают, как в игре.
          const sizeOver = system.system.sizeOverLife
            ? sampleCurve(system.system.sizeOverLife, progress, 1)
            : 1;
          const width = Math.max(1, particle.sizeX * factor * sizeOver);
          const height = Math.max(1, particle.sizeY * factor * sizeOver);
          // `rotationOverLife` уже проинтегрирован в `particle.rotation`.
          const rotation = particle.rotation;
          // RGB градиента и тинта: пламя переходит из жёлтого в красный,
          // а не только гаснет по альфе.
          const texture = tintTexture(system.texture, [
            particle.r * color[0],
            particle.g * color[1],
            particle.b * color[2],
          ]);

          ctx.globalAlpha = alpha;
          ctx.save();
          ctx.translate(
            centerX + particle.x * factor,
            centerY - particle.y * factor
          );
          // Unity вращает против часовой стрелки в системе с Y вверх,
          // у canvas Y направлен вниз — знак поворота инвертируется.
          if (rotation) ctx.rotate(-rotation);

          const uv = system.system.uv;
          if (system.pattern && !(uv && uv.tilesX * uv.tilesY > 1)) {
            // Ползущая текстура: заливка повторяющимся узором со сдвигом UV.
            ctx.fillStyle = system.pattern;
            ctx.fillRect(-width / 2, -height / 2, width, height);
            ctx.restore();
            continue;
          }
          if (uv && uv.tilesX * uv.tilesY > 1) {
            // Атлас: у светлячков 2×2, каждый кадр — один светлячок.
            const frame = sampleCurve(uv.frameOverTime, progress, 0);
            let column: number;
            let row: number;
            if (uv.animationType === 0) {
              const total = uv.tilesX * uv.tilesY;
              const index = Math.floor(frame * total) % total;
              column = index % uv.tilesX;
              row = Math.floor(index / uv.tilesX);
            } else {
              column = Math.floor(frame * uv.tilesX) % uv.tilesX;
              row = particle.uvRow % uv.tilesY;
            }
            const tileW = texture.width / uv.tilesX;
            const tileH = texture.height / uv.tilesY;
            ctx.drawImage(
              texture,
              column * tileW,
              row * tileH,
              tileW,
              tileH,
              -width / 2,
              -height / 2,
              width,
              height
            );
          } else {
            ctx.drawImage(texture, -width / 2, -height / 2, width, height);
          }
          ctx.restore();
        }
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }

    return () => {
      cancelled = true;
      finished = true;
      if (frame) cancelAnimationFrame(frame);
      cancelIdle?.();
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [name]);

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none absolute inset-0 h-full w-full"
      aria-hidden="true"
      data-story-effect="particles"
    />
  );
};
