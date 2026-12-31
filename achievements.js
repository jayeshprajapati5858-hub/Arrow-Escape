export const ACHIEVEMENTS_STORAGE_KEY = 'arrow-escape-achievements-v1';

export const BADGE_DEFS = [
  {
    id: 'noMistake',
    title: 'No Mistake Win',
    desc: 'Clear any level without losing a heart.',
    target: 1,
    valueKey: 'noMistakeWins',
    progressLabel: v => `${Math.min(1, v)} / 1 win`,
    icon: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 3v5.5c0 4.5-3 8-7 9.5-4-1.5-7-5-7-9.5V6l7-3Z"/><path d="M9 12.2l2 2 4-4.2"/></svg>`,
  },
  {
    id: 'combo5',
    title: 'x5 Combo',
    desc: 'Free 5 arrows in a row within 3 seconds each.',
    target: 5,
    valueKey: 'maxCombo',
    progressLabel: v => `${Math.min(5, v)} / 5 combo`,
    icon: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2.5L5.5 13H12l-1 8.5L18.5 11H12l1-8.5Z"/></svg>`,
  },
  {
    id: 'streak7',
    title: '7-Day Streak',
    desc: 'Complete the Daily Challenge 7 days in a row.',
    target: 7,
    valueKey: 'maxStreak',
    progressLabel: v => `${Math.min(7, v)} / 7 days`,
    icon: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5c1.5 3.6 5.5 5.4 5.5 10.2a5.5 5.5 0 0 1-11 0c0-2.6 1.2-4.6 2.6-6 .1 1.7.9 2.8 1.9 3.2C10.5 7 11 4.6 12 2.5Z"/></svg>`,
  },
];

function safeInt(value, max = 100000) {
  return Number.isInteger(value) && value >= 0 ? Math.min(value, max) : 0;
}

export function defaultAchievements() {
  return {
    version: 1,
    noMistakeWins: 0,
    maxCombo: 0,
    maxStreak: 0,
    unlocked: {},
  };
}

export function readAchievements(storage) {
  try {
    const raw = storage?.getItem(ACHIEVEMENTS_STORAGE_KEY);
    if (!raw) return defaultAchievements();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaultAchievements();
    const unlocked = {};
    if (parsed.unlocked && typeof parsed.unlocked === 'object') {
      for (const def of BADGE_DEFS) {
        if (parsed.unlocked[def.id]) unlocked[def.id] = Number(parsed.unlocked[def.id]) || Date.now();
      }
    }
    return {
      version: 1,
      noMistakeWins: safeInt(parsed.noMistakeWins),
      maxCombo: safeInt(parsed.maxCombo, 9999),
      maxStreak: safeInt(parsed.maxStreak, 9999),
      unlocked,
    };
  } catch {
    return defaultAchievements();
  }
}

export function writeAchievements(storage, state) {
  try {
    storage?.setItem(ACHIEVEMENTS_STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

/** Check thresholds and return { state, newlyUnlocked }. */
export function evaluateUnlocks(state, now = Date.now()) {
  const next = {
    ...state,
    unlocked: { ...(state.unlocked || {}) },
  };
  const newlyUnlocked = [];
  for (const def of BADGE_DEFS) {
    if (!next.unlocked[def.id] && (next[def.valueKey] || 0) >= def.target) {
      next.unlocked[def.id] = now;
      newlyUnlocked.push(def);
    }
  }
  return { state: next, newlyUnlocked };
}

/** Hydrate progress passively from already-saved campaign wins and daily streak (never alters them). */
export function hydrateAchievements(state, campaigns, dailyState) {
  const next = {
    ...state,
    unlocked: { ...(state.unlocked || {}) },
  };
  let foundClean = false;
  if (campaigns && typeof campaigns === 'object') {
    for (const c of Object.values(campaigns)) {
      const results = c?.profile?.results || {};
      if (Object.values(results).some(r => r?.stars === 3)) {
        foundClean = true;
        break;
      }
    }
  }
  if (foundClean && next.noMistakeWins < 1) next.noMistakeWins = 1;
  const bestStreak = Math.max(dailyState?.bestStreak || 0, dailyState?.streak || 0);
  if (bestStreak > next.maxStreak) next.maxStreak = bestStreak;
  // Silently mark already-earned historical badges without firing startup popups.
  const evaluated = evaluateUnlocks(next);
  return evaluated.state;
}

export function recordNoMistakeWin(state) {
  const next = { ...state, noMistakeWins: (state.noMistakeWins || 0) + 1 };
  return evaluateUnlocks(next);
}

export function recordComboValue(state, combo) {
  const val = safeInt(combo, 9999);
  if (val <= (state.maxCombo || 0)) return { state, newlyUnlocked: [] };
  const next = { ...state, maxCombo: val };
  return evaluateUnlocks(next);
}

export function recordStreakValue(state, streak) {
  const val = safeInt(streak, 9999);
  if (val <= (state.maxStreak || 0)) return { state, newlyUnlocked: [] };
  const next = { ...state, maxStreak: val };
  return evaluateUnlocks(next);
}

export function getBadgeSnapshot(state) {
  return BADGE_DEFS.map(def => {
    const value = state?.[def.valueKey] || 0;
    const isUnlocked = !!state?.unlocked?.[def.id] || value >= def.target;
    const pct = Math.min(100, Math.round((Math.min(value, def.target) / def.target) * 100));
    return { ...def, value, isUnlocked, pct, label: def.progressLabel(value) };
  });
}
