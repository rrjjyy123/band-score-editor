import { model } from '@coderline/alphatab';
import { barFill } from './edit';
import { DRUM_KIT, kitForArticulation } from './drums';
import { chordPitchClasses } from './form';
import { notePitch } from './notes';
import type { Hint } from './review-state';
import { pitchName } from '../theory/pitch';

// 의심 마디 찾기: 인식 결과에서 '원본과 다를 것 같은 마디'를 골라 순서대로 내민다.
// 박자 검사(barFill)는 길이가 틀린 마디만 잡는다. 음 높이·빠진 음·밀린 드럼처럼 길이는 맞는 오류는
// 밴드 악보의 성질(같은 마디가 되풀이된다, 조 밖의 음은 드물다, 줄을 크게 건너뛰지 않는다)로 짐작한다.
// 확률 어림일 뿐이므로 고치지는 않고 까닭과 함께 보여 주기만 한다. 수치는 npm run bench-review로 잰다.

export type ReasonId = 'hint' | 'fill' | 'odd' | 'gap' | 'jump' | 'key' | 'tuplet' | 'grid' | 'chord';

export interface Reason {
  id: ReasonId;
  /** 사용자에게 보여 줄 까닭 */
  text: string;
  /** 0~1: 이 까닭만으로 틀렸을 것 같은 정도 */
  weight: number;
}

export interface Suspect {
  track: number;
  bar: number;
  /** 0~1. 까닭들을 합친 의심 정도 */
  score: number;
  reasons: Reason[];
}

/** 이 값 이상이면 검토 목록에 올린다 (bench-review로 정함) */
export const SUSPECT_THRESHOLD = 0.3;

interface Ev {
  /** 마디 안 시작 시각·길이 (tick, 4분음표 960) */
  at: number;
  dur: number;
  /** 음 높이(MIDI) 또는 드럼 키트 번호 */
  keys: number[];
  /** 줄 악기의 프렛 (같은 순서) */
  frets: number[];
  tied: boolean;
  tuplet: boolean;
}

interface BarInfo {
  index: number;
  events: Ev[];
  /** 울리는 음 (붙임줄로 이어진 것은 뺌) '시각:음' */
  hits: Set<string>;
  sig: string;
  key: number;
  chords: { at: number; name: string }[];
  /** 박자가 맞는 마디인지 */
  fill: number;
  length: number;
}

function barInfo(staff: model.Staff, bar: model.Bar): BarInfo {
  const events: Ev[] = [];
  const chords: BarInfo['chords'] = [];
  for (const v of bar.voices)
    for (const b of v.beats) {
      if (b.isEmpty || b.graceType !== model.GraceType.None) continue;
      if (b.chord?.name) chords.push({ at: b.playbackStart, name: b.chord.name });
      if (!b.notes.length) continue;
      const keys: number[] = [];
      const frets: number[] = [];
      for (const n of b.notes) {
        if (staff.isPercussion) {
          const a = staff.track.percussionArticulations[n.percussionArticulation];
          keys.push(a ? kitForArticulation(a) : -1);
        } else keys.push(notePitch(n));
        frets.push(n.isStringed ? n.fret : -1);
      }
      events.push({ at: b.playbackStart, dur: b.playbackDuration, keys, frets, tied: b.notes.every((n) => n.isTieDestination), tuplet: b.hasTuplet });
    }
  events.sort((a, b) => a.at - b.at);
  const hits = new Set<string>();
  for (const e of events) if (!e.tied) for (const k of e.keys) hits.add(`${e.at}:${k}`);
  const mb = bar.masterBar;
  return {
    index: bar.index,
    events,
    hits,
    sig: [...hits].sort().join(' '),
    key: bar.keySignature as number,
    chords,
    fill: barFill(bar),
    length: (mb.timeSignatureNumerator * 3840) / mb.timeSignatureDenominator,
  };
}

const beatLabel = (at: number) => {
  const beat = Math.floor(at / 960) + 1;
  const rest = at % 960;
  return `${beat}박${rest === 0 ? '' : rest === 480 ? ' 반' : ' 사이'}`;
};
const list = (bars: number[]) => bars.slice(0, 4).map((b) => b + 1).join('·') + (bars.length > 4 ? '…' : '');

