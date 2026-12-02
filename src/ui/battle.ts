// The battle screen: HUD, tower stats, and the in-run upgrade panel.

import { BOSS_EVERY, UPGRADES, WAVE, fmt, num, pct, upgradeCost, type UpgradeDef, type UpgradeId, type UpgradeTab } from '../sim/balance.ts';
import type { World } from '../sim/world.ts';
import { $ } from './dom.ts';

type Amount = 1 | 10 | 'max';

interface Row {
  el: HTMLButtonElement;
  lv: HTMLElement;
  value: HTMLElement;
  cost: HTMLElement;
}

export class BattleUI {
  private world: World;
  private tab: UpgradeTab = 'attack';
  private amount: Amount = 1;
  private rows = new Map<UpgradeId, Row>();
  private lastWave = 0;

  constructor(world: World) {
    this.world = world;

    document.querySelectorAll<HTMLButtonElement>('#tabs button').forEach((b) => {
      b.addEventListener('click', () => {
        this.tab = b.dataset.tab as UpgradeTab;
        document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
        this.build();
      });
    });

    document.querySelectorAll<HTMLButtonElement>('#buy-amount button').forEach((b) => {
      b.addEventListener('click', () => {
        const a = b.dataset.amount!;
        this.amount = a === 'max' ? 'max' : (Number(a) as Amount);
        document.querySelectorAll('#buy-amount button').forEach((x) => x.classList.toggle('on', x === b));
        this.refresh();
      });
    });
  }

  /** Call at the start of every run. */
  start() {
    this.lastWave = 0;
    this.build();
  }

  build() {
    const box = $('upgrades');
    box.replaceChildren();
    this.rows.clear();
    for (const def of UPGRADES) {
      if (def.tab !== this.tab) continue;
      const el = document.createElement('button');
      el.className = 'upgrade';
      el.innerHTML =
        `<span class="name">${def.name}<span class="lv"></span></span>` +
        `<span class="cost cash"></span><span class="value"></span>`;
      el.addEventListener('click', () => this.buy(def, el));
      box.append(el);
      this.rows.set(def.id, {
        el,
        lv: el.querySelector('.lv')!,
        value: el.querySelector('.value')!,
        cost: el.querySelector('.cost')!,
      });
    }
    this.refresh();
  }

  private buy(def: UpgradeDef, el: HTMLElement) {
    const want = this.amount === 'max' ? Infinity : this.amount;
    if (this.world.buyMany(def.id, want) > 0) {
      el.classList.remove('pop');
      void el.offsetWidth; // restart the animation
      el.classList.add('pop');
    }
    this.refresh();
  }

  /** How many levels the current buy amount would get, and their total cost. */
  private quote(def: UpgradeDef): { count: number; cost: number } {
    const w = this.world;
    const lv = w.levels[def.id];
    const room = def.maxLevel - lv;
    const discount = w.meta.upgradeDiscount;
    if (this.amount === 'max') {
      let count = 0;
      let cost = 0;
      while (count < room) {
        const next = upgradeCost(def, lv + count, discount);
        if (cost + next > w.cash) break;
        cost += next;
        count++;
        if (count >= 1000) break;
      }
      return count > 0 ? { count, cost } : { count: 1, cost: upgradeCost(def, lv, discount) };
    }
    const count = Math.min(this.amount, room);
    let cost = 0;
    for (let i = 0; i < count; i++) cost += upgradeCost(def, lv + i, discount);
    return { count, cost };
  }

  refresh() {
    const w = this.world;
    const s = w.stats;
    $('wave').textContent = String(w.wave);
    $('wave-bar').style.width = `${(w.waveTimer / WAVE.duration) * 100}%`;
    const left = Math.ceil(WAVE.duration - w.waveTimer);
    const bossNext = (w.wave + 1) % BOSS_EVERY === 0;
    $('wave-next').textContent = `${bossNext ? 'Boss' : 'Next wave'} in ${left}s`;
    $('health').textContent = `${w.invincible ? 'test · ' : ''}${fmt(Math.max(0, w.health))} / ${fmt(s.maxHealth)}`;
    $('health-bar').style.width = `${Math.max(0, w.health / s.maxHealth) * 100}%`;
    $('cash').textContent = `$${fmt(w.cash)}`;
    $('coins').textContent = fmt(w.coins);

    $('stats').innerHTML =
      stat('Damage', num(s.damage)) +
      stat('Attack speed', `${s.attacksPerSec.toFixed(2)}/s`) +
      stat('Crit', `${pct(s.critChance)} · x${s.critMult.toFixed(1)}`) +
      stat('Health', fmt(s.maxHealth)) +
      stat('Regen', `${num(s.regenPerSec)}/s`) +
      stat('Defense', pct(s.defense));

    for (const def of UPGRADES) {
      const row = this.rows.get(def.id);
      if (!row) continue;
      const lv = w.levels[def.id];
      const maxed = lv >= def.maxLevel;
      row.lv.textContent = `Lv ${lv}`;
      if (maxed) {
        row.value.innerHTML = `<b>${def.show(s)}</b> (max)`;
        row.cost.textContent = 'MAX';
      } else {
        const q = this.quote(def);
        const after = q.count === 1 ? w.previewStats(def.id) : previewMany(w, def.id, q.count);
        row.value.innerHTML = `<b>${def.show(s)}</b> → ${def.show(after)}`;
        row.cost.textContent = `${q.count > 1 ? `x${q.count} ` : ''}$${fmt(q.cost)}`;
      }
      row.el.classList.toggle('maxed', maxed);
      row.el.disabled = maxed || w.state !== 'playing' || w.cash < w.costOf(def.id);
    }

    if (w.wave !== this.lastWave) {
      const first = this.lastWave === 0;
      this.lastWave = w.wave;
      showBanner(`Wave ${w.wave}`, w.wave % BOSS_EVERY === 0 ? 'BOSS INCOMING' : first ? 'Defend the tower' : '');
    }
  }
}

function previewMany(w: World, id: UpgradeId, count: number) {
  const saved = w.levels[id];
  w.levels[id] = saved + count - 1;
  const s = w.previewStats(id);
  w.levels[id] = saved;
  return s;
}

function stat(k: string, v: string): string {
  return `<div class="stat"><span class="k">${k}</span><span class="v">${v}</span></div>`;
}

export function showBanner(title: string, sub = '') {
  const b = $('banner');
  b.innerHTML = `${title}${sub ? `<small>${sub}</small>` : ''}`;
  b.classList.remove('show');
  void b.offsetWidth;
  b.classList.add('show');
}
