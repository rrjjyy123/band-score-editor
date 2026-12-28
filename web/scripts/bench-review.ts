// 의심 마디 찾기(review.ts)의 성능을 잰다.
// 사용: npm run bench-review -- <벡터 PDF 인식 결과(.musicxml) 폴더> [--all] [--show 유형]
// 벡터 PDF 직접 읽기 결과는 원본과 거의 같으므로 '정답'으로 보고, 실제로 겪은 오류 유형(HANDOFF.md)을 마디에 심어 찾는지 본다.
// 심은 오류로 잰 값이라 실제 인식 결과에서의 성능과 똑같지는 않다. 곡을 반으로 나눠 '조정용'으로만 고치고 '채점용'은 확인만 한다.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { model, Settings } from '@coderline/alphatab';
import { barFill, lengthChanged } from '../src/score/edit';
import { articulationIndex, kitForArticulation } from '../src/score/drums';
import { notePitch, setPianoPitch } from '../src/score/notes';
import { findSuspects } from '../src/score/review';
import { loadRecognized } from '../src/score/omrfix';
import { cloneScore, tidyRecognized } from '../src/score/tracks';

const dir = process.argv[2];
if (!dir) throw new Error('사용법: npm run bench-review -- <인식 결과 폴더>');
const show = process.argv.includes('--show') ? process.argv[process.argv.indexOf('--show') + 1] : '';
const st = new Settings();

let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = <T>(a: T[]): T | undefined => a[Math.floor(rnd() * a.length)];
const D = model.Duration;

type Inject = (bar: model.Bar) => boolean;
const beatsOf = (bar: model.Bar) => bar.voices[0].beats;
const free = (n: model.Note) => !n.isTieDestination && !n.isTieOrigin;
const drums = (b: model.Bar) => b.staff.isPercussion;
const kitOf = (n: model.Note) => kitForArticulation(n.beat.voice.bar.staff.track.percussionArticulations[n.percussionArticulation]);
const rest = (d: model.Duration) => Object.assign(new model.Beat(), { duration: d });
const FRET: Record<number, number> = { 0: 9, 1: 7, 2: 7, 3: 8, 5: 6, 6: 5, 7: 1, 8: 3, 9: 0, 10: 0, 12: 2, 13: 16, 14: 4, 15: 5, 16: 13 };
/** 한 음 빼기: 화음이면 그 음만, 홑음이면 쉼표로 */
const dropNote = (n: model.Note) => n.beat.removeNote(n);