/** 조표에 들어 있는 음인지 (장음계 7음) */
function inKey(pitch: number, key: number): boolean {
  const tonic = (((key * 7) % 12) + 12) % 12;
  return [0, 2, 4, 5, 7, 9, 11].includes((((pitch - tonic) % 12) + 12) % 12);
}

const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];

function staffReasons(staff: model.Staff): Map<number, Reason[]> {
  const out = new Map<number, Reason[]>();
  const add = (bar: number, r: Reason) => {
    const l = out.get(bar) ?? [];
    l.push(r);
    out.set(bar, l);
  };
  const drums = staff.isPercussion;
  const bars = staff.bars.map((b) => barInfo(staff, b));
  const sounding = bars.filter((b) => b.hits.size);
  const name = (k: number) => (drums ? (DRUM_KIT[k]?.name ?? '?') : pitchName(k));

  // 1. 박자가 안 맞음: 거의 틀림없는 오류
  for (const b of bars)
    if (b.fill !== 0) add(b.index, { id: 'fill', text: b.fill < 0 ? '박자가 모자랍니다' : '박자가 넘칩니다', weight: 0.95 });

  // 2. 여러 번 나오는 마디와 한두 음만 다름: 밴드 악보는 같은 마디가 되풀이되므로 홀로 조금 다른 마디는 잘못 읽었기 쉽다
  const groups = new Map<string, BarInfo[]>();
  for (const b of sounding) groups.set(b.sig, [...(groups.get(b.sig) ?? []), b]);
  const patterns = [...groups.values()].filter((g) => g.length >= 2 && g[0].hits.size >= 3);
  for (const g of groups.values()) {
    // 두 번 나온 마디는 일부러 다르게 적은 것일 수 있다 → 한 번만 나온 마디만 본다
    if (g.length > 1) continue;
    const b = g[0];
    let best: { diff: string[]; miss: string[]; extra: string[]; group: BarInfo[]; near: number } | null = null;
    for (const p of patterns) {
      if (Math.abs(p[0].hits.size - b.hits.size) > 2 || p[0].length !== b.length) continue;
      const miss = [...p[0].hits].filter((h) => !b.hits.has(h));
      const extra = [...b.hits].filter((h) => !p[0].hits.has(h));
      const n = miss.length + extra.length;
      if (n > 2 && !(n <= 4 && miss.length === extra.length && p[0].hits.size >= 8)) continue;
      if (n / Math.max(p[0].hits.size, b.hits.size) > 0.5) continue;
      const near = Math.min(...p.map((x) => Math.abs(x.index - b.index)));
      if (!best || n < best.diff.length || (n === best.diff.length && p.length > best.group.length)) best = { diff: [...miss, ...extra], miss, extra, group: p, near };
    }
    if (!best) continue;
    const { miss, extra, group } = best;
    const read = (h: string) => h.split(':').map(Number) as [number, number];
    const total = Math.max(group[0].hits.size, b.hits.size);
    // 많이 되풀이된 마디일수록, 다른 음이 적을수록 의심스럽다
    let w = 0.24 + Math.min(0.26, (group.length - 2) * 0.045) + Math.min(0.12, total * 0.01) - (best.diff.length - 1) * 0.06;
    let text = '';
    if (miss.length === 1 && extra.length === 1) {
      const [ma, mk] = read(miss[0]);
      const [ea, ek] = read(extra[0]);
      if (ma === ea) {
        text = `${beatLabel(ma)}이 ${name(ek)} (비슷한 마디는 ${name(mk)})`;
        const gap = Math.abs(mk - ek);
        // 오선에서 한 칸 차이는 흔한 오독, 크게 다르면 일부러 바꾼 선율이기 쉽다
        if (!drums) w += gap <= 2 ? 0.1 : gap <= 4 ? 0.02 : -0.06;
      } else if (mk === ek) {
        text = `${name(mk)}이 ${beatLabel(ea)} (비슷한 마디는 ${beatLabel(ma)})`;
        w += 0.08;
      } else text = `음 하나가 다릅니다 (${beatLabel(ea)} ${name(ek)})`;
    } else if (miss.length === 1 && !extra.length) {
      const [ma, mk] = read(miss[0]);
      text = `${beatLabel(ma)} ${name(mk)}이 없습니다`;
      w += 0.1;
    } else if (extra.length === 1 && !miss.length) {
      const [ea, ek] = read(extra[0]);
      text = `${beatLabel(ea)} ${name(ek)}이 더 있습니다`;
      // 드럼은 크래시처럼 한 대 더 치는 일이 잦다
      if (drums) w -= 0.1;
    } else text = `음 ${Math.max(miss.length, extra.length)}개가 다릅니다`;
    // 구절 끝(4마디마다)의 드럼 필인은 원래 다르다
    if (drums && (b.index + 1) % 4 === 0 && miss.length + extra.length > 1) w -= 0.12;
    if (w > 0.1) add(b.index, { id: 'odd', text: `${text} · ${list(group.map((x) => x.index))}마디와 비교`, weight: Math.min(0.75, w) });
  }

  // 3. 앞뒤로 계속 연주하는데 이 마디만 통째로 비어 있음 (단을 놓쳤을 때)
  for (let i = 1; i < bars.length - 1; i++) {
    if (bars[i].hits.size || bars[i].events.length) continue;
    let end = i;
    while (end + 1 < bars.length && !bars[end + 1].hits.size && !bars[end + 1].events.length) end++;
    const run = end - i + 1;
    const before = bars.slice(Math.max(0, i - 3), i).filter((b) => b.hits.size).length;
    const after = bars.slice(end + 1, end + 4).filter((b) => b.hits.size).length;
    if (run <= 2 && before >= 3 && after >= 3)
      for (let k = i; k <= end; k++) add(k, { id: 'gap', text: '앞뒤로 계속 연주하는데 이 마디만 비어 있습니다', weight: run === 1 ? 0.5 : 0.4 });
    i = end;
  }

  if (!drums) {
    // 4. 앞뒤 음과 동떨어진 음 (프렛 숫자·덧줄 오독)
    const seq = bars.flatMap((b) => b.events.filter((e) => !e.tied).map((e) => ({ bar: b.index, top: Math.max(...e.keys), low: Math.min(...e.keys), e })));
    seq.forEach((x, i) => {
      const around = [seq[i - 2], seq[i - 1], seq[i + 1], seq[i + 2]].filter(Boolean);
      if (around.length < 3) return;
      const m = median(around.map((a) => a.top));
      const spread = Math.max(...around.map((a) => a.top)) - Math.min(...around.map((a) => a.top));
      const d = Math.abs(x.top - m);
      if (d > 12 && spread <= 9) add(x.bar, { id: 'jump', text: `${beatLabel(x.e.at)} ${pitchName(x.top)}이 앞뒤 음과 동떨어져 있습니다`, weight: d > 16 ? 0.55 : 0.4 });
    });
    // 화음 안에서 한 음만 손이 닿지 않는 프렛
    for (const b of bars)
      for (const e of b.events) {
        const f = e.frets.filter((x) => x > 0);
        if (f.length < 2) continue;
        const span = Math.max(...f) - Math.min(...f);
        if (span >= 6) {
          add(b.index, { id: 'jump', text: `${beatLabel(e.at)} 화음은 손이 닿지 않습니다 (${Math.min(...f)}~${Math.max(...f)}프렛)`, weight: 0.6 });
          break;
        }
      }

    // 5. 조 밖의 음이 이 파트에서 거의 안 쓰임 (임시표 오독)
    const used = new Map<number, Set<number>>();
    for (const b of sounding) for (const e of b.events) for (const k of e.keys) used.set(k % 12, (used.get(k % 12) ?? new Set()).add(b.index));
    for (const b of sounding) {
      const odd = new Set<number>();
      for (const e of b.events)
        if (!e.tied)
          for (const k of e.keys) {
            if (inKey(k, b.key)) continue;
            const n = used.get(k % 12)!.size;
            // 코드에 들어 있는 음이면(세컨더리 도미넌트 등) 일부러 쓴 것
            const chord = [...b.chords].reverse().find((c) => c.at <= e.at);
            if (chord && chordPitchClasses(chord.name)?.has(k % 12)) continue;
            if (n <= Math.max(2, sounding.length * 0.03)) odd.add(k);
          }
      if (odd.size) add(b.index, { id: 'key', text: `조에 없는 음 ${[...odd].slice(0, 3).map((k) => pitchName(k)).join('·')} (이 파트에서 거의 안 나옴)`, weight: 0.34 });
    }
  }

  // 6. 셋잇단이 드문 파트에 홀로 있는 셋잇단 ('3'이 없는데 박자를 맞추려고 만든 것)
  const withTuplet = bars.filter((b) => b.events.some((e) => e.tuplet));
  if (withTuplet.length && withTuplet.length <= Math.max(2, sounding.length * 0.08))
    for (const b of withTuplet)
      if ((groups.get(b.sig)?.length ?? 1) === 1) add(b.index, { id: 'tuplet', text: '이 파트에 드문 셋잇단입니다. 원본에 3이 있는지 보세요', weight: withTuplet.length <= 3 ? 0.42 : 0.32 });

  // 7. 8분음표로 된 파트에 홀로 16분 자리로 어긋난 음 (리듬이 잘게 쪼개짐)
  const offGrid = (b: BarInfo) => b.events.some((e) => !e.tied && !e.tuplet && e.at % 480 !== 0);
  const fine = sounding.filter(offGrid);
  if (fine.length && fine.length <= sounding.length * 0.1)
    for (const b of fine) if ((groups.get(b.sig)?.length ?? 1) === 1) add(b.index, { id: 'grid', text: '이 파트에 드문 16분 자리 리듬입니다', weight: 0.3 });
  return out;
}

