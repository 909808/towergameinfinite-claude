// Permanent progression: the coin wallet, Workshop upgrades and Labs research.
// Pure logic. The browser passes a function that writes to local storage, and
// the balance simulator passes one that does nothing.

import {
  LABS,
  LAB_SLOT_COSTS,
  WORKSHOP,
  baseBonuses,
  labCost,
  labMinutes,
  workshopCost,
  type LabDef,
  type MetaBonuses,
  type WorkshopDef,
} from '../sim/balance.ts';
import type { RunSummary } from '../sim/world.ts';
import type { ActiveResearch, SaveData } from './save.ts';

export class Progress {
  data: SaveData;
  private persist: (d: SaveData) => void;

  constructor(data: SaveData, persist: (d: SaveData) => void = () => {}) {
    this.data = data;
    this.persist = persist;
  }

  save() {
    this.persist(this.data);
  }

  get coins(): number {
    return this.data.coins;
  }

  addCoins(amount: number) {
    if (amount <= 0) return;
    this.data.coins += amount;
    this.data.stats.totalCoins += amount;
  }

  /** All permanent bonuses from the Workshop and finished research. */
  bonuses(): MetaBonuses {
    const b = baseBonuses();
    for (const w of WORKSHOP) {
      const lv = this.workshopLevel(w.id);
      if (lv > 0) w.apply(b, lv);
    }
    for (const l of LABS) {
      const lv = this.labLevel(l.id);
      if (lv > 0) l.apply(b, lv);
    }
    return b;
  }

  // ---------------------------------------------------------------- Workshop

  workshopLevel(id: string): number {
    return this.data.workshop[id] ?? 0;
  }

  workshopCost(def: WorkshopDef): number {
    return workshopCost(def, this.workshopLevel(def.id), this.bonuses().workshopDiscount);
  }

  workshopMaxed(def: WorkshopDef): boolean {
    return this.workshopLevel(def.id) >= def.maxLevel;
  }

  canBuyWorkshop(def: WorkshopDef): boolean {
    return !this.workshopMaxed(def) && this.data.coins >= this.workshopCost(def);
  }

  buyWorkshop(def: WorkshopDef): boolean {
    if (!this.canBuyWorkshop(def)) return false;
    this.data.coins -= this.workshopCost(def);
    this.data.workshop[def.id] = this.workshopLevel(def.id) + 1;
    this.save();
    return true;
  }

  // -------------------------------------------------------------------- Labs

  labLevel(id: string): number {
    return this.data.labs[id] ?? 0;
  }

  labCost(def: LabDef): number {
    return labCost(def, this.labLevel(def.id));
  }

  labDurationMs(def: LabDef): number {
    return labMinutes(def, this.labLevel(def.id), this.bonuses().labSpeed) * 60_000;
  }

  labMaxed(def: LabDef): boolean {
    return this.labLevel(def.id) >= def.maxLevel;
  }

  researching(id: string): ActiveResearch | undefined {
    return this.data.research.find((r) => r.id === id);
  }

  freeSlots(): number {
    return this.data.labSlots - this.data.research.length;
  }

  canStartResearch(def: LabDef): boolean {
    return (
      !this.labMaxed(def) &&
      !this.researching(def.id) &&
      this.freeSlots() > 0 &&
      this.data.coins >= this.labCost(def)
    );
  }

  startResearch(def: LabDef, now: number): boolean {
    if (!this.canStartResearch(def)) return false;
    this.data.coins -= this.labCost(def);
    this.data.research.push({ id: def.id, start: now, end: now + this.labDurationMs(def) });
    this.save();
    return true;
  }

  /** Cost of the next research slot, or null when all are unlocked. */
  nextSlotCost(): number | null {
    return this.data.labSlots < LAB_SLOT_COSTS.length ? LAB_SLOT_COSTS[this.data.labSlots] : null;
  }

  buySlot(): boolean {
    const cost = this.nextSlotCost();
    if (cost === null || this.data.coins < cost) return false;
    this.data.coins -= cost;
    this.data.labSlots++;
    this.save();
    return true;
  }

  /** Finish any research whose time is up. Returns what finished. */
  tick(now: number): { def: LabDef; level: number }[] {
    const done: { def: LabDef; level: number }[] = [];
    const remaining: ActiveResearch[] = [];
    for (const r of this.data.research) {
      const def = LABS.find((l) => l.id === r.id);
      if (!def) continue; // research that no longer exists is dropped
      if (r.end <= now) {
        const level = this.labLevel(def.id) + 1;
        this.data.labs[def.id] = level;
        done.push({ def, level });
      } else {
        remaining.push(r);
      }
    }
    if (done.length || remaining.length !== this.data.research.length) {
      this.data.research = remaining;
      this.save();
    }
    return done;
  }

  // -------------------------------------------------------------------- Runs

  recordRun(s: RunSummary) {
    const st = this.data.stats;
    st.runs++;
    st.bestWave = Math.max(st.bestWave, s.wave);
    st.totalKills += s.kills;
    st.playTime += s.time;
    this.data.lastRun = s;
    this.save();
  }
}