const TYPES: Record<string, Inject> = {
  '음 한 칸 틀림': (bar) => {
    if (drums(bar) || bar.staff.isStringed) return false;
    const n = pick(beatsOf(bar).flatMap((b) => b.notes).filter(free));
    if (!n) return false;
    setPianoPitch(n, notePitch(n) + (rnd() < 0.5 ? 2 : -2));
    return true;
  },
  '임시표 틀림': (bar) => {
    if (drums(bar) || bar.staff.isStringed) return false;
    const n = pick(beatsOf(bar).flatMap((b) => b.notes).filter(free));
    if (!n) return false;
    setPianoPitch(n, notePitch(n) + (rnd() < 0.5 ? 1 : -1));
    return true;
  },
  '프렛 틀림': (bar) => {
    if (!bar.staff.isStringed) return false;
    const n = pick(beatsOf(bar).flatMap((b) => b.notes).filter((x) => free(x) && FRET[x.fret] !== undefined && !x.isDead));
    if (!n) return false;
    n.fret = FRET[n.fret];
    return true;
  },
  '음 둘을 하나로': (bar) => {
    if (drums(bar)) return false;
    const bs = beatsOf(bar);
    const i = pick(bs.map((_, k) => k).filter((k) => k + 1 < bs.length && bs[k].duration === D.Eighth && bs[k + 1].duration === D.Eighth && !bs[k].dots && !bs[k + 1].dots && !bs[k].hasTuplet && !bs[k + 1].hasTuplet && bs[k].notes.length > 0 && bs[k + 1].notes.length > 0 && bs[k + 1].notes.every(free) && bs[k].notes.every(free)));
    if (i === undefined) return false;
    bs[i].duration = D.Quarter;
    lengthChanged(bs[i]);
    bar.voices[0].beats.splice(i + 1, 1);
    return true;
  },
  '음 하나 빠짐': (bar) => {
    if (drums(bar)) return false;
    const n = pick(beatsOf(bar).flatMap((b) => b.notes).filter(free));
    if (!n || beatsOf(bar).filter((b) => b.notes.length).length < 2) return false;
    dropNote(n);
    return true;
  },
  '마디 통째로 빔': (bar) => {
    if (beatsOf(bar).filter((b) => b.notes.length).length < 2 || bar.voices.some((v) => v.beats.some((b) => !b.notes.every(free)))) return false;
    for (const v of bar.voices) {
      v.beats.splice(0);
      v.addBeat(Object.assign(new model.Beat(), { isEmpty: true }));
    }
    return true;
  },
  '가짜 셋잇단': (bar) => {
    if (drums(bar)) return false;
    const bs = beatsOf(bar);
    const ok = (b?: model.Beat) => !!b && b.duration === D.Eighth && !b.dots && !b.hasTuplet && b.notes.length > 0 && b.notes.every(free);
    const i = pick(bs.map((_, k) => k).filter((k) => ok(bs[k]) && ok(bs[k + 1]) && ok(bs[k + 2])));
    if (i === undefined) return false;
    for (let k = i; k < i + 3; k++) (bs[k].tupletNumerator = 3), (bs[k].tupletDenominator = 2), lengthChanged(bs[k]);
    bar.voices[0].insertBeat(bs[i], rest(D.Eighth));
    return true;
  },
  '드럼 박 밀림': (bar) => {
    if (!drums(bar)) return false;
    const all = bar.voices.flatMap((v) => v.beats).flatMap((b) => b.notes).filter((n) => [0, 1].includes(kitOf(n)));
    const n = pick(all);
    if (!n) return false;
    const to = pick([n.beat.voice.beats[n.beat.index - 1], n.beat.voice.beats[n.beat.index + 1]].filter((b) => b && !b.isEmpty && !b.notes.some((x) => kitOf(x) === kitOf(n))));
    if (!to) return false;
    const m = new model.Note();
    m.percussionArticulation = n.percussionArticulation;
    dropNote(n);
    to.addNote(m);
    return true;
  },
  '드럼 음 빠짐': (bar) => {
    if (!drums(bar)) return false;
    const n = pick(bar.voices.flatMap((v) => v.beats).flatMap((b) => b.notes));
    if (!n) return false;
    dropNote(n);
    return true;
  },
  '크래시를 하이햇으로': (bar) => {
    if (!drums(bar)) return false;
    const n = pick(bar.voices.flatMap((v) => v.beats).flatMap((b) => b.notes).filter((x) => kitOf(x) === 6));
    if (!n) return false;
    n.percussionArticulation = articulationIndex(bar.staff.track, 3);
    return true;
  },
  '박자 길이 틀림': (bar) => {
    const b = pick(beatsOf(bar).filter((x) => x.notes.length && !x.dots && !x.hasTuplet));
    if (!b) return false;
    b.dots = 1;
    lengthChanged(b);
    return true;
  },
};

interface Tally { n: number; base: number; found: number }
const half = (song: string) => ([...song].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 0) % 2 ? '채점용' : '조정용');
const res: Record<string, { types: Record<string, Tally>; clean: number; alarm: number; reasons: Record<string, number>; kinds: Record<string, [number, number]> }> = {};
const t0 = Date.now();
let scan = 0;
const key = (s: { track: number; bar: number }) => `${s.track}/${s.bar}`;

