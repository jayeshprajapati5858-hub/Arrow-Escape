import { generateLevel, validate } from './engine.js';

export const DAILY_STORAGE_KEY = 'arrow-escape-daily-v1';

/** Shared UTC date key (YYYY-MM-DD) so every player gets the same puzzle each day. */
export function todayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

/** Friendly short display date like "Dec 30". */
export function formatDailyDate(dateKey = todayKey()) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function hashSeed(input) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function dayNumber(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

export function diffDays(olderKey, newerKey) {
  if (!olderKey || !newerKey) return Infinity;
  return dayNumber(newerKey) - dayNumber(olderKey);
}

function dailyMask(kind, size) {
  const c = (size - 1) / 2;
  const r = size / 2 - 0.15;
  if (kind === 0) {
    // Rounded circle silhouette like the classic dense mazes.
    return (x, y) => Math.hypot(x - c, y - c) <= r + 0.1;
  }
  if (kind === 1) {
    // Soft diamond / rotated square.
    return (x, y) => Math.abs(x - c) + Math.abs(y - c) <= r * 1.24;
  }
  if (kind === 2) {
    // Soft squircle / rounded frame.
    return (x, y) => {
      const dx = Math.abs(x - c) / r;
      const dy = Math.abs(y - c) / r;
      return dx ** 4 + dy ** 4 <= 1.02;
    };
  }
  // Classic chamfered octagon.
  return (x, y) => {
    const dx = Math.abs(x - c) / r;
    const dy = Math.abs(y - c) / r;
    return dx <= 0.98 && dy <= 0.98 && dx + dy <= 1.48;
  };
}

/** Generate one deterministic, verified-solvable puzzle for the given YYYY-MM-DD key. */
export function getDailyLevel(dateKey = todayKey()) {
  const baseSeed = hashSeed(`arrow-escape-daily:${dateKey}`);
  const size = 23 + (baseSeed % 2) * 2; // 23 or 25
  const target = 30 + ((baseSeed >>> 4) % 9); // 30 to 38 arrows
  const shapeKind = (baseSeed >>> 8) % 4;
  const mask = dailyMask(shapeKind, size);

  for (let attempt = 0; attempt < 24; attempt++) {
    const seed = (baseSeed + attempt * 7919) | 0;
    const generated = generateLevel(seed, size, target, mask, {
      minLength: 5,
      lengthRange: 10,
      minAccepted: 4,
      preferredLength: 9,
    });
    const candidate = {
      ...generated,
      uid: `daily-${dateKey}`,
      name: 'Daily Challenge',
      mode: 'classic',
      dailyDate: dateKey,
    };
    if (candidate.arrows.length < 20) continue;
    try {
      validate(candidate);
      return candidate;
    } catch {
      // Retry next deterministic seed.
    }
  }

  // Fallback guaranteed-valid square board (still deterministic from dateKey).
  for (let attempt = 0; attempt < 16; attempt++) {
    const seed = (baseSeed ^ 0x9e3779b9) + attempt * 131;
    const generated = generateLevel(seed | 0, 21, 24, null, {
      minLength: 4,
      lengthRange: 8,
      minAccepted: 3,
      preferredLength: 7,
    });
    const candidate = {
      ...generated,
      uid: `daily-${dateKey}`,
      name: 'Daily Challenge',
      mode: 'classic',
      dailyDate: dateKey,
    };
    try {
      validate(candidate);
      return candidate;
    } catch {
      // Retry next seed.
    }
  }
  throw new Error('Could not generate daily puzzle');
}

export function defaultDailyState() {
  return {
    version: 1,
    streak: 0,
    bestStreak: 0,
    lastCompletedDate: null,
    lastResult: null,
    todayRun: null,
  };
}

export function readDailyState(storage, currentKey = todayKey()) {
  try {
    const raw = storage?.getItem(DAILY_STORAGE_KEY);
    if (!raw) return defaultDailyState();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaultDailyState();
    const streak = Number.isInteger(parsed.streak) && parsed.streak >= 0 ? parsed.streak : 0;
    const bestStreak = Number.isInteger(parsed.bestStreak) && parsed.bestStreak >= 0 ? Math.max(bestStreakSafe(parsed.bestStreak), streak) : streak;
    const lastCompletedDate = typeof parsed.lastCompletedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.lastCompletedDate) ? parsed.lastCompletedDate : null;
    const lastResult = parsed.lastResult && typeof parsed.lastResult === 'object' && parsed.lastResult.date === currentKey ? parsed.lastResult : null;
    const todayRun = parsed.todayRun && typeof parsed.todayRun === 'object' && parsed.todayRun.date === currentKey ? parsed.todayRun : null;
    return { version: 1, streak, bestStreak, lastCompletedDate, lastResult, todayRun };
  } catch {
    return defaultDailyState();
  }
}

function bestStreakSafe(v) {
  return Number.isInteger(v) && v >= 0 ? v : 0;
}

export function writeDailyState(storage, state) {
  try {
    storage?.setItem(DAILY_STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

/** Active streak displayed on Home: stays alive today if completed today or yesterday. */
export function getDisplayStreak(state, currentKey = todayKey()) {
  if (!state?.lastCompletedDate || !state.streak) return 0;
  const gap = diffDays(state.lastCompletedDate, currentKey);
  if (gap === 0 || gap === 1) return state.streak;
  return 0;
}

export function isCompletedToday(state, currentKey = todayKey()) {
  return state?.lastCompletedDate === currentKey;
}

export function recordDailyCompletion(state, currentKey, result) {
  const prevDate = state?.lastCompletedDate || null;
  let streak = state?.streak || 0;
  if (prevDate === currentKey) {
    streak = Math.max(1, streak);
  } else if (prevDate && diffDays(prevDate, currentKey) === 1) {
    streak = streak + 1;
  } else {
    streak = 1;
  }
  const bestStreak = Math.max(state?.bestStreak || 0, streak);
  const prevRes = state?.lastResult?.date === currentKey ? state.lastResult : null;
  const lastResult = {
    date: currentKey,
    stars: Math.max(prevRes?.stars || 0, result.stars || 1),
    elapsed: prevRes ? Math.min(prevRes.elapsed, result.elapsed || 0) : (result.elapsed || 0),
    mistakes: prevRes ? Math.min(prevRes.mistakes, result.mistakes || 0) : (result.mistakes || 0),
  };
  return {
    ...state,
    version: 1,
    streak,
    bestStreak,
    lastCompletedDate: currentKey,
    lastResult,
  };
}
