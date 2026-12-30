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
 *
 * Рендер идёт через WebGL: шейдеры Torappu (`Additive`, `AlphaBlend`,
 * `Disturb(CustomData)`, `Ram/Disturb`, `Dissolve`) — это композиторы с
 * растворением, UV-дисторшном, скроллом и усилением цвета ×2, которые на
 * Canvas2D давали неверную картинку (чёрные маски, полосы и «решётки»).
 */

const DESIGN_W = 1280;
const DESIGN_H = 720;
const UNIT = 100;
const MAX_PARTICLES = 1400;

type Vec3 = [number, number, number];

interface Transform {
  pos: Vec3;
  rot: number[];
  scale: Vec3;
}

/** Параметры материала для шейдеров Torappu Ram / Disturb / Dissolve / Plain. */
interface FxSpec {
  /** Шейдер семейства Particles/Ram|Disturb|Dissolve (композитинг). */
  ramFamily: boolean;
  /** Аддитивное смешивание (`Blend One One`) вместо alpha-blend. */
  additive: boolean;
  opacity: number;
  amount: number;
  border: number;
  /** Цвет материала: для plain — уже с ×2 (`_TintColor`), для composite — `_MainColor`/`_TintColor`. */
  baseColor: [number, number, number, number];
  mainImage: HTMLImageElement | null;
  dissImage: HTMLImageElement | null;
  distImage: HTMLImageElement | null;
  auxImage: HTMLImageElement | null;
  mainST: [number, number, number, number];
  dissST: [number, number, number, number];
  distST: [number, number, number, number];
  auxST: [number, number, number, number];
  mainSpeed: [number, number];
  dissSpeed: [number, number];
  distSpeed: [number, number];
  mainCh: number;
  dissCh: number;
  distCh: number;
  auxCh: number;
  intensity: [number, number];
  infMain: number;
  infDiss: number;
  hasDist: boolean;
  hasDiss: boolean;
  hasRamp: boolean;
  mainWrap: [number, number];
  dissWrap: [number, number];
  distWrap: [number, number];
  auxWrap: [number, number];
}

interface RuntimeQuad {
  /** Раскрытые треугольники: [x, y, u, v, r, g, b, a] × 3 на треугольник. */
  vertices: Float32Array;
  vertexCount: number;
  blend: 'add' | 'alpha';
  spec: FxSpec;
  alphaKeys: Array<[number, number]> | null;
  amountKeys: Array<[number, number]> | null;
  stop: number;
}

interface RuntimeSystem {
  system: FxSystem;
  transform: Transform;
  blend: 'add' | 'alpha';
  spec: FxSpec;
  /** Кривые альфы материала из клипа (`_MainColor.a` / `_TintColor.a`). */
  alphaKeys: Array<[number, number]> | null;
  /** Период зацикленной кривой альфы (0 — играет один раз до конца клипа). */
  alphaLoop: number;
  /** Кривая растворения (`_Amount`) из клипа. */
  amountKeys: Array<[number, number]> | null;
  /** Длительность клипа: после неё значения держатся последним ключом. */
  stop: number;
  /** Направление в экранных координатах (y вверх). */
  direction: [number, number];
  spread: number;
  rate: number;
  rateDistance: number;
  accumulator: number;
  elapsed: number;
  particles: Particle[];
  max: number;
  burstFired: number[];
  cycle: number;
  /** Полный размах меша у mesh-частиц (startSize масштабирует его вершины). */
  meshX: number;
  meshY: number;
  /** Коэффициент `startSize` (юниты → пиксели) для billboard/mesh частиц. */
  sizeScaleX: number;
  sizeScaleY: number;
  stretch: number;
  delay: number;
  subEmitters: Array<{ target: RuntimeSystem; probability: number }>;
  trail: {
    lifetime: number;
    minDistance: number;
    ratio: number;
    width?: FxCurve | null;
    color?: FxGradient | null;
  } | null;
  emitStopAt: number;
  /** Буфер вершин частиц (переиспользуется между кадрами). */
  vertexData: Float32Array;
  trailData: Float32Array;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  sizeX: number;
  sizeY: number;
  rotation: number;
  omega: number;
  alpha: number;
  r: number;
  g: number;
  b: number;
  uvRow: number;
  history: Array<{ x: number; y: number; age: number }>;
  mix: number;
  hasTrail: boolean;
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

const AMOUNT_ATTRIBUTE = (crc32('_Amount') ^ 0xf0000000) >>> 0;
const MAIN_COLOR_ALPHA_ATTRIBUTE = (crc32('_MainColor') ^ 0xa0000000) >>> 0;
const TINT_COLOR_ALPHA_ATTRIBUTE = (crc32('_TintColor') ^ 0x10000000) >>> 0;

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

/** Матрица 3×3 из кватерниона (для компенсации наклона эмиттера). */
function qmat(q: number[]): number[] {
  const [x, y, z, w] = q;
  return [
    1 - 2 * (y * y + z * z),
    2 * (x * y - z * w),
    2 * (x * z + y * w),
    2 * (x * y + z * w),
    1 - 2 * (x * x + z * z),
    2 * (y * z - x * w),
    2 * (x * z - y * w),
    2 * (y * z + x * w),
    1 - 2 * (x * x + y * y),
  ];
}

function buildTransforms(prefabs: FxNode[]): Map<string, Transform> {
  const map = new Map<string, Transform>();
  const walk = (node: FxNode, parent: Transform, isRoot = false) => {
    // Корневой узел префаба задаёт точку привязки эффекта, а не смещение
    // относительно неё: в игре позиция берётся из `[bgeffect(x,y)]`/`[effect]`.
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
  for (const node of prefabs) walk(node, true, false, new Set(), true);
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

/**
 * `MinMaxCurve` в момент `t` (0..1) для одной частицы.
 *
 * Unity `ParticleSystemCurveMode` (в выгрузке — `state`):
 * 0 Constant, 1 Curve (`curve(t) × scalar`), 2 TwoCurves (между `minCurve` и
 * `maxCurve` по `mixRand`), 3 TwoConstants (между `min` и `scalar`).
 */
function sampleCurve(
  curve: FxCurve | null | undefined,
  t: number,
  fallback = 0,
  mixRand = 0.5
): number {
  if (!curve) return fallback;
  const r = clamp(mixRand, 0, 1);
  if (curve.state === 0) return curve.scalar;
  if (curve.state === 3) return curve.min + (curve.scalar - curve.min) * r;
  if (curve.state === 1) {
    const keys = curve.keys ?? [];
    return keys.length ? hermite(keys, t, curve.scalar || 1) * (curve.scalar || 1) : curve.scalar;
  }
  const maxKeys = curve.keys ?? [];
  const maxV = maxKeys.length
    ? hermite(maxKeys, t, curve.scalar) * curve.scalar
    : curve.scalar;
  const minKeys = curve.minKeys ?? [];
  const minV = minKeys.length
    ? hermite(minKeys, t, curve.min) * curve.scalar
    : curve.min * (maxKeys.length ? curve.scalar : 1);
  return minV + (maxV - minV) * r;
}

/** Значение кривой на старте частицы (со случайным розыгрышем). */
function spawnValue(curve: FxCurve | null | undefined, fallback = 0): number {
  if (!curve) return fallback;
  const r = Math.random();
  if (curve.state === 0) return curve.scalar;
  if (curve.state === 3) return curve.min + (curve.scalar - curve.min) * r;
  if (curve.state === 1) {
    const keys = curve.keys ?? [];
    return keys.length ? hermite(keys, r, curve.scalar || 1) * (curve.scalar || 1) : curve.scalar;
  }
  const maxKeys = curve.keys ?? [];
  const maxV = maxKeys.length
    ? hermite(maxKeys, r, curve.scalar) * curve.scalar
    : curve.scalar;
  const minKeys = curve.minKeys ?? [];
  const minV = minKeys.length
    ? hermite(minKeys, r, curve.min) * curve.scalar
    : curve.min * (maxKeys.length ? curve.scalar : 1);
  return minV + (maxV - minV) * Math.random();
}

/** Верхняя оценка кривой значения (без случайного розыгрыша и сентинелов Unity). */
function estimateMaxCurve(
  curve: FxCurve | null | undefined,
  fallback: number
): number {
  if (!curve) return fallback;
  const ok = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 1e5;
  const values: number[] = [];
  const scalar = ok(curve.scalar) ? Math.abs(curve.scalar) : 1;
  if (curve.state === 0) {
    if (ok(curve.scalar)) values.push(Math.abs(curve.scalar));
  } else if (curve.state === 3) {
    if (ok(curve.scalar)) values.push(Math.abs(curve.scalar));
    if (ok(curve.min)) values.push(Math.abs(curve.min));
  } else {
    const lists = curve.state === 2 ? [curve.keys, curve.minKeys] : [curve.keys];
    for (const list of lists) {
      for (const key of list ?? []) {
        if (Array.isArray(key) && ok(key[1])) values.push(Math.abs(key[1] * scalar));
      }
    }
    if (!values.length && ok(curve.scalar)) values.push(Math.abs(curve.scalar));
  }
  return values.length ? Math.max(...values) : fallback;
}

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
  t: number,
  mixRand = 0.5
): [number, number, number, number] {
  if (!gradient) return [1, 1, 1, 1];
  const fallbackColor = (gradient.color ?? [1, 1, 1, 1]) as number[];
  const pair = (cols?: number[][], alphas?: number[][], at = 0.5): [number, number, number, number] => {
    if (!cols?.length) {
      return [
        fallbackColor[0] ?? 1,
        fallbackColor[1] ?? 1,
        fallbackColor[2] ?? 1,
        fallbackColor[3] ?? 1,
      ];
    }
    const c = sampleStops(cols, at, [0, 1, 1, 1, 1]);
    let a = c[4] ?? fallbackColor[3] ?? 1;
    if (alphas?.length) {
      const stop = sampleStops(
        alphas.map((entry) => [entry[0], entry[1]]),
        at,
        [0, a]
      );
      a = stop[1] ?? a;
    }
    return [c[1] ?? 1, c[2] ?? 1, c[3] ?? 1, a];
  };
  if (gradient.state <= 0) {
    const c = gradient.color ?? [1, 1, 1, 1];
    return [c[0] ?? 1, c[1] ?? 1, c[2] ?? 1, c[3] ?? 1];
  }
  if (gradient.state === 1) return pair(gradient.colors, gradient.alphas, t);
  if (gradient.state === 2) {
    const lo = gradient.minColor ?? fallbackColor;
    const hi = gradient.color ?? [1, 1, 1, 1];
    return [0, 1, 2, 3].map(
      (i) => (lo[i] ?? 1) + ((hi[i] ?? 1) - (lo[i] ?? 1)) * mixRand
    ) as [number, number, number, number];
  }
  if (gradient.state === 4) return pair(gradient.colors, gradient.alphas, mixRand);
  const lo = pair(gradient.minColors ?? gradient.colors, gradient.minAlphas ?? gradient.alphas, t);
  const hi = pair(gradient.colors, gradient.alphas, t);
  return [0, 1, 2, 3].map((i) => lo[i] + (hi[i] - lo[i]) * mixRand) as [
    number,
    number,
    number,
    number,
  ];
}

function textureHint(bundle: StoryFxBundle, texture: string): string {
  return `${bundle.index.stem} ${texture}`.toLowerCase();
}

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
  const rises = /smoke|yanwu|steam|glow|light|flame|smog|fire_|firec|firework|dust_glow/.test(hint);
  const falls = /snow|xue|rain|storm|blizzard|avalanche|ash|dust|sand|fengsha|spark/.test(hint);
  if (rises) return { direction: [0, 1], spread };
  if (falls) return { direction: [0, -1], spread };
  if (speed > 2) return { direction: [0, -1], spread };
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
    const angle = random(0, Math.PI * 2);
    const r = type === 11 ? radius : radius * Math.sqrt(Math.random());
    local = [Math.cos(angle) * r, Math.sin(angle) * r, 0];
  } else if (type === 0 || type === 1 || type === 2 || type === 3) {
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
    const angle = random(0, Math.PI * 2);
    const r = type === 4 || type === 7 ? radius : radius * Math.sqrt(Math.random());
    local = [Math.cos(angle) * r, Math.sin(angle) * r, 0];
  } else {
    return [0, 0, 0];
  }
  const localRotation = eulerDegreesToQuat(shape.rot);
  return qrot(transform.rot, qrot(localRotation, local));
}

