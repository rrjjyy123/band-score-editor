import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SoundBank, type Programs } from '../src/score/soundbank';

// 브라우저 디코더 대신: 받은 Ogg가 온전한지만 보고 표본율·길이가 맞는 빈 소리를 돌려준다
const g = globalThis as Record<string, unknown>;
const before = g.OfflineAudioContext;
beforeAll(() => {
  g.OfflineAudioContext = class {
    async decodeAudioData(buf: ArrayBuffer) {
      const b = new Uint8Array(buf);
      expect(String.fromCharCode(...b.subarray(0, 4))).toBe('OggS');
      return { getChannelData: () => new Float32Array(400_000).fill(0.5) };
    }
  };
});
afterAll(() => void (g.OfflineAudioContext = before));

const load = (f: string, only?: number[]) => new SoundBank(new Uint8Array(readFileSync(new URL(`../public/soundfont/${f}`, import.meta.url))), only);
const need = (melodic: number[]): Programs => ({ melodic: new Set(melodic), banks: new Set([0]), drums: new Set([0]) });

describe('소리 준비', () => {
  it('쓰는 악기의 표본만 고르고, 새 악기가 나오면 그만큼만 더 푼다', async () => {
    const b = load('FluidR3Mono_GM.sf3');
    const first = b.missing(need([29]));
    expect(first.length).toBeGreaterThan(20);
    expect(first.length).toBeLessThan(150);
    await b.build(need([29]));
    expect(b.missing(need([29]))).toEqual([]);
    expect(b.missing(need([29, 33])).length).toBeLessThan(20);
    expect(b.missing(need([29, 33])).length).toBeGreaterThan(0);
  });

  it('만든 sf2를 다시 읽을 수 있고, 표본은 압축이 풀린 채 반복 자리가 표본 안에 있다', async () => {
    const out = new SoundBank((await load('FluidR3Mono_GM.sf3').build(need([33]))) as Uint8Array<ArrayBuffer>) as unknown as {
      pdta: Map<string, { at: number; size: number }>;
      smpl: { size: number };
      view: DataView;
      samplesFor(p: Programs): Set<number>;
    };
    const used = out.samplesFor(need([33]));
    expect(used.size).toBeGreaterThan(0);
    for (const s of used) {
      const h = out.pdta.get('shdr')!.at + s * 46;
      const [start, end, from, to] = [20, 24, 28, 32].map((o) => out.view.getUint32(h + o, true));
      expect(out.view.getUint16(h + 44, true) & 16).toBe(0);
      expect(end).toBeGreaterThan(start);
      expect(end * 2).toBeLessThanOrEqual(out.smpl.size);
      expect(from).toBeGreaterThanOrEqual(start);
      expect(to).toBeLessThanOrEqual(end);
    }
  });

  it('보조 파일은 맡은 악기만 내놓는다 (기본 파일의 악기를 덮지 않게)', async () => {
    const out = new SoundBank((await load('sonivox.sf3', [0, 1, 3]).build(need([0, 29]))) as Uint8Array<ArrayBuffer>) as unknown as {
      pdta: Map<string, { at: number; size: number }>;
      view: DataView;
    };
    const p = out.pdta.get('phdr')!;
    const live: number[] = [];
    for (let h = p.at; h + 38 < p.at + p.size; h += 38) if (out.view.getUint16(h + 22, true) !== 99) live.push(out.view.getUint16(h + 20, true));
    expect(live.sort()).toEqual([0, 1, 3]);
  });
});
