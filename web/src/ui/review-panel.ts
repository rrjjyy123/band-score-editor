import { AlphaTabApi, LayoutMode, model, NotationElement, PlayerMode, Settings } from '@coderline/alphatab';
import type { Reason, Suspect } from '../score/review';
import { esc } from './dialog';
import { icon } from './icons';

// 검토 모드: 커서가 있는 마디의 원본 조각과 인식 결과를 위아래로 나란히 보여 주고, 의심 마디를 차례로 넘긴다.
// 악보를 처음부터 끝까지 눈으로 훑는 대신, 틀렸을 것 같은 마디부터 Enter로 하나씩 끝내게 하는 것이 목적이다.

/** 원본 조각의 가장 큰 높이 (px) */
const CROP_HEIGHT = 165;

export type ReviewOrder = 'worst' | 'score';

export interface ReviewView {
  track: number;
  bar: number;
  trackName: string;
  suspects: Suspect[];
  isChecked: (track: number, bar: number) => boolean;
  /** 확인한 뒤 고쳐서 다시 볼 마디 */
  isStale: (track: number, bar: number) => boolean;
  checkedCount: number;
  trackNames: string[];
  /** 박자가 안 맞는 마디라 자동 맞춤을 쓸 수 있는지 */
  canFit: boolean;
}

/** 원본에서 잘라 온 마디 그림: src는 단 전체 폭, x0~x1은 그 안에서 이 마디의 가로 자리(0~1) */
export interface Crop {
  src: string;
  x0: number;
  x1: number;
  exact: boolean;
}

export interface ReviewActions {
  confirm(): void;
  uncheck(): void;
  go(dir: 1 | -1): void;
  jump(track: number, bar: number): void;
  listen(): void;
  fit(): void;
  close(): void;
  pickSource(): void;
  /** 이 마디의 원본 조각. 원본이 없으면 null, 마디 자리를 모르면 'unknown' */
  crop(track: number, bar: number): Promise<Crop | 'unknown' | null>;
}

const level = (s: number) => (s >= 0.7 ? 'high' : s >= 0.45 ? 'mid' : 'low');
const LEVEL_NAME = { high: '많이 의심', mid: '의심', low: '조금 의심' } as const;

/** 의심 마디를 볼 순서대로 */
export function ordered(suspects: Suspect[], order: ReviewOrder): Suspect[] {
  return order === 'worst' ? [...suspects].sort((a, b) => b.score - a.score || a.track - b.track || a.bar - b.bar) : suspects;
}

export class ReviewPanel {
  order: ReviewOrder = 'score';
  private mini: AlphaTabApi | null = null;
  private miniTimer = 0;
  private cropKey = '';
  private listKey = '';