// -- клипы и материалы --------------------------------------------------------

function clipKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[_\s-]*(loop|end|once|start)$/, '')
    .replace(/[^a-z0-9]+/g, '');
}

function clipCore(key: string): string {
  return key.replace(/^avg/, '').replace(/^\d+/, '');
}

function clipNumber(name: string): number | null {
  const match = /^avg[_\s-]*0*(\d+)/i.exec(name);
  return match ? Number(match[1]) : null;
}

const CLIP_END = /(?:^|[_\s-])(end|once)$/i;
/** Клип снятия эффекта (`*_end`, `*_end_animation`): на старте не играет. */
const CLIP_FADE_OUT = /(?:^|[_\s-])end(?:[_\s-]*animation)?$/i;
const CLIP_LOOP = /(?:^|[_\s-])loop$/i;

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
        else if (CLIP_FADE_OUT.test(animation.name)) score -= 1;
      } else if (CLIP_FADE_OUT.test(animation.name)) {
        // `*_end` / `*_end_animation` — клип снятия эффекта, а не появления.
        // При наличии обычного клипа он выбираться не должен.
        score -= 1;
      }
    }
    if (score > bestScore) {
      best = animation;
      bestScore = score;
    }
  }
  return best;
}

interface ClipCurves {
  alpha: Map<number, Array<[number, number]>>;
  amount: Map<number, Array<[number, number]>>;
  stop: number;
  /** Выбранный клип — снятие эффекта (`*_end`, `*_end_animation`). */
  fadeOut: boolean;
}

function collectClipCurves(bundle: StoryFxBundle): ClipCurves {
  const alpha = new Map<number, Array<[number, number]>>();
  const amount = new Map<number, Array<[number, number]>>();
  const animation = selectAnimation(bundle);
  if (!animation) return { alpha, amount, stop: 0, fadeOut: false };
  for (const curve of animation.curves) {
    if (!curve.keys?.length) continue;
    if (curve.attribute === AMOUNT_ATTRIBUTE) {
      if (!amount.has(curve.path)) amount.set(curve.path, curve.keys);
    } else if (
      curve.attribute === MAIN_COLOR_ALPHA_ATTRIBUTE ||
      curve.attribute === TINT_COLOR_ALPHA_ATTRIBUTE
    ) {
      const existing = alpha.get(curve.path);
      // `_MainColor.a` приоритетнее `_TintColor.a` для одного узла.
      if (!existing || curve.attribute === MAIN_COLOR_ALPHA_ATTRIBUTE) {
        alpha.set(curve.path, curve.keys);
      }
    }
  }
  return {
    alpha,
    amount,
    stop: Math.max(0, animation.stop || 0),
    fadeOut: CLIP_FADE_OUT.test(animation.name),
  };
}

function materialShader(material: FxMaterial | null | undefined): string {
  return (material?.shader ?? '').toLowerCase();
}

function isRamFamily(material: FxMaterial | null | undefined): boolean {
  const shader = materialShader(material);
  return /\/ram\/|\/disturb\/|\/dissolve\/|ram\/disturb|disturb\(customdata\)|dissolve\s+(add|ab)/.test(
    shader
  );
}

function isAdditiveMaterial(material: FxMaterial | null | undefined): boolean {
  const shader = materialShader(material);
  if (!shader) return material?.blend !== 'alpha';
  if (/alphablend|alpha\s*blended|dissolve\s+ab\b|dissolve\/dissolve\s+ab/.test(shader)) return false;
  if (/additive|dissolve\s+add\b/.test(shader)) return true;
  const dst = material?.floats?._DstBlend;
  if (dst === 1 || dst === 0) return true;
  if (dst === 2 || dst === 5 || dst === 10) return false;
  return material?.blend !== 'alpha';
}

function materialColorFor(material: FxMaterial, plainTint: boolean): [number, number, number, number] {
  const colors = material.colors ?? {};
  let color: number[] | undefined;
  if (plainTint) {
    color = colors._TintColor ?? colors._Color;
  } else {
    color = colors._MainColor ?? colors._TintColor ?? colors._Color;
  }
  const r = color?.[0] ?? 1;
  const g = color?.[1] ?? 1;
  const b = color?.[2] ?? 1;
  const a = color?.[3] ?? 1;
  // Legacy particle shaders (Additive / AlphaBlend) вычисляют `2 × _TintColor`.
  const mul = plainTint ? 2 : 1;
  return [r * mul, g * mul, b * mul, a * mul];
}

