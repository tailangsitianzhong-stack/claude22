import type { PlayerController } from './game/player';

/**
 * スマホ用の操作UI（横画面）。
 *   左端下   ：仮想スティック（移動。大きく倒すと走る。壁登り中は上下左右）
 *   右端下   ：ジャンプボタン
 *   その上   ：スキルボタン（既存の 5 つ。長押しスキルもそのまま動く）
 *   画面のそれ以外の場所をドラッグ：視点（カメラ）を回す
 */

const params = new URLSearchParams(location.search);
export const isTouch =
  params.get('touch') === '1' ||
  (params.get('touch') !== '0' && (matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window));

export class TouchUI {
  readonly el: HTMLElement;

  constructor(private player: PlayerController, host: HTMLElement) {
    document.body.classList.add('touch');
    this.el = document.createElement('div');
    this.el.id = 'touch';
    this.el.innerHTML = `
      <div id="look"></div>
      <div id="stick"><div class="ring"></div><div class="knob"></div></div>
      <button id="jump" type="button"><span>ジャンプ</span></button>
      <button id="fs" type="button" aria-label="全画面">⛶</button>
      <div id="rotate"><div>端末を横向きにしてください</div></div>`;
    host.appendChild(this.el);
    this.setupLook();
    this.setupStick();
    this.setupJump();
    this.setupFullscreen();
    // ブラウザの長押しメニュー・ピンチ拡大・スクロールを止める
    for (const t of ['touchstart', 'touchmove'] as const) {
      this.el.addEventListener(t, (e) => e.preventDefault(), { passive: false });
    }
    addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** 画面のあいている場所をドラッグして視点を回す */
  private setupLook() {
    const look = this.el.querySelector('#look') as HTMLElement;
    let id = -1, lx = 0, ly = 0;
    look.addEventListener('pointerdown', (e) => {
      if (id >= 0) return;
      id = e.pointerId; lx = e.clientX; ly = e.clientY;
      look.setPointerCapture(id);
    });
    look.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      this.player.look((e.clientX - lx) * 0.0052, (e.clientY - ly) * 0.0042);
      lx = e.clientX; ly = e.clientY;
    });
    const end = (e: PointerEvent) => { if (e.pointerId === id) id = -1; };
    look.addEventListener('pointerup', end);
    look.addEventListener('pointercancel', end);
  }

  /** 左下の仮想スティック。触った位置にかかわらず、リングの中心を基準に倒す */
  private setupStick() {
    const stick = this.el.querySelector('#stick') as HTMLElement;
    const knob = stick.querySelector('.knob') as HTMLElement;
    let id = -1;
    const R = () => stick.clientWidth / 2;
    const apply = (e: PointerEvent) => {
      const r = stick.getBoundingClientRect();
      let dx = e.clientX - (r.left + r.width / 2);
      let dy = e.clientY - (r.top + r.height / 2);
      const max = R() * 0.8;
      const d = Math.hypot(dx, dy);
      if (d > max) { dx = (dx / d) * max; dy = (dy / d) * max; }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      let x = dx / max, y = -dy / max;
      const mag = Math.hypot(x, y);
      if (mag < 0.14) { x = 0; y = 0; } else { const k = (mag - 0.14) / (1 - 0.14) / mag; x *= k; y *= k; }
      this.player.touchMove.x = x;
      this.player.touchMove.y = y;
      stick.classList.toggle('on', x !== 0 || y !== 0);
    };
    stick.addEventListener('pointerdown', (e) => {
      if (id >= 0) return;
      id = e.pointerId;
      stick.setPointerCapture(id);
      apply(e);
    });
    stick.addEventListener('pointermove', (e) => { if (e.pointerId === id) apply(e); });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = -1;
      knob.style.transform = '';
      this.player.touchMove.x = 0;
      this.player.touchMove.y = 0;
      stick.classList.remove('on');
    };
    stick.addEventListener('pointerup', end);
    stick.addEventListener('pointercancel', end);
  }

  private setupJump() {
    const jump = this.el.querySelector('#jump') as HTMLElement;
    jump.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      jump.classList.add('down');
      this.player.jumpPress();
    });
    const up = () => jump.classList.remove('down');
    jump.addEventListener('pointerup', up);
    jump.addEventListener('pointercancel', up);
    jump.addEventListener('pointerleave', up);
  }

  private setupFullscreen() {
    const fs = this.el.querySelector('#fs') as HTMLElement;
    fs.addEventListener('click', () => {
      const d = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
      if (document.fullscreenElement) document.exitFullscreen?.();
      else (d.requestFullscreen?.() ?? d.webkitRequestFullscreen?.());
      (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> })?.lock?.('landscape')?.catch(() => {});
    });
  }
}