/** 베이스 첫 음이 적힌 코드의 음이 아님 */
function chordReasons(score: model.Score, out: Map<string, Reason[]>) {
  for (const t of score.tracks) {
    const st = t.staves[0];
    if (!st || st.isPercussion || !st.isStringed || st.tuning.length > 5) continue;
    const hit: { bar: number; text: string }[] = [];
    let judged = 0;
    for (let i = 0; i < score.masterBars.length; i++) {
      let chord: string | null = null;
      for (const o of score.tracks) {
        const c = o.staves[0]?.bars[i]?.voices[0]?.beats.find((b) => !b.isEmpty && b.graceType === model.GraceType.None);
        if (c?.chord?.name) chord ??= c.chord.name;
      }
      const first = st.bars[i]?.voices[0]?.beats.find((b) => b.graceType === model.GraceType.None);
      if (!chord || !first?.notes.length || first.notes[0].isTieDestination) continue;
      const pcs = chordPitchClasses(chord);
      if (!pcs) continue;
      judged++;
      const p = notePitch(first.notes[0]);
      if (!pcs.has(((p % 12) + 12) % 12)) hit.push({ bar: i, text: `첫 음 ${pitchName(p)}이 코드 ${chord}에 없습니다` });
    }
    // 카포·조바꿈으로 코드 이름이 통째로 다른 악보면 이 검사는 믿을 수 없다
    if (judged < 8 || hit.length > judged * 0.15) continue;
    for (const h of hit) {
      const k = `${t.index}/${h.bar}`;
      out.set(k, [...(out.get(k) ?? []), { id: 'chord', text: h.text, weight: 0.4 }]);
    }
  }
}