function texST(material: FxMaterial, slot: string): [number, number, number, number] {
  const entry = material.textures?.[slot];
  const scale = entry?.scale ?? [1, 1];
  const offset = entry?.offset ?? [0, 0];
  return [scale[0] ?? 1, scale[1] ?? 1, offset[0] ?? 0, offset[1] ?? 0];
}

function texWrap(material: FxMaterial, slot: string): [number, number] {
  const wrap = material.wrap?.[slot];
  if (Array.isArray(wrap)) return [wrap[0] ?? 0, wrap[1] ?? 0];
  return [0, 0];
}

function buildSpec(bundle: StoryFxBundle, material: FxMaterial): FxSpec {
  const shader = materialShader(material);
  const floats = material.floats ?? {};
  const ramFamily = isRamFamily(material);
  const additive = isAdditiveMaterial(material);
  const baseColor = materialColorFor(material, !ramFamily);
  const fileOf = (slot: string): string | null => material.textures?.[slot]?.file ?? null;
  const imageOf = (slot: string): HTMLImageElement | null => {
    const file = fileOf(slot);
    return file ? bundle.images.get(file) ?? null : null;
  };
  const mainImage = imageOf('_MainTex');
  const dissImage = imageOf('_DissolveTex');
  const distImage = imageOf('_DisturbTex');
  const auxImage = imageOf('_RamTex');
  const hasDiss = Boolean(dissImage);
  const hasDist = Boolean(distImage);
  const hasRamp = /ram\//.test(shader) && Boolean(auxImage);
  const num = (key: string, fallback = 0): number => {
    const value = floats[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  };
  const mainSpeed: [number, number] = [num('_MainUSpeed'), num('_MainVSpeed')];
  const dissSpeed: [number, number] = [num('_DissolveUSpeed'), num('_DissolveVSpeed')];
  const distSpeed: [number, number] = [num('_DisturbUSpeed'), num('_DisturbVSpeed')];
  return {
    ramFamily,
    additive,
    opacity: num('_Opacity', 1),
    amount: num('_Amount', 0),
    border: Math.max(0.0001, num('_BorderWidth', 1)),
    baseColor,
    mainImage,
    dissImage,
    distImage,
    auxImage,
    mainST: texST(material, '_MainTex'),
    dissST: texST(material, '_DissolveTex'),
    distST: texST(material, '_DisturbTex'),
    auxST: texST(material, '_RamTex'),
    mainSpeed,
    dissSpeed,
    distSpeed,
    mainCh: num('_MainTexChannel', 0),
    dissCh: num('_DissolvTexChannel', num('_DissolveTexChannel', 0)),
    distCh: num('_DisturbTexChannel', 0),
    auxCh: 0,
    intensity: [num('_IntensityU'), num('_IntensityV')],
    infMain: num('_DisturbInfluenceMainUV', 1),
    infDiss: num('_DisturbInfluenceDissolveUV', 0),
    hasDist,
    hasDiss,
    hasRamp,
    mainWrap: texWrap(material, '_MainTex'),
    dissWrap: texWrap(material, '_DissolveTex'),
    distWrap: texWrap(material, '_DisturbTex'),
    auxWrap: texWrap(material, '_RamTex'),
  };
}

// -- время жизни --------------------------------------------------------------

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

function systemEmissionWindow(system: RuntimeSystem): { window: number; emits: boolean } {
  const duration = Math.max(0.1, system.system.duration || 0.1);
  const rateMax = estimateMaxCurve(system.system.rate, system.rate);
  const rateOn = system.rate > 0.01 || system.rateDistance > 0.01 || rateMax > 0.01;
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
      const loopWindow = rootDur > 0 ? Math.min(rootDur, Math.max(window, 2.5), 5) : Math.min(window, 5);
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
  for (const quad of quads) {
    const rawQLife =
      quad.amountKeys || quad.alphaKeys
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

// -- компиляция ---------------------------------------------------------------

function compileQuads(bundle: StoryFxBundle): RuntimeQuad[] {
  const prefabs = bundle.index.prefabs ?? [];
  const transforms = buildTransforms(prefabs);
  const activity = buildActivity(prefabs, Boolean(bundle.index.loop));
  const curves = collectClipCurves(bundle);
  const meshes = bundle.index.meshes ?? {};
  const quads: RuntimeQuad[] = [];

  for (const node of walkNodes(prefabs)) {
    if (activity.get(node.path) === false) continue;
    const transform = transforms.get(node.path);
    if (!transform) continue;
    const meshName = (node.components ?? []).find((component) => component.type === 'MeshFilter')
      ?.mesh;
    const mesh: FxMesh | null = meshName ? meshes[meshName] ?? null : null;
    const renderer = (node.components ?? []).find((component) => component.type === 'MeshRenderer');
    if (!renderer || renderer.enabled === false) continue;
    if (!mesh || !mesh.v?.length || !mesh.uv?.length || !mesh.idx?.length) continue;
    const relative = node.path.split('/').slice(1).join('/');
    const pathKey = crc32(relative);
    const alphaKeys = curves.alpha.get(pathKey) ?? null;
    const amountKeys = curves.amount.get(pathKey) ?? null;

    // Мировые вершины меша в системе координат сцены (px, Y вверх).
    const world: Array<[number, number]> = mesh.v.map((v) => {
      const local: Vec3 = [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0];
      const scaled: Vec3 = [
        local[0] * transform.scale[0],
        local[1] * transform.scale[1],
        local[2] * transform.scale[2],
      ];
      const r = qrot(transform.rot, scaled);
      return [transform.pos[0] + r[0], transform.pos[1] + r[1]];
    });

    for (const material of renderer.materials ?? []) {
      if (!material) continue;
      const spec = buildSpec(bundle, material);
      if (!spec.mainImage && !spec.ramFamily) continue;
      // Треугольники с UV и вершинным цветом (у мешей AVG цвет несёт маску альфы).
      const expanded: number[] = [];
      const idx = mesh.idx;
      for (let i = 0; i + 2 < idx.length; i += 3) {
        for (let k = 0; k < 3; k += 1) {
          const vi = idx[i + k];
          const pos = world[vi];
          if (!pos) continue;
          const uv = mesh.uv[vi] ?? [0, 0];
          const col = mesh.col?.[vi] ?? [1, 1, 1, 1];
          expanded.push(pos[0], pos[1], uv[0] ?? 0, uv[1] ?? 0, col[0], col[1], col[2], col[3]);
        }
      }
      if (expanded.length < 24) continue;
      quads.push({
        vertices: new Float32Array(expanded),
        vertexCount: expanded.length / 8,
        blend: spec.additive ? 'add' : 'alpha',
        spec,
        alphaKeys,
        amountKeys,
        stop: curves.stop,
      });
    }
  }
  return quads;
}

function compileSystems(bundle: StoryFxBundle): RuntimeSystem[] {
  const prefabs = bundle.index.prefabs ?? [];
  const transforms = buildTransforms(prefabs);
  const activity = buildActivity(prefabs, Boolean(bundle.index.loop));
  const curves = collectClipCurves(bundle);
  // Клип снятия (`*_end`, `*_end_animation`) не применяется к частицам на старте:
  // иначе они сразу начинают с финальной альфы (обычно 0) и эффект пуст.
  const systemAlphaCurves = curves.fadeOut ? new Map<number, Array<[number, number]>>() : curves.alpha;
  const systems: RuntimeSystem[] = [];

  for (const system of bundle.index.systems ?? []) {
    const renderer = system.renderer;
    if (activity.get(system.node) === false) continue;
    if (renderer?.mode === 5) continue;
    const textureName = renderer?.texture ?? null;
    if (!textureName || /default-particle/i.test(textureName)) continue;
    const source = bundle.images.get(textureName) ?? null;

    let material: FxMaterial | null = null;
    for (const name of renderer?.materials ?? []) {
      const found = bundle.index.materials?.[name];
      if (found) {
        material = found;
        break;
      }
    }
    if (!material || !source) continue;
    const spec = buildSpec(bundle, material);
    // У композитных шейдеров (Disturb/Ram/Dissolve) `_MainTex` может
    // отсутствовать — тогда шейдер берёт белую текстуру по умолчанию.
    // Подменять её `_DissolveTex`/`_DisturbTex` из renderer.texture нельзя:
    // тёмная маска растворения превращала частицы в чёрные квадраты.
    if (!spec.ramFamily) {
      if (!spec.mainImage) spec.mainImage = source;
      if (!spec.mainImage) continue;
    }

    const transform = transforms.get(system.node) ?? {
      pos: [0, 0, 0] as Vec3,
      rot: [0, 0, 0, 1],
      scale: [1, 1, 1] as Vec3,
    };
    const hint = textureHint(bundle, textureName);
    const speed = spawnValue(system.startSpeed, 0);
    const { direction, spread } = resolveDirection(transform, system.shape?.angle ?? 0, hint, speed);
    const rate = Math.max(0, sampleCurve(system.rate, 0, spawnValue(system.rate, 0)));
    const rateDistance = Math.max(
      0,
      sampleCurve(system.rateOverDistance, 0, spawnValue(system.rateOverDistance, 0))
    );

    // `scalingMode`: 0 Hierarchy — размер × масштаб трансформа; 1 Local — ×100.
    // Наклонённый эмиттер (alignScale) компенсируется проекцией осей поворота.
    // Проекция локальных осей эмиттера на плоскость экрана: у наклонённого
    // в 3D эмиттера (снег `avg_079_ice`, осколки `glass`) квадрат частицы
    // виден сплюснутым. В Local-режиме (`scalingMode = 1`) размер — это
    // `startSize × 100 × scale`, умноженный на проекцию; в Hierarchy размер
    // уже задан мировым масштабом узла (как в выгрузке PRTS).
    const mat = qmat(transform.rot);
    const projX = Math.max(0.05, Math.hypot(mat[0], mat[3]));
    const projY = Math.max(0.05, Math.hypot(mat[1], mat[4]));
    const localScale = system.scalingMode === 1;
    const unitScale = localScale ? UNIT : 1;
    const sizeScaleX = localScale
      ? (Math.abs(transform.scale[0]) || 1) * unitScale * projX
      : ((Math.abs(transform.scale[0]) || 1) * unitScale) / projX;
    const sizeScaleY = localScale
      ? (Math.abs(transform.scale[1]) || 1) * unitScale * projY
      : ((Math.abs(transform.scale[1]) || 1) * unitScale) / projY;

    const span = renderer?.mode === 4 ? renderer?.meshSize : null;
    const meshX = span && span[0] > 0 ? span[0] : 1;
    const meshY = span && span[1] > 0 ? span[1] : meshX;

    const relative = system.node.split('/').slice(1).join('/');
    const pathKey = crc32(relative);
    const alphaKeys = systemAlphaCurves.get(pathKey) ?? null;
    const amountKeys = curves.amount.get(pathKey) ?? null;
    // У цикличного префаба кривая, гаснущая в ноль (например, `avg_072_speech`),
    // — повторяющийся цикл: без `%` эффект пропадал бы после первого прохода.
    const alphaLoop =
      alphaKeys && bundle.index.loop && curves.stop > 0 && alphaKeys[alphaKeys.length - 1][1] < 0.01
        ? curves.stop
        : 0;

    const trailModule = system.trail;
    const trail = trailModule
      ? {
          lifetime: Math.max(0.05, sampleCurve(trailModule.lifetime, 0, 0.5)),
          minDistance: Math.max(1, (trailModule.minVertexDistance || 0.1) * UNIT),
          ratio: clamp(trailModule.ratio ?? 1, 0, 1),
          width: trailModule.widthOverTrail,
          color: trailModule.colorOverTrail,
        }
      : null;

    systems.push({
      system,
      transform,
      blend: spec.additive ? 'add' : 'alpha',
      spec,
      alphaKeys,
      alphaLoop,
      amountKeys,
      stop: curves.stop,
      direction,
      spread,
      rate,
      rateDistance,
      accumulator: 0,
      elapsed: 0,
      particles: [],
      max: Math.min(system.max || 600, 600),
      burstFired: [],
      cycle: 0,
      meshX,
      meshY,
      sizeScaleX,
      sizeScaleY,
      stretch:
        renderer?.mode === 1 && Number.isFinite(renderer?.lengthScale)
          ? Math.abs(renderer?.lengthScale ?? 0)
          : 0,
      delay: Math.max(0, sampleCurve(system.delay, 0, 0)),
      subEmitters: [],
      trail,
      emitStopAt: Infinity,
      vertexData: new Float32Array(0),
      trailData: new Float32Array(0),
    });
  }

  // Суб-эмиттеры ссылаются на системы по PathID.
  const byId = new Map<number, RuntimeSystem>();
  for (const runtime of systems) {
    const id = runtime.system.id ?? 0;
    if (id) byId.set(id, runtime);
  }
  for (const runtime of systems) {
    for (const emitter of runtime.system.subEmitters ?? []) {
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
  const life = Math.max(0.05, spawnValue(system.life, 1));
  if (age >= life) return null;
  const mix = Math.random();
  const speed = Math.max(0, spawnValue(system.startSpeed, 0)) * UNIT;
  const rawSize = Math.max(0.01, spawnValue(system.startSize, 1));
  const rawSizeY = system.startSizeY ? Math.max(0.01, spawnValue(system.startSizeY, 1)) : rawSize;
  let baseX = Math.max(0.1, rawSize * runtime.sizeScaleX) * runtime.meshX;
  let baseY = Math.max(0.1, rawSizeY * runtime.sizeScaleY) * runtime.meshY;
  const start = sampleGradient(system.startColor, 0, mix);

  const baseDirection =
    runtime.spread > 0
      ? rotated(runtime.direction, random(-runtime.spread, runtime.spread))
      : runtime.direction;
  const vx = baseDirection[0] * speed;
  const vy = baseDirection[1] * speed;
  let rotation = spawnValue(system.startRotation, 0);
  if (runtime.stretch > 0) {
    const length = Math.min(runtime.stretch * baseY, 480);
    if (length > baseY) {
      baseY = length;
      rotation = Math.atan2(vy, vx) - Math.PI / 2;
    }
  }
  const offset = shapeOffset(system, transform);
  const uv = system.uv;
  const uvRow = uv && uv.rowMode === 1 ? Math.floor(Math.random() * Math.max(1, uv.tilesY)) : 0;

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
    omega: spawnValue(system.rotationOverLife, 0),
    alpha: clamp(start[3], 0, 1),
    r: clamp(start[0], 0, 1),
    g: clamp(start[1], 0, 1),
    b: clamp(start[2], 0, 1),
    uvRow,
    history: [],
    mix,
    hasTrail: runtime.trail ? Math.random() < runtime.trail.ratio : false,
  };
}

// -- WebGL --------------------------------------------------------------------

const VERT_PLAIN = `
attribute vec2 aPos;
attribute vec2 aUV;
attribute vec4 aColor;
uniform vec2 uProj;
uniform vec2 uOffset;
uniform vec4 uST;
uniform vec2 uOff;
varying vec2 vUV;
varying vec4 vColor;
void main() {
  gl_Position = vec4(aPos.x * uProj.x + uOffset.x, aPos.y * uProj.y + uOffset.y, 0.0, 1.0);
  vUV = aUV * uST.xy + uST.zw + uOff;
  vColor = aColor;
}
`;

const FRAG_PLAIN = `
precision mediump float;
varying vec2 vUV;
varying vec4 vColor;
uniform sampler2D uMain;
uniform vec4 uColor;
uniform float uMainCh;
uniform float uAdditive;
vec4 pick4(vec4 t, float ch) {
  if (ch < 0.5) return t;
  if (ch < 1.5) return vec4(t.r);
  if (ch < 2.5) return vec4(t.g);
  if (ch < 3.5) return vec4(t.b);
  return vec4(t.a);
}
void main() {
  vec4 t = texture2D(uMain, vec2(vUV.x, 1.0 - vUV.y));
  vec4 c = pick4(t, uMainCh) * uColor * vColor;
  float a = clamp(c.a, 0.0, 1.0);
  vec3 rgb = clamp(c.rgb, 0.0, 1.0) * a;
  if (uAdditive > 0.5) {
    gl_FragColor = vec4(rgb, max(rgb.r, max(rgb.g, rgb.b)));
  } else {
    gl_FragColor = vec4(rgb, a);
  }
}
`;

const VERT_COMPOSITE = `
attribute vec2 aPos;
attribute vec2 aUV;
attribute vec4 aColor;
uniform vec2 uProj;
uniform vec2 uOffset;
uniform vec4 uMainST;
uniform vec4 uDissST;
uniform vec4 uDistST;
uniform vec4 uAuxST;
uniform vec2 uMainOff;
uniform vec2 uDissOff;
uniform vec2 uDistOff;
varying vec2 vMain;
varying vec2 vDiss;
varying vec2 vDist;
varying vec2 vAux;
varying vec4 vColor;
void main() {
  gl_Position = vec4(aPos.x * uProj.x + uOffset.x, aPos.y * uProj.y + uOffset.y, 0.0, 1.0);
  vMain = aUV * uMainST.xy + uMainST.zw + uMainOff;
  vDiss = aUV * uDissST.xy + uDissST.zw + uDissOff;
  vDist = aUV * uDistST.xy + uDistST.zw + uDistOff;
  vAux = aUV * uAuxST.xy + uAuxST.zw;
  vColor = aColor;
}
`;

const FRAG_COMPOSITE = `
precision mediump float;
varying vec2 vMain;
varying vec2 vDiss;
varying vec2 vDist;
varying vec2 vAux;
varying vec4 vColor;
uniform sampler2D uMain;
uniform sampler2D uDiss;
uniform sampler2D uDist;
uniform sampler2D uAux;
uniform vec4 uColor;
uniform vec4 uAB;
uniform vec4 uInt;
uniform vec4 uFlags1;
uniform vec4 uFlags2;
float scalarCh(vec4 t, float ch) {
  if (ch >= 1.5 && ch < 2.5) return t.g;
  if (ch >= 2.5 && ch < 3.5) return t.b;
  if (ch >= 3.5) return t.a;
  return t.r;
}
vec4 pick4(vec4 t, float ch) {
  if (ch < 0.5) return t;
  if (ch < 1.5) return vec4(t.r);
  if (ch < 2.5) return vec4(t.g);
  if (ch < 3.5) return vec4(t.b);
  return vec4(t.a);
}
void main() {
  float d = 0.0;
  if (uFlags1.x > 0.5) {
    d = scalarCh(texture2D(uDist, vec2(vDist.x, 1.0 - vDist.y)), uFlags2.y);
  }
  vec2 off = uInt.xy * d;
  vec2 mUV = off * uInt.z + vMain;
  vec2 dUV = off * uInt.w + vDiss;
  vec4 mainT = pick4(texture2D(uMain, vec2(mUV.x, 1.0 - mUV.y)), uFlags1.w);
  vec4 c = mainT * uColor * vColor;
  if (uFlags1.z > 0.5) {
    vec4 ramp = texture2D(uAux, vec2(vAux.x, 1.0 - vAux.y));
    c *= pick4(ramp, uFlags2.z);
  }
  float mask = 1.0;
  if (uFlags1.y > 0.5) {
    float dv = scalarCh(texture2D(uDiss, vec2(dUV.x, 1.0 - dUV.y)), uFlags2.x);
    float amount = uAB.x;
    float border = max(uAB.y, 0.0001);
    float sw = amount < 0.5 ? 1.0 : 0.0;
    mask = clamp((border * sw + dv - amount) / border, 0.0, 1.0);
  }
  c.rgb *= 2.0;
  float a = clamp(mask * c.a * uAB.z, 0.0, 1.0);
  vec3 rgb = clamp(c.rgb, 0.0, 1.0) * a;
  if (uFlags2.w > 0.5) {
    gl_FragColor = vec4(rgb, max(rgb.r, max(rgb.g, rgb.b)));
  } else {
    gl_FragColor = vec4(rgb, a);
  }
}
`;

interface GlProgram {
  program: WebGLProgram;
  attribs: { pos: number; uv: number; color: number };
  uniforms: Record<string, WebGLUniformLocation | null>;
}

function compileProgram(gl: WebGLRenderingContext, vert: string, frag: string): GlProgram {
  const compile = (type: number, source: string): WebGLShader => {
    const shader = gl.createShader(type);
    if (!shader) throw new Error('shader create failed');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(`shader compile failed: ${log}`);
    }
    return shader;
  };
  const vs = compile(gl.VERTEX_SHADER, vert);
  const fs = compile(gl.FRAGMENT_SHADER, frag);
  const program = gl.createProgram();
  if (!program) throw new Error('program create failed');
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`program link failed: ${log}`);
  }
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
  const uniforms: Record<string, WebGLUniformLocation | null> = {};
  for (let i = 0; i < count; i += 1) {
    const info = gl.getActiveUniform(program, i);
    if (!info) continue;
    uniforms[info.name] = gl.getUniformLocation(program, info.name);
  }
  return {
    program,
    attribs: {
      pos: gl.getAttribLocation(program, 'aPos'),
      uv: gl.getAttribLocation(program, 'aUV'),
      color: gl.getAttribLocation(program, 'aColor'),
    },
    uniforms,
  };
}

function isPowerOfTwo(value: number): boolean {
  return value > 0 && (value & (value - 1)) === 0;
}

interface GlTexture {
  texture: WebGLTexture;
  width: number;
  height: number;
}

function scrollOffset(speed: [number, number], time: number): [number, number] {
  const u = speed[0] ? time * speed[0] : 0;
  const v = speed[1] ? time * speed[1] : 0;
  return [u - Math.floor(u), v - Math.floor(v)];
}

function scaledColor(
  spec: FxSpec,
  alphaKeys: Array<[number, number]> | null,
  time: number,
  opacity: number,
  alphaLoop = 0
): [number, number, number, number] {
  const base = spec.baseColor;
  const sampleTime = alphaLoop > 0 ? time % alphaLoop : time;
  let alpha: number;
  if (spec.ramFamily) {
    alpha = alphaKeys ? sampleKeys(alphaKeys, sampleTime, base[3]) : base[3];
  } else {
    alpha = base[3] * (alphaKeys ? sampleKeys(alphaKeys, sampleTime, 1) : 1);
  }
  return [base[0], base[1], base[2], clamp(alpha * opacity, 0, 4)];
}

function effectiveAmount(spec: FxSpec, amountKeys: Array<[number, number]> | null, time: number): number {
  const value = amountKeys ? sampleKeys(amountKeys, time, spec.amount) : spec.amount;
  return Math.max(0, Math.min(4, value));
}

class FxGlRenderer {
  readonly gl: WebGLRenderingContext;
  private plain: GlProgram;
  private composite: GlProgram;
  private textures = new Map<HTMLImageElement, Map<string, GlTexture>>();
  private white: WebGLTexture;
  private black: WebGLTexture;
  private dynamicBuffer: WebGLBuffer;
  private trailBuffer: WebGLBuffer;
  private quadBuffers = new Map<RuntimeQuad, { buffer: WebGLBuffer; count: number }>();
  private proj: [number, number, number, number] = [0, 0, 0, 0];

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
    });
    if (!gl) throw new Error('WebGL context unavailable');
    this.gl = gl;
    this.plain = compileProgram(gl, VERT_PLAIN, FRAG_PLAIN);
    this.composite = compileProgram(gl, VERT_COMPOSITE, FRAG_COMPOSITE);
    this.dynamicBuffer = gl.createBuffer() as WebGLBuffer;
    this.trailBuffer = gl.createBuffer() as WebGLBuffer;
    this.white = this.makeSolid(255, 255, 255, 255);
    this.black = this.makeSolid(0, 0, 0, 255);
  }

  beginFrame(
    pixelWidth: number,
    pixelHeight: number,
    projX: number,
    projY: number,
    offsetX: number,
    offsetY: number
  ): void {
    const gl = this.gl;
    gl.viewport(0, 0, pixelWidth, pixelHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    this.proj = [projX, projY, offsetX * projX, offsetY * projY];
  }

  private useProjection(prog: GlProgram): void {
    const gl = this.gl;
    gl.uniform2f(prog.uniforms.uProj ?? null, this.proj[0], this.proj[1]);
    gl.uniform2f(prog.uniforms.uOffset ?? null, this.proj[2], this.proj[3]);
  }

  private makeSolid(r: number, g: number, b: number, a: number): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture() as WebGLTexture;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([r, g, b, a])
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  private wrapMode(value: number, pot: boolean): number {
    const gl = this.gl;
    if (!pot) return gl.CLAMP_TO_EDGE;
    if (value === 1) return gl.CLAMP_TO_EDGE;
    if (value === 2) return gl.MIRRORED_REPEAT;
    return gl.REPEAT;
  }

  textureOf(image: HTMLImageElement | null, wrap: [number, number]): GlTexture | null {
    if (!image) return null;
    const gl = this.gl;
    const key = `${wrap[0]}|${wrap[1]}`;
    let map = this.textures.get(image);
    if (!map) {
      map = new Map();
      this.textures.set(image, map);
    }
    const cached = map.get(key);
    if (cached) return cached;
    const width = image.naturalWidth || image.width || 1;
    const height = image.naturalHeight || image.height || 1;
    const pot = isPowerOfTwo(width) && isPowerOfTwo(height);
    const tex = gl.createTexture();
    if (!tex) return null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    } catch {
      gl.deleteTexture(tex);
      return null;
    }
    const wrapS = this.wrapMode(wrap[0], pot);
    const wrapT = this.wrapMode(wrap[1], pot);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapS);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const entry = { texture: tex, width, height };
    map.set(key, entry);
    return entry;
  }

  private bindTexture(unit: number, image: HTMLImageElement | null, wrap: [number, number], fallback: WebGLTexture): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    const entry = this.textureOf(image, wrap);
    gl.bindTexture(gl.TEXTURE_2D, entry ? entry.texture : fallback);
  }

  private bindAttributes(target: GlProgram): void {
    const gl = this.gl;
    const stride = 8 * 4;
    gl.enableVertexAttribArray(target.attribs.pos);
    gl.vertexAttribPointer(target.attribs.pos, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(target.attribs.uv);
    gl.vertexAttribPointer(target.attribs.uv, 2, gl.FLOAT, false, stride, 8);
    gl.enableVertexAttribArray(target.attribs.color);
    gl.vertexAttribPointer(target.attribs.color, 4, gl.FLOAT, false, stride, 16);
  }

  private disableAttributes(target: GlProgram): void {
    const gl = this.gl;
    gl.disableVertexAttribArray(target.attribs.pos);
    gl.disableVertexAttribArray(target.attribs.uv);
    gl.disableVertexAttribArray(target.attribs.color);
  }

  private setPlainUniforms(
    prog: GlProgram,
    spec: FxSpec,
    color: [number, number, number, number],
    additive: boolean,
    elapsed: number,
    useWhite = false
  ): void {
    const gl = this.gl;
    gl.uniform1i(prog.uniforms.uMain ?? null, 0);
    this.bindTexture(0, useWhite ? null : spec.mainImage, useWhite ? [0, 0] : spec.mainWrap, this.white);
    gl.uniform4f(
      prog.uniforms.uST ?? null,
      useWhite ? 1 : spec.mainST[0],
      useWhite ? 1 : spec.mainST[1],
      useWhite ? 0 : spec.mainST[2],
      useWhite ? 0 : spec.mainST[3]
    );
    const off = useWhite ? [0, 0] : scrollOffset(spec.mainSpeed, elapsed);
    gl.uniform2f(prog.uniforms.uOff ?? null, off[0], off[1]);
    gl.uniform4f(prog.uniforms.uColor ?? null, color[0], color[1], color[2], color[3]);
    gl.uniform1f(prog.uniforms.uMainCh ?? null, useWhite ? 0 : spec.mainCh);
    gl.uniform1f(prog.uniforms.uAdditive ?? null, additive ? 1 : 0);
  }

  private setCompositeUniforms(
    prog: GlProgram,
    spec: FxSpec,
    color: [number, number, number, number],
    amount: number,
    additive: boolean,
    elapsed: number
  ): void {
    const gl = this.gl;
    gl.uniform1i(prog.uniforms.uMain ?? null, 0);
    gl.uniform1i(prog.uniforms.uDiss ?? null, 1);
    gl.uniform1i(prog.uniforms.uDist ?? null, 2);
    gl.uniform1i(prog.uniforms.uAux ?? null, 3);
    this.bindTexture(0, spec.mainImage, spec.mainWrap, this.white);
    this.bindTexture(1, spec.dissImage, spec.dissWrap, this.white);
    this.bindTexture(2, spec.distImage, spec.distWrap, this.black);
    this.bindTexture(3, spec.auxImage, spec.auxWrap, this.white);
    gl.uniform4f(prog.uniforms.uMainST ?? null, spec.mainST[0], spec.mainST[1], spec.mainST[2], spec.mainST[3]);
    gl.uniform4f(prog.uniforms.uDissST ?? null, spec.dissST[0], spec.dissST[1], spec.dissST[2], spec.dissST[3]);
    gl.uniform4f(prog.uniforms.uDistST ?? null, spec.distST[0], spec.distST[1], spec.distST[2], spec.distST[3]);
    gl.uniform4f(prog.uniforms.uAuxST ?? null, spec.auxST[0], spec.auxST[1], spec.auxST[2], spec.auxST[3]);
    const mo = scrollOffset(spec.mainSpeed, elapsed);
    const doff = scrollOffset(spec.dissSpeed, elapsed);
    const xo = scrollOffset(spec.distSpeed, elapsed);
    gl.uniform2f(prog.uniforms.uMainOff ?? null, mo[0], mo[1]);
    gl.uniform2f(prog.uniforms.uDissOff ?? null, doff[0], doff[1]);
    gl.uniform2f(prog.uniforms.uDistOff ?? null, xo[0], xo[1]);
    gl.uniform4f(prog.uniforms.uColor ?? null, color[0], color[1], color[2], color[3]);
    gl.uniform4f(prog.uniforms.uAB ?? null, amount, spec.border, spec.opacity, 0);
    gl.uniform4f(prog.uniforms.uInt ?? null, spec.intensity[0], spec.intensity[1], spec.infMain, spec.infDiss);
    gl.uniform4f(prog.uniforms.uFlags1 ?? null, spec.hasDist ? 1 : 0, spec.hasDiss ? 1 : 0, spec.hasRamp ? 1 : 0, spec.mainCh);
    gl.uniform4f(prog.uniforms.uFlags2 ?? null, spec.dissCh, spec.distCh, spec.auxCh, additive ? 1 : 0);
  }

  drawQuads(quads: RuntimeQuad[], elapsed: number): void {
    const gl = this.gl;
    for (const quad of quads) {
      let entry = this.quadBuffers.get(quad);
      if (!entry) {
        const buffer = gl.createBuffer();
        if (!buffer) continue;
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, quad.vertices, gl.STATIC_DRAW);
        entry = { buffer, count: quad.vertexCount };
        this.quadBuffers.set(quad, entry);
      }
      const time = quad.stop > 0 ? Math.min(elapsed, quad.stop) : elapsed;
      const color = scaledColor(
        quad.spec,
        quad.alphaKeys,
        time,
        quad.spec.ramFamily ? 1 : quad.spec.opacity
      );
      if (color[3] <= 0.0005) continue;
      const amount = effectiveAmount(quad.spec, quad.amountKeys, time);
      gl.bindBuffer(gl.ARRAY_BUFFER, entry.buffer);
      if (quad.spec.ramFamily) {
        const prog = this.composite;
        gl.useProgram(prog.program);
        this.useProjection(prog);
        this.bindAttributes(prog);
        this.setCompositeUniforms(
          prog,
          quad.spec,
          color,
          amount,
          quad.blend === 'add',
          elapsed
        );
        gl.blendFunc(gl.ONE, quad.blend === 'add' ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
        gl.drawArrays(gl.TRIANGLES, 0, entry.count);
        this.disableAttributes(prog);
      } else {
        const prog = this.plain;
        gl.useProgram(prog.program);
        this.useProjection(prog);
        this.bindAttributes(prog);
        this.setPlainUniforms(prog, quad.spec, color, quad.blend === 'add', elapsed);
        gl.blendFunc(gl.ONE, quad.blend === 'add' ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
        gl.drawArrays(gl.TRIANGLES, 0, entry.count);
        this.disableAttributes(prog);
      }
    }
  }

  drawSystems(systems: RuntimeSystem[], elapsed: number): void {
    const gl = this.gl;
    for (const sys of systems) {
      if (!sys.particles.length) continue;
      const time = sys.stop > 0 ? Math.min(elapsed, sys.stop) : elapsed;
      const color = scaledColor(
        sys.spec,
        sys.alphaKeys,
        time,
        sys.spec.ramFamily ? 1 : sys.spec.opacity,
        sys.alphaLoop
      );
      const amount = effectiveAmount(sys.spec, sys.amountKeys, time);
      const counts = buildSystemGeometry(sys, time);
      if (counts.particleCount > 0 && color[3] > 0.0005) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.dynamicBuffer);
        gl.bufferData(
          gl.ARRAY_BUFFER,
          sys.vertexData.subarray(0, counts.particleCount * 8),
          gl.DYNAMIC_DRAW
        );
        if (sys.spec.ramFamily) {
          const prog = this.composite;
          gl.useProgram(prog.program);
          this.useProjection(prog);
          this.bindAttributes(prog);
          this.setCompositeUniforms(prog, sys.spec, color, amount, sys.blend === 'add', elapsed);
          gl.blendFunc(gl.ONE, sys.blend === 'add' ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
          gl.drawArrays(gl.TRIANGLES, 0, counts.particleCount);
          this.disableAttributes(prog);
        } else {
          const prog = this.plain;
          gl.useProgram(prog.program);
          this.useProjection(prog);
          this.bindAttributes(prog);
          this.setPlainUniforms(prog, sys.spec, color, sys.blend === 'add', elapsed);
          gl.blendFunc(gl.ONE, sys.blend === 'add' ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
          gl.drawArrays(gl.TRIANGLES, 0, counts.particleCount);
          this.disableAttributes(prog);
        }
      }
      if (counts.trailCount > 0 && color[3] > 0.0005) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.trailBuffer);
        gl.bufferData(
          gl.ARRAY_BUFFER,
          sys.trailData.subarray(0, counts.trailCount * 8),
          gl.DYNAMIC_DRAW
        );
        const prog = this.plain;
        gl.useProgram(prog.program);
        this.useProjection(prog);
        this.bindAttributes(prog);
        // Лента рисуется сплошным цветом (белая 1×1 текстура), цвет вершин несёт градиент.
        this.setPlainUniforms(prog, sys.spec, [1, 1, 1, 1], true, elapsed, true);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.drawArrays(gl.TRIANGLES, 0, counts.trailCount);
        this.disableAttributes(prog);
      }
    }
  }

  destroy(): void {
    const gl = this.gl;
    for (const map of this.textures.values()) {
      for (const entry of map.values()) gl.deleteTexture(entry.texture);
    }
    this.textures.clear();
    for (const entry of this.quadBuffers.values()) gl.deleteBuffer(entry.buffer);
    this.quadBuffers.clear();
    gl.deleteBuffer(this.dynamicBuffer);
    gl.deleteBuffer(this.trailBuffer);
    gl.deleteTexture(this.white);
    gl.deleteTexture(this.black);
    gl.deleteProgram(this.plain.program);
    gl.deleteProgram(this.composite.program);
  }
}

