import { AlphaTabApi, model } from '@coderline/alphatab';
import { esc, toast } from './dialog';
import { icon } from './icons';

// 연습: 어려운 구간만 되풀이하며 점점 빠르게, 내 파트는 작게·빼고 듣기. 악보 내용은 바꾸지 않고 듣는 방식만 바꾼다.

export type PartMode = 'normal' | 'quiet' | 'off';
const GAIN: Record<PartMode, number> = { normal: 1, quiet: 0.3, off: 0 };

export interface Ramp {
  on: boolean;
  /** 시작·목표 빠르기(%), 몇 번 되풀이할 때마다 몇 % 올릴지 */
  start: number;
  target: number;
  every: number;
  step: number;
}

/** n번째 되풀이(0부터)에서 쓸 빠르기(%) */
export function rampSpeed(r: Ramp, n: number): number {
  if (!r.on) return 100;
  const v = r.start + Math.floor(n / Math.max(1, r.every)) * r.step;
  return r.start <= r.target ? Math.min(r.target, v) : r.start;
}

export interface PracticeHost {
  score(): model.Score;
  /** 악보에서 고른 구간 (없으면 커서 마디) */
  selection(): { from: number; to: number };
  setSpeed(percent: number): void;
  applyMixer(): void;
  showRange(range: { from: number; to: number } | null): void;
  saveAudio(): void;
}

export class Practice {
  range: { from: number; to: number } | null = null;
  ramp: Ramp = { on: false, start: 60, target: 100, every: 2, step: 5 };
  part = 0;
  mode: PartMode = 'normal';
  private rounds = 0;

