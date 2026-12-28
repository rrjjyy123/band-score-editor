import { model } from '@coderline/alphatab';
import { barText } from './textbar';

// 검토 상태: 어느 마디를 '원본과 맞음'으로 확인했는지, 인식기가 남긴 의심 증거는 무엇인지. .bscore에 함께 저장한다.
// 마디 번호만 기억하면 확인한 뒤 고친 마디도 '확인함'으로 남으므로, 확인할 때의 마디 내용(지문)을 같이 기억해
// 내용이 달라지면 저절로 다시 확인 대상이 된다(실행 취소로 되돌리면 확인도 되살아난다).
// 마디를 넣거나 지워 번호가 밀리면 앞뒤로 똑같은 부분을 맞춰 따라간다.

export interface Hint {
  /** 악보를 연 직후의 트랙·마디 순번 */
  track: number;
  bar: number;
  text: string;
  weight: number;
}

interface TrackState {
  name: string;
  /** 인식한 파일의 몇 번째 파트였는지 (원본에서 이 트랙 자리만 잘라 볼 때) */
  part?: number;
  /** 지금 마디마다의 지문 */
  now: string[];
  /** 확인할 때의 지문 (확인 안 했으면 '') */
  checked: string[];
  hints: ({ sig: string; text: string; weight: number } | null)[];
}

export interface ReviewMeta {
  tracks: { name: string; bars: number; part?: number; checked: Record<string, string>; hints: Record<string, [string, string, number]> }[];
}

/** 짧은 지문 (FNV-1a). 보안용이 아니라 같은 내용인지 보는 용도 */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

export const barSig = (track: model.Track, bar: number) => hash(track.staves.map((st) => (st.bars[bar] ? barText(st.bars[bar]) : '')).join(' / '));

export class ReviewState {
  private tracks: TrackState[] = [];

  /** 따라갈 것이 있는지 (확인한 마디나 의심 증거) */
  get active(): boolean {
    return this.tracks.some((t) => t.part !== undefined || t.checked.some(Boolean) || t.hints.some(Boolean));
  }

  /** 악보가 바뀔 때마다 부른다: 트랙 순서·이름·마디 수가 달라졌으면 따라간다 */
  /** 돌려주는 값: 지금 트랙마다 전의 몇 번째 트랙이었는지 (새 트랙은 -1) */
  sync(score: model.Score): number[] {
    const old = this.tracks;
    const taken = new Set<TrackState>();
    const sigs = score.tracks.map((t) => score.masterBars.map((_, i) => barSig(t, i)));
    const same = (o: TrackState, s: string[]) => s.reduce((n, x, i) => n + (o.now[i] === x ? 1 : 0), 0);
    // 이름이 같은 트랙끼리(여럿이면 내용이 더 비슷한 쪽), 이름을 바꿨으면 내용이 절반 넘게 같은 트랙
    const partner = score.tracks.map((t, ti) => {
      const named = old.filter((o) => o.name === t.name && !taken.has(o)).sort((a, b) => same(b, sigs[ti]) - same(a, sigs[ti]))[0];
      if (named) taken.add(named);
      return named;
    });
    const map: number[] = [];
    this.tracks = score.tracks.map((t, ti) => {
      const now = sigs[ti];
      const from = partner[ti] ?? old.find((o) => !taken.has(o) && same(o, now) > now.length / 2);
      const n = now.length;
      map.push(from ? old.indexOf(from) : -1);
      if (!from) return { name: t.name, now, checked: new Array(n).fill(''), hints: new Array(n).fill(null) };
      taken.add(from);
      let at = (i: number) => i;
      if (from.now.length !== n) {
        // 앞에서부터·뒤에서부터 같은 마디를 맞추고, 그 사이(넣거나 지운 곳)는 이어받지 않는다
        const m = from.now.length;
        let head = 0;
        while (head < Math.min(m, n) && from.now[head] === now[head]) head++;
        let tail = 0;
        while (tail < Math.min(m, n) - head && from.now[m - 1 - tail] === now[n - 1 - tail]) tail++;
        at = (i) => (i < head ? i : i >= n - tail ? i - n + m : -1);
      }
      return { name: t.name, part: from.part, now, checked: now.map((_, i) => from.checked[at(i)] ?? ''), hints: now.map((_, i) => from.hints[at(i)] ?? null) };
    });
    return map;
  }

  part(track: number): number | undefined {
    return this.tracks[track]?.part;
  }

  /** parts[i] = i번째 파트에서 나온 트랙 순번 (지워졌으면 -1) */
  setParts(parts: number[]) {
    parts.forEach((track, i) => track >= 0 && this.tracks[track] && (this.tracks[track].part ??= i));
  }

  isChecked(track: number, bar: number): boolean {
    const t = this.tracks[track];
    return !!t && !!t.checked[bar] && t.checked[bar] === t.now[bar];
  }

  /** 확인한 뒤 내용이 바뀐 마디인지 */
  isStale(track: number, bar: number): boolean {
    const t = this.tracks[track];
    return !!t && !!t.checked[bar] && t.checked[bar] !== t.now[bar];
  }

  check(track: number, bar: number, on: boolean) {
    const t = this.tracks[track];
    if (t && bar < t.now.length) t.checked[bar] = on ? t.now[bar] : '';
  }

  countChecked(): number {
    return this.tracks.reduce((n, t) => n + t.checked.reduce((k, c, i) => k + (c && c === t.now[i] ? 1 : 0), 0), 0);
  }

  setHints(hints: Hint[]) {
    for (const h of hints) {
      const t = this.tracks[h.track];
      if (!t || h.bar >= t.now.length) continue;
      const cur = t.hints[h.bar];
      if (!cur || cur.weight < h.weight) t.hints[h.bar] = { sig: t.now[h.bar], text: h.text, weight: h.weight };
    }
  }

  /** 아직 고치지 않은 마디의 증거만 (고쳤으면 사람이 이미 본 것) */
  hints(): Hint[] {
    return this.tracks.flatMap((t, track) => t.hints.flatMap((h, bar) => (h && h.sig === t.now[bar] ? [{ track, bar, text: h.text, weight: h.weight }] : [])));
  }

  toMeta(): ReviewMeta | undefined {
    const tracks = this.tracks.map((t) => ({
      name: t.name,
      bars: t.now.length,
      part: t.part,
      checked: Object.fromEntries(t.checked.flatMap((c, i) => (c ? [[i, c]] : []))),
      hints: Object.fromEntries(t.hints.flatMap((h, i) => (h ? [[i, [h.sig, h.text, h.weight] as [string, string, number]]] : []))),
    }));
    return tracks.some((t) => t.part !== undefined || Object.keys(t.checked).length || Object.keys(t.hints).length) ? { tracks } : undefined;
  }

  /** 파일에 저장된 상태를 지금 악보에 얹는다 */
  static from(score: model.Score, meta?: ReviewMeta): ReviewState {
    const r = new ReviewState();
    r.sync(score);
    meta?.tracks?.forEach((m, i) => {
      const t = r.tracks[i]?.name === m.name ? r.tracks[i] : r.tracks.find((x) => x.name === m.name);
      if (!t) return;
      t.part = m.part;
      for (const [k, v] of Object.entries(m.checked ?? {})) if (Number(k) < t.now.length) t.checked[Number(k)] = v;
      for (const [k, [sig, text, weight]] of Object.entries(m.hints ?? {})) if (Number(k) < t.now.length) t.hints[Number(k)] = { sig, text, weight };
    });
    return r;
  }
}
