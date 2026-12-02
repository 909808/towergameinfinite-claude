// Saving and loading progress in the browser's local storage.
// Everything is validated on load, so a damaged save can't crash the game.

import type { RunSummary } from '../sim/world.ts';

export interface ActiveResearch {
  id: string;
  start: number; // ms since epoch
  end: number;
}

export interface LifetimeStats {
  bestWave: number;
  runs: number;
  totalKills: number;
  totalCoins: number;
  playTime: number; // seconds of game time
}

export interface SaveData {
  version: 1;
  coins: number;
  workshop: Record<string, number>;
  labs: Record<string, number>;
  research: ActiveResearch[];
  labSlots: number;
  stats: LifetimeStats;
  lastRun: RunSummary | null;
}

const KEY = 'tower-infinite-save-v1';

export function newSave(): SaveData {
  return {
    version: 1,
    coins: 0,
    workshop: {},
    labs: {},
    research: [],
    labSlots: 1,
    stats: { bestWave: 0, runs: 0, totalKills: 0, totalCoins: 0, playTime: 0 },
    lastRun: null,
  };
}

export function loadSave(): SaveData {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? sanitize(JSON.parse(raw)) : newSave();
  } catch {
    return newSave();
  }
}

export function writeSave(data: SaveData): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function clearSave() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Storage is unavailable; nothing to clear.
  }
}

const n = (v: unknown, fallback = 0, min = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, v) : fallback;

function levels(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (v && typeof v === 'object') {
    for (const [k, lv] of Object.entries(v)) out[k] = Math.floor(n(lv));
  }
  return out;
}

export function sanitize(raw: unknown): SaveData {
  const s = newSave();
  if (!raw || typeof raw !== 'object') return s;
  const r = raw as Record<string, unknown>;
  s.coins = n(r.coins);
  s.workshop = levels(r.workshop);
  s.labs = levels(r.labs);
  s.labSlots = Math.min(4, Math.max(1, Math.floor(n(r.labSlots, 1, 1))));
  if (Array.isArray(r.research)) {
    for (const item of r.research) {
      if (item && typeof item === 'object' && typeof item.id === 'string') {
        s.research.push({ id: item.id, start: n(item.start), end: n(item.end) });
      }
    }
    s.research = s.research.slice(0, s.labSlots);
  }
  const st = (r.stats ?? {}) as Record<string, unknown>;
  s.stats = {
    bestWave: n(st.bestWave),
    runs: n(st.runs),
    totalKills: n(st.totalKills),
    totalCoins: n(st.totalCoins),
    playTime: n(st.playTime),
  };
  const lr = r.lastRun as Record<string, unknown> | null | undefined;
  if (lr && typeof lr === 'object') {
    s.lastRun = {
      wave: n(lr.wave, 1),
      kills: n(lr.kills),
      coins: n(lr.coins),
      cashEarned: n(lr.cashEarned),
      time: n(lr.time),
      reason: lr.reason === 'retreat' ? 'retreat' : 'destroyed',
    };
  }
  return s;
}
