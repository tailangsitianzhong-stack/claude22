import * as THREE from 'three';
import type { PlayerController } from '../player';
import type { CollisionWorld } from '../collision';
import type { FX } from '../fx/fx';
import type { Townsfolk } from '../npc';

/**
 * スキルの共通部分。
 * 1 つの属性（マグマ・光…）につきスキルは 5 つ：
 *   スロット 0 = 移動スキル（画面右下のいちばん下）
 *   スロット 1〜4 = 攻撃スキル（上へいくほど威力・規模が大きい）
 */

export interface SkillCtx {
  player: PlayerController;
  camera: THREE.PerspectiveCamera;
  scene: THREE.Scene;
  col: CollisionWorld;
  fx: FX;
  folk: Townsfolk;
}

export abstract class Skill {
  abstract readonly name: string;
  abstract readonly desc: string;
  abstract readonly icon: string; // SVG（currentColor で塗る）
  readonly implemented: boolean = true;
  cooldown = 2;
  cd = 0;
  /** 発動中（他のスキルを受け付けない時間） */
  busy = 0;
  /** 発動できたら true */
  abstract cast(ctx: SkillCtx): boolean;
  update(_dt: number, _ctx: SkillCtx) {}
  /** 長押しで使うスキル：押している間 cast 済みの状態が続き、離すと release が呼ばれる */
  holdable = false;
  release(_ctx: SkillCtx) {}
  /** スロットに表示する短い状態（溜め数など） */
  status(): string { return ''; }
  /** 読み込み時に一度だけ（光源などシーンに置いておくもの） */
  init(_ctx: SkillCtx) {}
}

/** まだ作っていないスロット */
export class EmptySkill extends Skill {
  readonly implemented = false;
  readonly icon = `<svg viewBox="0 0 64 64"><rect x="18" y="28" width="28" height="22" rx="3" fill="currentColor"/><path d="M24 28v-6a8 8 0 0 1 16 0v6" stroke="currentColor" stroke-width="5" fill="none"/></svg>`;
  constructor(readonly name: string, readonly desc = 'まだ作っていません') { super(); }
  cast() { return false; }
}

const KEYS = ['Q', '1', '2', '3', '4'];
const CODES = ['KeyQ', 'Digit1', 'Digit2', 'Digit3', 'Digit4'];

export class SkillSet {
  readonly el: HTMLElement;
  private slotEls: { root: HTMLElement; cd: HTMLElement; num: HTMLElement }[] = [];
  private toastEl: HTMLElement;
  private toastT = 0;

  constructor(readonly element: { name: string; color: string }, readonly skills: Skill[], private ctx: SkillCtx, parent: HTMLElement) {
    // 右下に縦に積む：上がスロット 4（最大）、下がスロット 0（移動）
    this.el = document.createElement('div');
    this.el.id = 'skills';
    this.el.style.setProperty('--el', element.color);
    const badge = document.createElement('div');
    badge.className = 'el-badge';
    badge.textContent = element.name;
    this.el.appendChild(badge);
    for (let i = skills.length - 1; i >= 0; i--) {
      const s = skills[i];
      const root = document.createElement('div');
      root.className = `slot s${i}${s.implemented ? '' : ' locked'}${i === 0 ? ' move' : ''}`;
      root.innerHTML = `
        <div class="label"><b>${s.name}</b><span>${s.desc}</span></div>
        <div class="btn">
          <div class="icon">${s.icon}</div>
          <div class="cd"></div><div class="num"></div>
          <kbd>${KEYS[i]}</kbd>
        </div>`;
      const btn = root.querySelector('.btn')!;
      btn.addEventListener('pointerdown', (e) => { e.stopPropagation(); this.trigger(i); });
      for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) btn.addEventListener(ev, () => this.release(i));
      this.el.appendChild(root);
      this.slotEls[i] = { root, cd: root.querySelector('.cd') as HTMLElement, num: root.querySelector('.num') as HTMLElement };
    }
    this.toastEl = document.createElement('div');
    this.toastEl.className = 'skill-toast';
    this.el.appendChild(this.toastEl);
    parent.appendChild(this.el);
    for (const s of skills) s.init(ctx);

    addEventListener('keydown', (e) => {
      if (!ctx.player.active || e.repeat) return;
      const i = CODES.indexOf(e.code);
      if (i >= 0) { e.preventDefault(); this.trigger(i); }
    });
    addEventListener('keyup', (e) => { const i = CODES.indexOf(e.code); if (i >= 0) this.release(i); });
    addEventListener('blur', () => this.skills.forEach((_, i) => this.release(i)));
    // 視点を固定中は左クリックでスロット 1（基本の攻撃）
    addEventListener('mousedown', (e) => {
      if (!ctx.player.active || e.button !== 0) return;
      if (document.pointerLockElement) this.trigger(1);
    });
    addEventListener('mouseup', (e) => { if (e.button === 0) this.release(1); });
  }

  get busy() { return this.skills.some((s) => s.busy > 0); }

  trigger(i: number) {
    const s = this.skills[i];
    if (!s) return;
    if (!s.implemented) { this.toast(`${s.name}：まだ作っていません`); return; }
    if (s.cd > 0 || this.busy) return;
    // 壁に貼り付いている間・乗り移り中は、移動スキル（ON/OFF）以外は使えない
    if (i !== 0 && this.ctx.player.climber.active) return;
    if (s.cast(this.ctx)) {
      if (!s.holdable) s.cd = s.cooldown;
      const r = this.slotEls[i].root;
      r.classList.remove('fired');
      void r.offsetWidth;
      r.classList.add('fired');
    }
  }

  release(i: number) {
    const s = this.skills[i];
    if (s?.holdable) s.release(this.ctx);
  }

  private toast(t: string) {
    this.toastEl.textContent = t;
    this.toastEl.classList.add('show');
    this.toastT = 1.6;
  }

  update(dt: number) {
    if (this.toastT > 0) {
      this.toastT -= dt;
      if (this.toastT <= 0) this.toastEl.classList.remove('show');
    }
    this.el.classList.toggle('inactive', !this.ctx.player.active);
    this.skills.forEach((s, i) => {
      s.cd = Math.max(0, s.cd - dt);
      s.busy = Math.max(0, s.busy - dt);
      s.update(dt, this.ctx);
      const e = this.slotEls[i];
      const k = s.cooldown > 0 ? s.cd / s.cooldown : 0;
      e.cd.style.setProperty('--k', String(k));
      e.root.classList.toggle('cooling', s.cd > 0);
      const st = s.cd > 0 ? s.cd.toFixed(1) : s.status();
      e.num.textContent = st;
      e.root.classList.toggle('holding', s.cd <= 0 && st !== '');
    });
  }
}
