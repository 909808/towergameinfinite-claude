// The home screen: coin wallet, Workshop, Labs and lifetime stats.

import {
  LABS,
  WORKSHOP,
  computeStats,
  fmt,
  fmtDuration,
  num,
  pct,
  type UpgradeTab,
} from '../sim/balance.ts';
import { emptyLevels } from '../sim/world.ts';
import type { Progress } from '../meta/progress.ts';
import { $, confirmButton } from './dom.ts';

type HomeTab = 'workshop' | 'labs' | 'stats';

const coin = (v: number) => `<span class="coin sm" aria-hidden="true"></span>${fmt(v)}`;

export class HomeUI {
  private progress: Progress;
  private onChange: () => void;
  private onReset: () => void;
  private tab: HomeTab = 'workshop';
  private wsTab: UpgradeTab = 'attack';

  /**
   * @param onChange called after anything that changes permanent bonuses
   * @param onReset called after the player wipes their progress
   */
  constructor(progress: Progress, onChange: () => void, onReset: () => void) {
    this.progress = progress;
    this.onChange = onChange;
    this.onReset = onReset;

    document.querySelectorAll<HTMLButtonElement>('#home-tabs button').forEach((b) => {
      b.addEventListener('click', () => {
        this.tab = b.dataset.tab as HomeTab;
        document.querySelectorAll('#home-tabs button').forEach((x) => x.classList.toggle('on', x === b));
        this.render();
      });
    });

    // One listener handles every button in the body.
    $('home-body').addEventListener('click', (ev) => {
      const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
      if (!btn || btn.disabled) return;
      this.act(btn.dataset.act!, btn.dataset.id ?? '');
    });
  }

  private act(action: string, id: string) {
    const p = this.progress;
    let changed = false;
    if (action === 'ws-tab') {
      this.wsTab = id as UpgradeTab;
    } else if (action === 'workshop') {
      const def = WORKSHOP.find((w) => w.id === id);
      changed = !!def && p.buyWorkshop(def);
    } else if (action === 'research') {
      const def = LABS.find((l) => l.id === id);
      changed = !!def && p.startResearch(def, Date.now());
    } else if (action === 'slot') {
      changed = p.buySlot();
    }
    if (changed) this.onChange();
    this.render();
    if (action === 'workshop' && changed) {
      const el = $('home-body').querySelector(`[data-id="${id}"]`);
      el?.classList.add('pop');
    }
  }

  render() {
    const d = this.progress.data;
    $('home-coins').textContent = fmt(d.coins);
    $('best-wave').textContent = String(d.stats.bestWave);
    const lr = d.lastRun;
    $('last-run').innerHTML = lr
      ? `Last run: wave <b>${lr.wave}</b> · ${fmt(lr.kills)} destroyed · +${fmt(lr.coins)} coins`
      : 'Earn coins every run. Spend them here on permanent upgrades.';

    const body = $('home-body');
    if (this.tab === 'workshop') body.innerHTML = this.workshopHTML();
    else if (this.tab === 'labs') body.innerHTML = this.labsHTML();
    else {
      body.innerHTML = this.statsHTML();
      confirmButton($<HTMLButtonElement>('reset-save'), 'Click again to erase everything', () => this.onReset());
    }
    this.tick();
  }

  /** Light update every second: wallet, timers and progress bars. */
  tick() {
    const now = Date.now();
    $('home-coins').textContent = fmt(this.progress.data.coins);
    $('home-body').querySelectorAll<HTMLElement>('[data-end]').forEach((el) => {
      const start = Number(el.dataset.start);
      const end = Number(el.dataset.end);
      const time = el.querySelector<HTMLElement>('.time');
      const fill = el.querySelector<HTMLElement>('.fill');
      if (time) time.textContent = fmtDuration(end - now);
      if (fill) fill.style.width = `${Math.min(100, ((now - start) / Math.max(1, end - start)) * 100)}%`;
    });
  }

  private workshopHTML(): string {
    const p = this.progress;
    const tabs = (['attack', 'defense', 'utility'] as UpgradeTab[])
      .map((t) => `<button data-act="ws-tab" data-id="${t}" class="${t === this.wsTab ? 'on' : ''}">${t[0].toUpperCase() + t.slice(1)}</button>`)
      .join('');
    const rows = WORKSHOP.filter((w) => w.tab === this.wsTab)
      .map((w) => {
        const lv = p.workshopLevel(w.id);
        const maxed = p.workshopMaxed(w);
        const cost = p.workshopCost(w);
        return (
          `<button class="upgrade${maxed ? ' maxed' : ''}" data-act="workshop" data-id="${w.id}" ${p.canBuyWorkshop(w) ? '' : 'disabled'}>` +
          `<span class="name">${w.name}<span class="lv">Lv ${lv}</span></span>` +
          `<span class="cost coins">${maxed ? 'MAX' : coin(cost)}</span>` +
          `<span class="value"><b>${lv > 0 ? w.show(lv) : 'none'}</b>${maxed ? '' : ` → ${w.show(lv + 1)}`}</span>` +
          `</button>`
        );
      })
      .join('');
    return (
      `<div class="seg small">${tabs}</div>` +
      `<p class="hint">Permanent upgrades. They apply to every run from the start.</p>` +
      rows
    );
  }