/** 의심 마디 전부 (문턱 아래 것까지 낮은 순서로 보려면 threshold = 0). 의심이 큰 순서가 아니라 트랙·마디 순서 */
export function findSuspects(score: model.Score, hints: Hint[] = [], threshold = SUSPECT_THRESHOLD): Suspect[] {
  const all = new Map<string, Reason[]>();
  for (const t of score.tracks)
    for (const st of t.staves)
      for (const [bar, rs] of staffReasons(st)) {
        const k = `${t.index}/${bar}`;
        all.set(k, [...(all.get(k) ?? []), ...rs]);
      }
  chordReasons(score, all);
  // 인식기가 남긴 증거 (오선과 TAB이 다름, 리듬을 어림함, 셋잇단으로 맞춤)
  for (const h of hints) all.set(`${h.track}/${h.bar}`, [...(all.get(`${h.track}/${h.bar}`) ?? []), { id: 'hint', text: h.text, weight: h.weight }]);
  const out: Suspect[] = [];
  for (const [k, rs] of all) {
    const [track, bar] = k.split('/').map(Number);
    // 같은 종류의 까닭은 가장 센 것 하나만
    const best = new Map<ReasonId, Reason>();
    for (const r of rs) if ((best.get(r.id)?.weight ?? 0) < r.weight) best.set(r.id, r);
    const reasons = [...best.values()].sort((a, b) => b.weight - a.weight);
    const s = 1 - reasons.reduce((p, r) => p * (1 - r.weight), 1);
    if (s >= threshold) out.push({ track, bar, score: s, reasons });
  }
  return out.sort((a, b) => a.track - b.track || a.bar - b.bar);
}