  constructor(
    private readonly el: HTMLElement,
    private readonly act: ReviewActions,
    private readonly base: Settings,
  ) {
    try {
      if (localStorage.getItem('band-score.reviewOrder') === 'worst') this.order = 'worst';
    } catch {
      /* 기억 못 해도 된다 */
    }
    el.innerHTML = `<div class="rv-head">
        <div class="rv-title"><b>검토</b><span id="rvCount" role="status"></span></div>
        <button class="icon-btn" data-rv="close" title="검토 끝내기 (F7)" aria-label="검토 끝내기">${icon('x')}</button>
        <div class="rv-bar"><i id="rvFill"></i></div>
      </div>
      <div class="rv-body">
        <div class="rv-where"><span id="rvWhere"></span><span id="rvLevel" class="rv-level"></span></div>
        <ul class="rv-reasons" id="rvReasons"></ul>
        <figure class="rv-fig"><figcaption>원본</figcaption><div class="rv-crop" id="rvCrop"></div></figure>
        <figure class="rv-fig"><figcaption>지금 악보</figcaption><div class="rv-mini"><div id="rvMini"></div></div></figure>
      </div>
      <div class="rv-actions">
          <button class="primary" data-rv="confirm" id="rvConfirm"></button>
          <button data-rv="listen" title="이 마디만 이 트랙 소리로 듣기 (Shift+Space)">${icon('play')}<span>듣기</span></button>
          <button data-rv="fit" id="rvFit" title="모자라면 쉼표를 채우고, 넘치면 셋잇단으로 바꾸거나 뒤를 자릅니다 (F9)">${icon('wand')}<span>박자 맞춤</span></button>
          <span class="grow"></span>
          <button class="icon-btn" data-rv="prev" title="앞 의심 마디 (Shift+F8)" aria-label="앞 의심 마디">${icon('up')}</button>
          <button class="icon-btn" data-rv="next" title="확인하지 않고 다음 의심 마디 (F8)" aria-label="다음 의심 마디">${icon('down')}</button>
      </div>
      <div class="rv-list-head"><span>다르면 왼쪽 악보에서 고치고 <kbd>Enter</kbd></span>
        <div class="seg" role="group" aria-label="순서"><button data-order="score">악보 순</button><button data-order="worst">의심 큰 순</button></div></div>
      <div class="rv-list" id="rvList"></div>
`;
    el.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-rv], [data-order], [data-bar]');
      if (!t) return;
      if (t.dataset.order) {
        this.order = t.dataset.order as ReviewOrder;
        try {
          localStorage.setItem('band-score.reviewOrder', this.order);
        } catch {
          /* 기억 못 해도 된다 */
        }
        if (this.last) this.update(this.last);
        return;
      }
      if (t.dataset.bar) return this.act.jump(Number(t.dataset.track), Number(t.dataset.bar));
      switch (t.dataset.rv) {
        case 'close':
          return this.act.close();
        case 'confirm':
          return t.dataset.undo ? this.act.uncheck() : this.act.confirm();
        case 'listen':
          return this.act.listen();
        case 'fit':
          return this.act.fit();
        case 'prev':
          return this.act.go(-1);
        case 'next':
          return this.act.go(1);
        case 'pick':
          return this.act.pickSource();
      }
    });
  }

  get visible() {
    return !this.el.hidden;
  }

  show(on: boolean) {
    this.el.hidden = !on;
    this.cropKey = '';
    this.listKey = '';
  }

  private last: ReviewView | null = null;

  private $<T extends HTMLElement>(id: string) {
    return this.el.querySelector<T>('#' + id)!;
  }

  update(v: ReviewView) {
    this.last = v;
    if (!this.visible) return;
    const left = v.suspects.filter((s) => !v.isChecked(s.track, s.bar));
    const total = left.length + v.checkedCount;
    this.$('rvCount').textContent = left.length ? `남은 마디 ${left.length} · 확인 ${v.checkedCount}` : `의심 마디를 모두 봤습니다 · 확인 ${v.checkedCount}`;
    this.$('rvFill').style.width = `${total ? (v.checkedCount / total) * 100 : 100}%`;

    const cur = v.suspects.find((s) => s.track === v.track && s.bar === v.bar);
    const done = v.isChecked(v.track, v.bar);
    this.$('rvWhere').innerHTML = `<b>${v.bar + 1}마디</b> ${esc(v.trackName)}`;
    const lv = this.$('rvLevel');
    lv.className = `rv-level ${done ? 'ok' : cur ? level(cur.score) : 'none'}`;
    lv.textContent = done ? '확인함' : cur ? LEVEL_NAME[level(cur.score)] : '의심 없음';
    const reasons: Pick<Reason, 'text'>[] = [...(v.isStale(v.track, v.bar) ? [{ text: '확인한 뒤에 고친 마디입니다' }] : []), ...(cur?.reasons ?? [])];
    this.$('rvReasons').innerHTML = reasons.length ? reasons.map((r) => `<li>${esc(r.text)}</li>`).join('') : '<li class="none">이 마디에서는 이상한 점을 찾지 못했습니다.</li>';

    const ok = this.$<HTMLButtonElement>('rvConfirm');
    if (done) ok.dataset.undo = '1';
    else delete ok.dataset.undo;
    ok.innerHTML = done ? `${icon('undo')}<span>확인 취소</span>` : `${icon('check')}<span>원본과 같음</span><kbd>Enter</kbd>`;
    ok.classList.toggle('primary', !done);
    this.$('rvFit').hidden = !v.canFit;

    this.drawList(v, left);
    void this.drawCrop(v);
    this.drawMini(v);
  }

  private drawList(v: ReviewView, left: Suspect[]) {
    this.el.querySelectorAll<HTMLElement>('[data-order]').forEach((b) => b.classList.toggle('on', b.dataset.order === this.order));
    const box = this.$('rvList');
    const items = ordered(left, this.order);
    const key = this.order + items.map((s) => `${s.track}/${s.bar}/${s.score.toFixed(2)}/${s.reasons[0]?.text}`).join();
    if (key !== this.listKey) {
      this.listKey = key;
      box.innerHTML = items.length
        ? items
            .map(
              (s) => `<button class="rv-item" data-track="${s.track}" data-bar="${s.bar}"><i class="dot ${level(s.score)}" title="${LEVEL_NAME[level(s.score)]}"></i>
          <span class="n">${s.bar + 1}</span><span class="t">${esc(v.trackNames[s.track] ?? '')}</span><span class="r">${esc(s.reasons[0]?.text ?? '')}</span></button>`,
            )
            .join('') + '<p class="rv-foot">짐작으로 고른 목록입니다. 여기 없는 마디도 틀릴 수 있으니 끝나면 소리로 한 번 들어 보세요.</p>'
        : `<div class="rv-empty">${icon('check')}<b>남은 의심 마디가 없습니다</b><span>처음부터 한 번 들어 보고 저장하세요.</span></div>`;
    }
    box.querySelectorAll('.rv-item.on').forEach((e) => e.classList.remove('on'));
    const on = box.querySelector<HTMLElement>(`.rv-item[data-track="${v.track}"][data-bar="${v.bar}"]`);
    on?.classList.add('on');
    if (on) box.scrollTop = on.offsetTop - (box.clientHeight - on.offsetHeight) / 2;
  }

  private async drawCrop(v: ReviewView) {
    const key = `${v.track}/${v.bar}`;
    if (key === this.cropKey) return;
    this.cropKey = key;
    const box = this.$('rvCrop');
    const crop = await this.act.crop(v.track, v.bar).catch(() => null);
    // 기다리는 사이 다른 마디로 갔으면 버린다
    if (this.cropKey !== key) return;
    if (!crop || crop === 'unknown') {
      box.className = 'rv-crop empty';
      box.innerHTML = crop
        ? '<span>원본에서 이 마디의 자리를 모릅니다. 원본 보기(F6)로 쪽 전체를 보세요.</span>'
        : `<span>연결된 원본이 없습니다.</span><button data-rv="pick">원본 고르기</button>`;
      return;
    }
    // 마디 앞뒤를 조금 남겨 어디인지 알 수 있게 하고, 옆 마디는 흐리게 덮는다
    const pad = 0.02;
    const a = Math.max(0, crop.x0 - pad);
    const b = Math.min(1, crop.x1 + pad);
    const w = b - a;
    box.className = 'rv-crop';
    box.innerHTML = `<div class="rv-window"><img alt="원본 ${v.bar + 1}마디" src="${crop.src}" style="width:${100 / w}%;margin-left:${(-a / w) * 100}%">
      <i style="left:0;width:${((crop.x0 - a) / w) * 100}%"></i><i style="right:0;width:${((b - crop.x1) / w) * 100}%"></i></div>
      ${crop.exact ? '' : '<small>예전에 인식한 파일이라 마디 자리는 어림입니다.</small>'}`;
    // 넓은 마디는 칸 너비에, 세로로 긴 마디(오선 + TAB)는 높이에 맞춘다
    const img = box.querySelector('img')!;
    const fit = () => (box.querySelector<HTMLElement>('.rv-window')!.style.width = `min(100%, ${Math.round((CROP_HEIGHT * img.naturalWidth * w) / img.naturalHeight)}px)`);
    if (img.complete && img.naturalWidth) fit();
    else img.onload = fit;
  }

  /** 지금 악보의 그 마디만 크게 그린다 */
  private drawMini(v: ReviewView) {
    clearTimeout(this.miniTimer);
    this.miniTimer = window.setTimeout(() => {
      if (!this.visible) return;
      this.mini ??= this.makeMini();
      const s = this.mini.settings;
      s.display.startBar = v.bar + 1;
      s.display.barCount = 1;
      this.mini.updateSettings();
      const score = this.score();
      if (score?.tracks[v.track]) this.mini.renderScore(score, [v.track]);
    }, 60);
  }

  /** 그릴 악보 (app이 넣어 준다) */
  score: () => model.Score | null = () => null;

  private makeMini(): AlphaTabApi {
    const s = new Settings();
    s.core.engine = 'svg';
    s.core.fontDirectory = this.base.core.fontDirectory;
    s.core.enableLazyLoading = false;
    s.player.playerMode = PlayerMode.Disabled;
    s.display.layoutMode = LayoutMode.Horizontal;
    s.display.scale = 0.74;
    s.display.padding = [10, 0, 10, 0];
    s.display.firstSystemPaddingTop = 0;
    s.display.lastSystemPaddingBottom = 0;
    for (const e of [NotationElement.TrackNames, NotationElement.ScoreCopyright, NotationElement.EffectTempo]) s.notation.elements.set(e, false);
    const from = this.base.display.resources;
    for (const k of ['staffLineColor', 'barSeparatorColor', 'mainGlyphColor', 'secondaryGlyphColor'] as const) s.display.resources[k] = from[k];
    return new AlphaTabApi(this.$('rvMini'), s);
  }
}