  private labsHTML(): string {
    const p = this.progress;
    const d = p.data;
    const slots: string[] = [];
    for (let i = 0; i < d.labSlots; i++) {
      const r = d.research[i];
      const def = r && LABS.find((l) => l.id === r.id);
      if (r && def) {
        slots.push(
          `<div class="slot busy" data-start="${r.start}" data-end="${r.end}">` +
            `<div class="top"><b>${def.name} → Lv ${p.labLevel(def.id) + 1}</b><span class="time"></span></div>` +
            `<div class="bar"><div class="fill"></div></div></div>`,
        );
      } else {
        slots.push(`<div class="slot">Empty slot. Pick research below.</div>`);
      }
    }
    const next = p.nextSlotCost();
    if (next !== null) {
      slots.push(
        `<button data-act="slot" ${d.coins >= next ? '' : 'disabled'}>Unlock slot ${d.labSlots + 1} · ${coin(next)}</button>`,
      );
    }

    const labs = LABS.map((l) => {
      const lv = p.labLevel(l.id);
      const maxed = p.labMaxed(l);
      const active = p.researching(l.id);
      let side: string;
      if (maxed) side = `<span class="price">MAX</span>`;
      else if (active) side = `<span class="dur">Researching…</span>`;
      else
        side =
          `<span class="price">${coin(p.labCost(l))}</span>` +
          `<span class="dur">${fmtDuration(p.labDurationMs(l))}</span>` +
          `<button data-act="research" data-id="${l.id}" ${p.canStartResearch(l) ? '' : 'disabled'}>${p.freeSlots() > 0 ? 'Start' : 'Slots full'}</button>`;
      return (
        `<div class="lab${active ? ' active' : ''}">` +
        `<span class="name">${l.name}<span class="lv">Lv ${lv}</span></span>` +
        `<span class="desc">${l.desc}</span>` +
        `<span class="meta"><b>${lv > 0 ? l.show(lv) : 'none'}</b>${maxed ? '' : ` → ${l.show(lv + 1)}`}</span>` +
        `<div class="side">${side}</div></div>`
      );
    }).join('');

    return (
      `<div class="section-title"><span>Research slots</span><span>${d.research.length} / ${d.labSlots} busy</span></div>` +
      `<div class="slots">${slots.join('')}</div>` +
      `<p class="hint">Research keeps going while the game is closed. Finished research applies right away, even mid-run.</p>` +
      `<div class="section-title"><span>Research</span></div>` +
      labs
    );
  }

  private statsHTML(): string {
    const d = this.progress.data;
    const st = d.stats;
    const b = this.progress.bonuses();
    const s = computeStats(emptyLevels(), b);
    const row = (k: string, v: string) => `<tr><td>${k}</td><td>${v}</td></tr>`;
    const hours = st.playTime / 3600;
    return (
      `<div class="section-title"><span>Starting tower</span></div>` +
      `<table class="table">` +
      row('Damage', num(s.damage)) +
      row('Attack speed', `${s.attacksPerSec.toFixed(2)}/s`) +
      row('Range', String(Math.round(s.range))) +
      row('Crit chance', `${pct(s.critChance)} (x${s.critMult.toFixed(1)})`) +
      row('Multishot', pct(s.multishot)) +
      row('Health', fmt(s.maxHealth)) +
      row('Regen', `${num(s.regenPerSec)}/s`) +
      row('Defense', pct(s.defense)) +
      row('Cash multiplier', `x${s.cashMult.toFixed(2)}`) +
      row('Coin multiplier', `x${s.coinMult.toFixed(2)}`) +
      row('Starting cash', `$${fmt(b.startingCash)}`) +
      `</table>` +
      `<div class="section-title"><span>Lifetime</span></div>` +
      `<table class="table">` +
      row('Best wave', String(st.bestWave)) +
      row('Runs', fmt(st.runs)) +
      row('Enemies destroyed', fmt(st.totalKills)) +
      row('Coins earned', fmt(st.totalCoins)) +
      row('Game time', hours >= 1 ? `${hours.toFixed(1)} h` : `${Math.round(st.playTime / 60)} min`) +
      `</table>` +
      `<div class="danger-zone"><button id="reset-save" class="danger-ghost">Reset all progress</button></div>`
    );
  }
}
