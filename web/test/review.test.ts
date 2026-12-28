import { model, Settings } from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { findSuspects } from '../src/score/review';
import { ReviewState } from '../src/score/review-state';
import { createDemo, createTemplate } from '../src/score/template';
import * as tr from '../src/score/tracks';
import { countInSamples, toWav } from '../src/score/audio-export';
import { rampSpeed } from '../src/ui/practice';
import { barSpan, cleanSource, mapSystems, type SourceSystem } from '../src/ui/source-view';

const settings = new Settings();
const demo = () => tr.cloneScore(createDemo(settings), settings);
const setFret = (s: model.Score, bar: number, fret: number) => void (s.tracks[0].staves[0].bars[bar].voices[0].beats[0].notes[0].fret = fret);

describe('검토 상태', () => {
  it('확인한 뒤 고치면 다시 대상이 되고, 되돌리면 확인도 되살아난다', () => {
    const s = demo();
    const r = new ReviewState();
    r.sync(s);
    r.check(0, 1, true);
    expect(r.isChecked(0, 1)).toBe(true);
    const was = s.tracks[0].staves[0].bars[1].voices[0].beats[0].notes[0].fret;
    setFret(s, 1, was + 4);
    r.sync(s);
    expect([r.isChecked(0, 1), r.isStale(0, 1), r.countChecked()]).toEqual([false, true, 0]);
    setFret(s, 1, was);
    r.sync(s);
    expect(r.isChecked(0, 1)).toBe(true);
  });

  it('저장했다 다시 열어도 확인·증거·파트 순번이 남는다', () => {
    const s = demo();
    const r = new ReviewState();
    r.sync(s);
    r.setParts([2, -1, 0]);
    r.check(1, 2, true);
    r.setHints([{ track: 0, bar: 3, text: '까닭', weight: 0.5 }]);
    const back = ReviewState.from(tr.cloneScore(s, settings), JSON.parse(JSON.stringify(r.toMeta())));
    expect(back.isChecked(1, 2)).toBe(true);
    expect(back.hints()).toEqual([{ track: 0, bar: 3, text: '까닭', weight: 0.5 }]);
    expect([back.part(0), back.part(2)]).toEqual([2, 0]);
  });

  it('트랙 순서를 바꾸거나 지우면 어느 트랙이 어디로 갔는지 알려 준다', () => {
    const s = demo();
    const r = new ReviewState();
    r.sync(s);
    r.check(1, 0, true);
    s.tracks.splice(0, 1);
    s.tracks.forEach((t, i) => (t.index = i));
    expect(r.sync(s)).toEqual([1, 2, 3]);
    expect(r.isChecked(0, 0)).toBe(true);
  });

  it('인식기가 남긴 증거는 의심 마디로 나온다', () => {
    const s = demo();
    const plain = findSuspects(s).length;
    const list = findSuspects(s, [{ track: 0, bar: 0, text: '오선과 TAB이 다름', weight: 0.6 }]);
    expect(list.length).toBe(plain + 1);
    expect(list.find((x) => x.track === 0 && x.bar === 0)?.reasons.map((x) => x.text)).toContain('오선과 TAB이 다름');
  });
});

describe('의심 마디 찾기', () => {
  it('빈 악보에서는 아무것도 의심하지 않는다', () => {
    expect(findSuspects(createTemplate({ title: 't', tempo: 100, bars: 8, numerator: 4, denominator: 4, key: 0, parts: ['bass'] }, settings))).toEqual([]);
  });
  it('예제 악보(손으로 만든 바른 악보)에서 의심이 거의 없다', () => {
    expect(findSuspects(demo()).length).toBeLessThanOrEqual(1);
  });
});

describe('원본 자리', () => {
  const sys: SourceSystem[] = [
    [0, 0.1, 0.3, 0, 3, [0.1, 0.4, 0.7, 0.95], { '0': [0.1, 0.18], '1': [0.2, 0.3] }],
    [0, 0.4, 0.6, 3, 2, [0.1, 0.5, 0.95]],
  ];
  it('마디의 가로 자리: 경계를 알면 그대로, 모르면 고르게 어림', () => {
    expect(barSpan(sys[0], 1)).toEqual([0.4, 0.7]);
    const [a, b] = barSpan([0, 0, 1, 0, 2], 1);
    expect(a).toBeCloseTo(0.52);
    expect(b).toBeCloseTo(0.96);
  });
  it('밴드 총보로 옮길 때 마디 경계와 파트 자리도 따라간다', () => {
    const out = mapSystems(sys, [null, 1, 2, 3]);
    expect(out[0].slice(3, 6)).toEqual([1, 2, [0.4, 0.7, 0.95]]);
    expect(out[0][6]).toEqual(sys[0][6]);
    expect(out[1].slice(3, 6)).toEqual([3, 1, [0.1, 0.5]]);
  });
});

describe('연습·음원', () => {
  it('점점 빠르게: 정한 번수마다 올리고 목표에서 멈춘다', () => {
    const r = { on: true, start: 60, target: 100, every: 2, step: 15 };
    expect([0, 1, 2, 3, 4, 6, 20].map((n) => rampSpeed(r, n))).toEqual([60, 60, 75, 75, 90, 100, 100]);
    expect(rampSpeed({ ...r, on: false }, 5)).toBe(100);
  });
  it('WAV: 머리글과 길이가 맞고, 넘치는 소리는 찌그러지지 않게 줄인다', () => {
    const w = toWav([Float32Array.from([2, -2, 1, 0])]);
    const v = new DataView(w.buffer);
    expect(new TextDecoder().decode(w.subarray(0, 4))).toBe('RIFF');
    expect([v.getUint16(22, true), v.getUint32(24, true), v.getUint32(40, true), w.length]).toEqual([2, 44100, 8, 52]);
    const x = new Int16Array(w.buffer, 44);
    expect(x[0]).toBe(-x[1]);
    expect(x[0] / x[2]).toBeCloseTo(2, 2);
    expect(x[0]).toBeLessThan(32767);
  });
  it('시작 전 세기: 박 수만큼 딱 소리, 길이는 한 마디', () => {
    const c = countInSamples(4, 0.5);
    expect(c.length).toBe(4 * 22050 * 2);
    for (let b = 0; b < 4; b++) expect(Math.max(...c.subarray(b * 44100, b * 44100 + 2000))).toBeGreaterThan(0.3);
    expect(Math.max(...c.subarray(20000, 44000))).toBeLessThan(0.01);
  });
});

describe('저장된 원본 정보', () => {
  it('마디 경계·파트 자리까지 든 단을 버리지 않는다 (다섯 칸만 받으면 다시 열 때 원본 자리가 사라진다)', () => {
    const full: SourceSystem = [0, 0.1, 0.2, 0, 2, [0.1, 0.5, 0.9], { '0': [0.1, 0.15] }];
    const old: SourceSystem = [0, 0.3, 0.4, 2, 2];
    const src = cleanSource({ path: 'C:\\a\\b.pdf', systems: [full, old, ['x'], null] });
    expect(src).toEqual({ path: 'C:\\a\\b.pdf', name: 'b.pdf', systems: [full, old] });
    expect(cleanSource('pdf-omr-vector')).toBeNull();
  });
});