// -- симуляция частиц ---------------------------------------------------------

function updateParticle(particle: Particle, system: RuntimeSystem, delta: number): void {
  particle.age += delta;
  const progress = clamp(particle.age / particle.life, 0, 1);
  const gravity = sampleCurve(system.system.gravity, progress, 0, particle.mix);
  particle.vy -= gravity * 9.81 * UNIT * delta;
  const velocity = system.system.velocity;
  if (velocity?.enabled) {
    particle.x += sampleCurve(velocity.x, progress, 0, particle.mix) * UNIT * delta;
    particle.y += sampleCurve(velocity.y, progress, 0, particle.mix) * UNIT * delta;
  }
  particle.x += particle.vx * delta;
  particle.y += particle.vy * delta;
  particle.rotation += particle.omega * delta;

  if (system.trail) {
    const previous = particle.history[particle.history.length - 1];
    const moved = previous
      ? Math.hypot(particle.x - previous.x, particle.y - previous.y)
      : Infinity;
    if (moved >= system.trail.minDistance) {
      particle.history.push({ x: particle.x, y: particle.y, age: particle.age });
    }
    const cutoff = particle.age - particle.life * system.trail.lifetime;
    while (particle.history.length && particle.history[0].age < cutoff) {
      particle.history.shift();
    }
    if (particle.history.length > 64) particle.history.shift();
  }
}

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