  constructor(
    private readonly el: HTMLElement,
    private readonly api: AlphaTabApi,
    private readonly host: PracticeHost,
  ) {
    el.innerHTML = `
      <div class="pr-group"><b>구간</b>
        <input type="number" id="prFrom" min="1" aria-label="첫 마디"><span>~</span><input type="number" id="prTo" min="1" aria-label="끝 마디"><span>마디</span>
        <button id="prUse" title="악보에서 끌거나 Shift+←→로 고른 마디를 반복 구간으로">고른 마디로</button>
        <button id="prClear" title="구간을 풀고 곡 전체를 재생">풀기</button></div>
      <div class="pr-group"><label class="switch"><input type="checkbox" id="prRamp"><i></i><b>점점 빠르게</b></label>
        <span class="pr-ramp"><input type="number" id="prStart" min="20" max="150" step="5" aria-label="시작 빠르기"><span>%에서</span>
        <input type="number" id="prEvery" min="1" max="20" aria-label="반복 횟수"><span>번마다</span>
        <input type="number" id="prStep" min="1" max="30" aria-label="올릴 빠르기"><span>%씩</span>
        <input type="number" id="prTarget" min="20" max="200" step="5" aria-label="목표 빠르기"><span>%까지</span></span></div>
      <div class="pr-group"><b>내 파트</b><select id="prPart" aria-label="내 파트"></select>
        <div class="seg" role="group" aria-label="내 파트 소리"><button data-mode="normal">같이</button><button data-mode="quiet">작게</button><button data-mode="off">빼기</button></div></div>
      <span class="pr-now" id="prNow" role="status"></span>
      <button id="prSave">${icon('download')}<span>반주 음원 저장</span></button>`;
    const num = (id: string) => el.querySelector<HTMLInputElement>('#' + id)!;
    const readRange = () => this.setRange({ from: Number(num('prFrom').value) - 1, to: Number(num('prTo').value) - 1 });
    num('prFrom').onchange = readRange;
    num('prTo').onchange = readRange;
    el.querySelector<HTMLButtonElement>('#prUse')!.onclick = () => this.setRange(host.selection());
    el.querySelector<HTMLButtonElement>('#prClear')!.onclick = () => this.setRange(null);
    el.querySelector<HTMLButtonElement>('#prSave')!.onclick = () => host.saveAudio();
    const readRamp = () => {
      const v = (id: string, d: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number(num(id).value)) || d));
      this.ramp = { on: num('prRamp').checked, start: v('prStart', 60, 20, 150), target: v('prTarget', 100, 20, 200), every: v('prEvery', 2, 1, 20), step: v('prStep', 5, 1, 30) };
      if (this.ramp.on && !this.range) this.setRange(host.selection());
      if (!this.ramp.on) host.setSpeed(100);
      this.restartRamp();
      this.draw();
    };
    for (const id of ['prRamp', 'prStart', 'prEvery', 'prStep', 'prTarget']) num(id).onchange = readRamp;
    el.querySelector<HTMLSelectElement>('#prPart')!.onchange = (e) => {
      this.part = Number((e.target as HTMLSelectElement).value);
      host.applyMixer();
      this.draw();
    };
    el.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach(
      (b) =>
        (b.onclick = () => {
          this.mode = b.dataset.mode as PartMode;
          host.applyMixer();
          this.draw();
        }),
    );
    // 반복 재생은 구간 끝에 닿을 때마다 '끝남'을 한 번씩 알리고 처음으로 돌아간다 → 그때 센다
    api.playerFinished.on(() => {
      if (!this.visible || !this.range || !api.isLooping) return;
      this.rounds++;
      if (this.ramp.on) host.setSpeed(rampSpeed(this.ramp, this.rounds));
      this.drawNow();
    });
    api.playerStateChanged.on((e) => {
      if (e.stopped && this.visible) this.restartRamp();
      this.drawNow();
    });
  }

  get visible() {
    return !this.el.hidden;
  }

  show(on: boolean) {
    if (on === this.visible) return;
    this.el.hidden = !on;
    if (on) {
      // 악보에서 구간을 골라 놓고 열었으면 바로 그 구간으로
      const s = this.host.selection();
      if (!this.range && s.to > s.from) this.setRange(s);
      this.draw();
    } else {
      if (this.ramp.on) this.host.setSpeed(100);
      this.ramp = { ...this.ramp, on: false };
      this.mode = 'normal';
      this.setRange(null);
      this.host.applyMixer();
    }
  }

  /** 새 악보를 열었을 때 */
  reset() {
    this.range = null;
    this.mode = 'normal';
    this.part = 0;
    this.rounds = 0;
    this.ramp = { ...this.ramp, on: false };
    this.api.isLooping = false;
    if (this.visible) this.draw();
  }

  /** 믹서에 곱할 이 트랙의 음량 */
  gain(track: number): number {
    return this.visible && track === this.part ? GAIN[this.mode] : 1;
  }

  setRange(r: { from: number; to: number } | null) {
    const n = this.host.score().masterBars.length;
    if (r) {
      const a = Math.min(n - 1, Math.max(0, Math.round(r.from) || 0));
      const b = Math.min(n - 1, Math.max(0, Math.round(r.to) || 0));
      r = { from: Math.min(a, b), to: Math.max(a, b) };
    }
    this.range = r;
    this.api.isLooping = !!r;
    this.applyRange();
    this.restartRamp();
    this.host.showRange(r);
    this.draw();
  }

  /** 구간을 재생 위치(tick)로. 도돌이표가 있으면 첫 마디가 처음 나온 뒤에 끝 마디가 처음 나오는 곳까지 */
  ticks(): { startTick: number; endTick: number } | null {
    const cache = this.api.tickCache;
    const bars = this.api.score?.masterBars;
    if (!this.range || !cache || !bars?.[this.range.to]) return null;
    const startTick = cache.getMasterBarStart(bars[this.range.from]);
    const endTick = cache.getMasterBarStart(bars[this.range.to]) + bars[this.range.to].calculateDuration();
    return endTick > startTick ? { startTick, endTick } : null;
  }

  /** 다시 그리면 재생 데이터가 새로 만들어지므로 그때마다 다시 건다 */
  applyRange() {
    const t = this.ticks();
    this.api.playbackRange = t;
    if (t) this.api.tickPosition = t.startTick;
  }

  private restartRamp() {
    this.rounds = 0;
    // 점점 빠르게를 안 쓰면 사용자가 정한 재생 빠르기를 건드리지 않는다
    if (this.visible && this.ramp.on) this.host.setSpeed(rampSpeed(this.ramp, 0));
    this.drawNow();
  }

  draw() {
    if (!this.visible) return;
    const score = this.host.score();
    const q = <T extends HTMLElement>(id: string) => this.el.querySelector<T>('#' + id)!;
    const set = (id: string, v: number | string) => {
      const i = q<HTMLInputElement>(id);
      if (document.activeElement !== i) i.value = String(v);
    };
    set('prFrom', this.range ? this.range.from + 1 : '');
    set('prTo', this.range ? this.range.to + 1 : '');
    q<HTMLInputElement>('prFrom').placeholder = '1';
    q<HTMLInputElement>('prTo').placeholder = String(score.masterBars.length);
    q<HTMLButtonElement>('prClear').disabled = !this.range;
    q<HTMLInputElement>('prRamp').checked = this.ramp.on;
    this.el.classList.toggle('ramp-on', this.ramp.on);
    set('prStart', this.ramp.start);
    set('prTarget', this.ramp.target);
    set('prEvery', this.ramp.every);
    set('prStep', this.ramp.step);
    if (this.part >= score.tracks.length) this.part = 0;
    q('prPart').innerHTML = score.tracks.map((t) => `<option value="${t.index}" ${t.index === this.part ? 'selected' : ''}>${esc(t.name)}</option>`).join('');
    this.el.querySelectorAll<HTMLElement>('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === this.mode));
    this.drawNow();
  }

  private drawNow() {
    const now = this.el.querySelector('#prNow');
    if (!now) return;
    now.textContent = this.range ? `${this.rounds + 1}번째${this.ramp.on ? ` · ${rampSpeed(this.ramp, this.rounds)}%` : ''}` : '';
  }

  /** 구간 없이 반복만 켤 때 알림 */
  static hint() {
    toast('곡 전체를 반복합니다. 구간만 반복하려면 연습을 켜고 마디를 정하세요.');
  }
}
