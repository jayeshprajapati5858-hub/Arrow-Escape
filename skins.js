export const WALLET_STORAGE_KEY = 'arrow-escape-wallet-v1';

export const DAILY_COIN_REWARD = 50;

export const SKIN_DEFS = [
  {
    id: 'classic',
    name: 'Classic',
    price: 0,
    tagline: 'Signature navy ink',
  },
  {
    id: 'neon',
    name: 'Neon',
    price: 300,
    tagline: 'Luminous electric pulse',
  },
  {
    id: 'gold',
    name: 'Gold',
    price: 600,
    tagline: 'Brushed soft gold',
  },
  {
    id: 'crystal',
    name: 'Crystal',
    price: 1000,
    tagline: 'Faceted sapphire glow',
  },
];

const VALID_SKIN_IDS = new Set(SKIN_DEFS.map(s => s.id));

function safeNonNegInt(value, fallback = 0) {
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}

export function defaultWallet() {
  return {
    version: 1,
    coins: 0,
    ownedSkins: ['classic'],
    equippedSkin: 'classic',
    lastDailyCoinDate: null,
  };
}

export function readWallet(storage) {
  try {
    const raw = storage?.getItem(WALLET_STORAGE_KEY);
    if (!raw) return defaultWallet();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaultWallet();
    const ownedSet = new Set(['classic']);
    if (Array.isArray(parsed.ownedSkins)) {
      for (const id of parsed.ownedSkins) {
        if (VALID_SKIN_IDS.has(id)) ownedSet.add(id);
      }
    }
    const ownedSkins = [...ownedSet];
    const equippedSkin = VALID_SKIN_IDS.has(parsed.equippedSkin) && ownedSet.has(parsed.equippedSkin)
      ? parsed.equippedSkin
      : 'classic';
    const lastDailyCoinDate = typeof parsed.lastDailyCoinDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.lastDailyCoinDate)
      ? parsed.lastDailyCoinDate
      : null;
    return {
      version: 1,
      coins: safeNonNegInt(parsed.coins, 0),
      ownedSkins,
      equippedSkin,
      lastDailyCoinDate,
    };
  } catch {
    return defaultWallet();
  }
}

export function writeWallet(storage, wallet) {
  try {
    storage?.setItem(WALLET_STORAGE_KEY, JSON.stringify(wallet));
    return true;
  } catch {
    return false;
  }
}

/**
 * Compute coins earned for completing a campaign level.
 * - First clear: 10 + 5 * stars
 * - Replay: 5 * newly earned stars only (0 if no new stars)
 */
export function calculateLevelCoins(previousStars, newStars) {
  const cleanNew = Math.max(1, Math.min(3, Math.round(newStars || 1)));
  if (!previousStars || previousStars <= 0) {
    return 10 + 5 * cleanNew;
  }
  const cleanOld = Math.max(0, Math.min(3, Math.round(previousStars)));
  const gained = Math.max(0, cleanNew - cleanOld);
  return gained * 5;
}

export function awardLevelCoins(wallet, previousStars, newStars) {
  const earned = calculateLevelCoins(previousStars, newStars);
  if (earned <= 0) return { wallet, earned: 0 };
  return { wallet: { ...wallet, coins: wallet.coins + earned }, earned };
}

/**
 * Award 50 coins for Daily Challenge once per dateKey (YYYY-MM-DD).
 */
export function awardDailyCoins(wallet, dateKey) {
  if (!dateKey || wallet.lastDailyCoinDate === dateKey) {
    return { wallet, earned: 0, alreadyClaimed: true };
  }
  return {
    wallet: {
      ...wallet,
      coins: wallet.coins + DAILY_COIN_REWARD,
      lastDailyCoinDate: dateKey,
    },
    earned: DAILY_COIN_REWARD,
    alreadyClaimed: false,
  };
}

export function buySkin(wallet, skinId) {
  const def = SKIN_DEFS.find(s => s.id === skinId);
  if (!def) return { ok: false, reason: 'invalid', wallet };
  if (wallet.ownedSkins.includes(skinId)) {
    return { ok: true, alreadyOwned: true, wallet: { ...wallet, equippedSkin: skinId } };
  }
  if (wallet.coins < def.price) {
    return { ok: false, reason: 'insufficient', needed: def.price - wallet.coins, wallet };
  }
  return {
    ok: true,
    wallet: {
      ...wallet,
      coins: wallet.coins - def.price,
      ownedSkins: [...wallet.ownedSkins, skinId],
      equippedSkin: skinId,
    },
  };
}

export function equipSkin(wallet, skinId) {
  if (!VALID_SKIN_IDS.has(skinId) || !wallet.ownedSkins.includes(skinId)) {
    return { ok: false, wallet };
  }
  return { ok: true, wallet: { ...wallet, equippedSkin: skinId } };
}