function updateSystems(systems: RuntimeSystem[], delta: number): void {
  let total = systems.reduce((count, system) => count + system.particles.length, 0);
  for (const system of systems) {
    const duration = Math.max(0.1, system.system.duration || 0.1);
    system.elapsed += delta;
    // `startDelay` задерживает старт симуляции: до него система не эмитит,
    // а её локальный таймер (циклы, burst'ы) начинается с нуля.
    const started = system.elapsed >= system.delay;
    const localTime = started ? system.elapsed - system.delay : 0;
    const cycle = Math.floor(localTime / duration);
    if (cycle !== system.cycle) {
      system.cycle = cycle;
      system.burstFired = [];
    }
    const cycleTime = localTime - cycle * duration;
    const stopByTimer =
      system.emitStopAt > system.delay && system.elapsed > system.emitStopAt;
    const oneShotDone = !system.system.loop
      ? localTime > duration || stopByTimer
      : system.elapsed > system.emitStopAt;
    const phase = oneShotDone ? 1 : cycleTime / duration;
    const rate =
      !started || oneShotDone
        ? 0
        : Math.max(
            Math.max(0, sampleCurve(system.system.rate, phase, system.rate)),
            Math.max(0, sampleCurve(system.system.rateOverDistance, phase, system.rateDistance))
          );
    if (rate > 0) {
      system.accumulator += rate * delta;
      const count = Math.floor(system.accumulator);
      system.accumulator -= count;
      total = emit(system, count, total);
      if (system.accumulator > 4) system.accumulator = 4;
    }
    const bursts = system.system.bursts ?? [];
    for (let index = 0; index < bursts.length; index += 1) {
      const burst = bursts[index];
      if (oneShotDone || !started) continue;
      const cycles = Math.max(1, burst.cycles ?? 1);
      const interval = Math.max(0.0001, burst.interval ?? 0);
      let fired = system.burstFired[index] ?? 0;
      while (fired < cycles) {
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

function ensureCapacity(sys: RuntimeSystem, needed: number, trail: boolean): Float32Array {
  if (trail) {
    if (sys.trailData.length < needed) sys.trailData = new Float32Array(needed);
    return sys.trailData;
  }
  if (sys.vertexData.length < needed) sys.vertexData = new Float32Array(needed);
  return sys.vertexData;
}

function buildSystemGeometry(sys: RuntimeSystem, _time: number): { particleCount: number; trailCount: number } {
  const particles = sys.particles;
  if (!particles.length) return { particleCount: 0, trailCount: 0 };
  const data = ensureCapacity(sys, particles.length * 6 * 8, false);
  let p = 0;
  const push = (x: number, y: number, u: number, v: number, r: number, g: number, b: number, a: number) => {
    data[p] = x;
    data[p + 1] = y;
    data[p + 2] = u;
    data[p + 3] = v;
    data[p + 4] = r;
    data[p + 5] = g;
    data[p + 6] = b;
    data[p + 7] = a;
    p += 8;
  };
  const uv = sys.system.uv;
  const tilesX = uv?.tilesX || 1;
  const tilesY = uv?.tilesY || 1;
  const trailOut: number[] = [];
  const tpush = (
    x: number,
    y: number,
    u: number,
    v: number,
    cr: number,
    cg: number,
    cb: number,
    ca: number
  ) => {
    trailOut.push(x, y, u, v, cr, cg, cb, ca);
  };
  for (const particle of particles) {
    const progress = clamp(particle.age / particle.life, 0, 1);
    const lifeColor = sampleGradient(sys.system.colorOverLife, progress, particle.mix);
    const sizeOver = sys.system.sizeOverLife
      ? sampleCurve(sys.system.sizeOverLife, progress, 1, particle.mix)
      : 1;
    const w = Math.max(1, particle.sizeX * sizeOver);
    const h = Math.max(1, particle.sizeY * sizeOver);
    const r = particle.r * lifeColor[0];
    const g = particle.g * lifeColor[1];
    const b = particle.b * lifeColor[2];
    const a = clamp(particle.alpha * lifeColor[3], 0, 1);
    if (a > 0.002) {
      const cos = Math.cos(particle.rotation);
      const sin = Math.sin(particle.rotation);
      const hw = w / 2;
      const hh = h / 2;
      let u0 = 0;
      let u1 = 1;
      let vBottom = 0;
      let vTop = 1;
      if (uv && tilesX * tilesY > 1) {
        const frame = sampleCurve(uv.frameOverTime, progress, 0, particle.mix);
        let column: number;
        let row: number;
        if (uv.animationType === 0) {
          const total = tilesX * tilesY;
          const index = Math.floor(frame * total) % total;
          column = index % tilesX;
          row = Math.floor(index / tilesX);
        } else {
          column = Math.floor(frame * tilesX) % tilesX;
          row = particle.uvRow % tilesY;
        }
        u0 = column / tilesX;
        u1 = (column + 1) / tilesX;
        vTop = 1 - row / tilesY;
        vBottom = 1 - (row + 1) / tilesY;
      }
      const corner = (lx: number, ly: number, u: number, v: number) =>
        push(
          particle.x + lx * cos - ly * sin,
          particle.y + lx * sin + ly * cos,
          u,
          v,
          r,
          g,
          b,
          a
        );
      corner(-hw, -hh, u0, vBottom);
      corner(hw, -hh, u1, vBottom);
      corner(hw, hh, u1, vTop);
      corner(-hw, -hh, u0, vBottom);
      corner(hw, hh, u1, vTop);
      corner(-hw, hh, u0, vTop);
    }

    const trail = sys.trail;
    if (trail && particle.hasTrail && particle.history.length >= 2) {
      const points = [...particle.history, { x: particle.x, y: particle.y, age: particle.age }];
      const n = points.length;
      const left: Array<[number, number, number]> = [];
      const right: Array<[number, number, number]> = [];
      const widthBase = (particle.sizeX + particle.sizeY) * 0.5;
      for (let i = 0; i < n; i += 1) {
        const t = i / Math.max(1, n - 1);
        const width = Math.max(1, sampleCurve(trail.width, t, 1, particle.mix) * widthBase);
        const prev = points[Math.max(0, i - 1)];
        const next = points[Math.min(n - 1, i + 1)];
        const dx = next.x - prev.x;
        const dy = next.y - prev.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;
        left.push([points[i].x + nx * width * 0.5, points[i].y + ny * width * 0.5, t]);
        right.push([points[i].x - nx * width * 0.5, points[i].y - ny * width * 0.5, t]);
      }
      const colorAt = (t: number): [number, number, number, number] => {
        const c = sampleGradient(trail.color, t, particle.mix);
        return [
          particle.r * c[0],
          particle.g * c[1],
          particle.b * c[2],
          clamp(particle.alpha * c[3], 0, 1),
        ];
      };
      for (let i = 0; i < n - 1; i += 1) {
        const a0 = left[i];
        const b0 = right[i];
        const a1 = left[i + 1];
        const b1 = right[i + 1];
        const c0 = colorAt(a0[2]);
        const c1 = colorAt(a1[2]);
        tpush(a0[0], a0[1], 0, a0[2], c0[0], c0[1], c0[2], c0[3]);
        tpush(b0[0], b0[1], 1, b0[2], c0[0], c0[1], c0[2], c0[3]);
        tpush(a1[0], a1[1], 0, a1[2], c1[0], c1[1], c1[2], c1[3]);
        tpush(b0[0], b0[1], 1, b0[2], c0[0], c0[1], c0[2], c0[3]);
        tpush(b1[0], b1[1], 1, b1[2], c1[0], c1[1], c1[2], c1[3]);
        tpush(a1[0], a1[1], 0, a1[2], c1[0], c1[1], c1[2], c1[3]);
      }
    }
  }
  const trailCount = trailOut.length / 8;
  if (trailCount > 0) {
    if (sys.trailData.length < trailOut.length) sys.trailData = new Float32Array(trailOut.length);
    sys.trailData.set(trailOut, 0);
  }
  return { particleCount: p / 8, trailCount };
}

export interface StoryFxCanvasProps {
  name: string;
  /** Явный срок жизни из тега (`duration`), сек. */
  duration?: number;
  /** true в слоте `[bgeffect]`: циклические префабы живут до снятия сценарием. */
  bgSlot?: boolean;
  /** Смещение эффекта внутри canvas (пиксели сцены 1280×720, Y вверх). */
  offsetX?: number;
  offsetY?: number;
  /** Вызывается один раз, когда одноразовый эффект завершён или затих. */
  onComplete?: () => void;
}

export const StoryFxCanvas: React.FC<StoryFxCanvasProps> = ({
  name,
  duration,
  bgSlot = false,
  offsetX = 0,
  offsetY = 0,
  onComplete,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const durationRef = useRef(duration);
  durationRef.current = duration;
  const bgSlotRef = useRef(bgSlot);
  bgSlotRef.current = bgSlot;
  const offsetRef = useRef({ x: offsetX, y: offsetY });
  offsetRef.current = { x: offsetX, y: offsetY };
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
    let autoLimit: number | null = null;

    let cssWidth = 0;
    let cssHeight = 0;
    let ratio = 1;

    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    let renderer: FxGlRenderer | null = null;
    try {
      renderer = new FxGlRenderer(canvas);
    } catch {
      renderer = null;
    }
    if (!renderer) return undefined;
    const glRenderer = renderer;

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

    const prewarm = (systems: RuntimeSystem[]) => {
      for (const system of systems) {
        if (!system.system.prewarm) continue;
        const life = spawnValue(system.system.life, 1);
        const count = Math.min(system.max, Math.round((system.rate + system.rateDistance) * life));
        for (let index = 0; index < count; index += 1) {
          const age = Math.random() * life;
          const particle = spawnParticle(system, 0);
          if (!particle) continue;
          const steps = Math.min(40, Math.max(1, Math.ceil(age / 0.05)));
          const dt = age / steps;
          for (let step = 0; step < steps; step += 1) updateParticle(particle, system, dt);
          particle.age = age;
          system.particles.push(particle);
        }
      }
    };

    const drawFrame = (elapsed: number) => {
      if (!cssWidth || !cssHeight) return;
      const pixelWidth = Math.round(cssWidth * ratio);
      const pixelHeight = Math.round(cssHeight * ratio);
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      const factor = Math.max(cssWidth / DESIGN_W, cssHeight / DESIGN_H);
      const projX = (factor * 2) / cssWidth;
      const projY = (factor * 2) / cssHeight;
      // Смещение `[bgeffect(x,y)]` применяем в проекции, а не сдвигом DOM-canvas:
      // сдвинутый canvas обрезает эффект по своим границам до трансформации.
      const offset = offsetRef.current;
      glRenderer.beginFrame(pixelWidth, pixelHeight, projX, projY, offset.x, offset.y);
      glRenderer.drawQuads(quads, elapsed);
      glRenderer.drawSystems(runtime, elapsed);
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
      updateSystems(runtime, delta);
      clock += delta;
      drawFrame(clock);
      const explicit = durationRef.current;
      const limit = typeof explicit === 'number' && explicit > 0 ? explicit : autoLimit;
      if (typeof limit === 'number' && limit > 0) {
        if (clock >= limit) {
          finish();
          return;
        }
        if (isIdle()) {
          finish();
          return;
        }
      }
      frame = requestAnimationFrame(step);
    };

    const isIdle = (): boolean => {
      if (quads.length > 0) return false;
      for (const system of runtime) {
        if (system.elapsed < system.emitStopAt) return false;
      }
      if (runtime.some((system) => system.particles.length > 0)) return false;
      return true;
    };

    const start = () => {
      if (started || cancelled || finished) return;
      started = true;
      prewarm(runtime);
      last = 0;
      frame = requestAnimationFrame(step);
    };

    let cancelIdle: (() => void) | null = null;
    const idleRequest = (
      window as unknown as {
        requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number;
      }
    ).requestIdleCallback;
    const schedule = (callback: () => void): (() => void) => {
      if (typeof idleRequest === 'function') {
        const id = idleRequest(callback, { timeout: 250 });
        return () => {
          (window as unknown as { cancelIdleCallback?: (handle: number) => void }).cancelIdleCallback?.(id);
        };
      }
      const id = window.setTimeout(callback, 16);
      return () => window.clearTimeout(id);
    };

    void loadStoryFx(name).then((loaded) => {
      if (cancelled || finished) return;
      if (!loaded) {
        finish();
        return;
      }
      cancelIdle = schedule(() => {
        if (cancelled || finished) return;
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

    return () => {
      cancelled = true;
      finished = true;
      if (frame) cancelAnimationFrame(frame);
      cancelIdle?.();
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      glRenderer.destroy();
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