for (const f of readdirSync(dir).filter((x) => x.endsWith('.musicxml')).sort()) {
  const song = f.replace(/\.musicxml$/, '').split(/\s*-\s*|\s+(기타|드럼|베이스|건반|키보드|보컬|멜로디|피아노)/)[0].trim() || f;
  const r = (res[half(song)] ??= { types: {}, clean: 0, alarm: 0, reasons: {}, kinds: {} });
  const s0 = loadRecognized(new Uint8Array(readFileSync(join(dir, f))), st, []);
  tidyRecognized(s0, { report: [] });
  const good = cloneScore(s0, st);
  const a = Date.now();
  const before = findSuspects(good);
  scan = Math.max(scan, Date.now() - a);
  const flagged = new Set(before.map(key));
  const ok = new Set<string>();
  for (const t of good.tracks)
    for (let i = 0; i < good.masterBars.length; i++) {
      if (t.staves.some((x) => barFill(x.bars[i]) !== 0)) continue;
      if (t.staves.every((x) => x.bars[i].voices.every((v) => v.beats.every((b) => !b.notes.length)))) continue;
      const kind = t.staves[0].isPercussion ? '드럼' : t.staves[0].isStringed ? 'TAB' : '오선';
      const k = (r.kinds[kind] ??= [0, 0]);
      r.clean++, k[0]++;
      if (flagged.has(`${t.index}/${i}`)) r.alarm++, k[1]++;
      else ok.add(`${t.index}/${i}`);
    }
  for (const x of before) for (const y of x.reasons) if (y.id !== 'fill') r.reasons[y.id] = (r.reasons[y.id] ?? 0) + 1;
  for (const [name, inject] of Object.entries(TYPES)) {
    const s = cloneScore(good, st);
    const hit: string[] = [];
    for (const t of s.tracks)
      for (let i = Math.floor(rnd() * 10); i < s.masterBars.length; i += 10 + Math.floor(rnd() * 4))
        if (ok.has(`${t.index}/${i}`) && inject(t.staves[0].bars[i])) hit.push(`${t.index}/${i}`);
    if (!hit.length) continue;
    const bad = cloneScore(s, st);
    const found = new Map(findSuspects(bad).map((x) => [key(x), x]));
    const y = (r.types[name] ??= { n: 0, base: 0, found: 0 });
    for (const h of hit) {
      const [ti, bi] = h.split('/').map(Number);
      y.n++;
      if (barFill(bad.tracks[ti].staves[0].bars[bi]) !== 0) y.base++;
      if (found.has(h)) y.found++;
      else if (show === name && rnd() < 0.1) console.log('못 찾음', f, bi + 1);
    }
  }
}
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '-');
for (const [h, r] of Object.entries(res).sort()) {
  const tot = Object.values(r.types).reduce((a, t) => ({ n: a.n + t.n, base: a.base + t.base, found: a.found + t.found }), { n: 0, base: 0, found: 0 });
  console.log(`\n[${h}] 멀쩡한 마디 ${r.clean}개 중 의심 ${r.alarm} (${pct(r.alarm, r.clean)})  ${Object.entries(r.kinds).map(([k, [n, a]]) => `${k} ${pct(a, n)}`).join(', ')}`);
  console.log('  의심한 까닭:', JSON.stringify(r.reasons));
  for (const [k, t] of Object.entries(r.types)) console.log(`  ${k.padEnd(12, ' ')} 심은 것 ${String(t.n).padStart(4)}  박자 검사만 ${pct(t.base, t.n).padStart(4)}  새 검사 ${pct(t.found, t.n).padStart(4)}`);
  console.log(`  합계 ${tot.n}: 박자 검사만 ${pct(tot.base, tot.n)} → 새 검사 ${pct(tot.found, tot.n)}`);
}
console.log(`\n걸린 시간 ${((Date.now() - t0) / 1000).toFixed(1)}초, 한 파일 검사 최대 ${scan}ms`);
