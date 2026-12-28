/**
 * 재생 소리(사운드폰트) 준비.
 *
 * 악기 파일(sf3)의 표본은 Ogg Vorbis로 압축돼 있는데 alphaTab은 이것을 자바스크립트로 풀어서, 밴드 곡 하나에 10초 넘게 걸리고
 * 그동안 재생 단추를 눌러도 소리가 안 났다. 여기서는 그 곡에 쓰는 악기의 표본만 브라우저의 내장 디코더로 풀어
 * 압축하지 않은 사운드폰트(sf2)로 다시 엮어 넘긴다. 새 악기가 나오면 그 악기만 더 푼다.
 */
import { midi, type model } from '@coderline/alphatab';
import { getHost } from '../bridge';

const PERCUSSION_BANK = 128;
/** 쓰지 않는 악기를 치워 두는 자리 (아무도 고르지 않는 bank 번호) */
const PARKED_BANK = 99;
const GEN_INSTRUMENT = 41;
const GEN_SAMPLE = 53;
/** sf2 규격: 표본 뒤에 빈 자리 46개 */
const GUARD = 46;

interface Chunk {
  id: string;
  /** 내용이 시작하는 자리와 길이 */
  at: number;
  size: number;
}

export interface Programs {
  /** 쓰는 악기 번호 (드럼 빼고) */
  melodic: Set<number>;
  /** 고른 bank 번호 (보통 0뿐). 다른 bank의 피아노는 매우 커서 안 쓰면 풀지 않는다 */
  banks: Set<number>;
  /** 쓰는 드럼 세트 번호 (0 = 기본 세트, 메트로놈 소리도 여기 있음) */
  drums: Set<number>;
}

export class SoundBank {
  private readonly view: DataView;
  private readonly smpl: Chunk;
  private readonly pdta: Map<string, Chunk>;
  /** 이미 푼 표본 (표본 번호 → 16비트 소리) */
  private readonly pcm = new Map<number, Int16Array>();

  /** only: 이 악기 번호만 내놓는다 (다른 파일의 빈 곳만 채우는 보조 파일) */
  constructor(
    private readonly bytes: Uint8Array<ArrayBuffer>,
    private readonly only?: number[],
  ) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (this.tag(0) !== 'RIFF' || this.tag(8) !== 'sfbk') throw new Error('사운드폰트 파일이 아닙니다');
    const lists = this.chunks(12, bytes.length).filter((c) => c.id === 'LIST');
    const inside = (name: string) => {
      const l = lists.find((c) => this.tag(c.at) === name);
      if (!l) throw new Error(`사운드폰트에 ${name}이(가) 없습니다`);
      return new Map(this.chunks(l.at + 4, l.at + l.size).map((c) => [c.id, c]));
    };
    this.smpl = inside('sdta').get('smpl')!;
    this.pdta = inside('pdta');
  }

  private tag(at: number): string {
    return String.fromCharCode(...this.bytes.subarray(at, at + 4));
  }

  private chunks(from: number, to: number): Chunk[] {
    const out: Chunk[] = [];
    for (let p = from; p + 8 <= to; ) {
      const size = this.view.getUint32(p + 4, true);
      out.push({ id: this.tag(p), at: p + 8, size });
      p += 8 + size + (size & 1);
    }
    return out;
  }

  /** 묶음 목록(phdr·inst 등)에서 i번째가 가리키는 다음 단계의 시작 번호 */
  private index(id: string, item: number, i: number, offset: number): number {
    return this.view.getUint16(this.pdta.get(id)!.at + i * item + offset, true);
  }

  /** 이 악기들이 쓰는 표본 번호 */
  samplesFor(p: Programs): Set<number> {
    const out = new Set<number>();
    const presets = this.pdta.get('phdr')!.size / 38 - 1;
    for (let i = 0; i < presets; i++) {
      const program = this.index('phdr', 38, i, 20);
      const bank = this.index('phdr', 38, i, 22);
      const drum = bank === PERCUSSION_BANK;
      if (!drum && !p.banks.has(bank)) continue;
      if (this.only && (drum || !this.only.includes(program))) continue;
      if (!(drum ? p.drums : p.melodic).has(program)) continue;
      for (const inst of this.generators('pbag', 'pgen', this.index('phdr', 38, i, 24), this.index('phdr', 38, i + 1, 24), GEN_INSTRUMENT)) {
        for (const s of this.generators('ibag', 'igen', this.index('inst', 22, inst, 20), this.index('inst', 22, inst + 1, 20), GEN_SAMPLE)) out.add(s);
      }
    }
    return out;
  }

  private generators(bag: string, gen: string, from: number, to: number, oper: number): number[] {
    const out: number[] = [];
    if (from >= to) return out;
    const end = this.index(bag, 4, to, 0);
    for (let g = this.index(bag, 4, from, 0); g < end; g++) if (this.index(gen, 4, g, 0) === oper) out.push(this.index(gen, 4, g, 2));
    return out;
  }

  /** 아직 풀지 않은 표본이 있는가 */
  missing(p: Programs): number[] {
    return [...this.samplesFor(p)].filter((s) => !this.pcm.has(s));
  }

  /** 필요한 표본을 풀어 지금까지 푼 것 전부로 sf2를 만든다 */
  async build(p: Programs): Promise<Uint8Array> {
    const todo = this.missing(p);
    const base = this.pdta.get('shdr')!.at;
    await Promise.all(
      todo.map(async (s) => {
        const h = base + s * 46;
        const [start, end, , , rate] = [20, 24, 28, 32, 36].map((o) => this.view.getUint32(h + o, true));
        const type = this.view.getUint16(h + 44, true);
        if (!(type & 16)) {
          this.pcm.set(s, new Int16Array(this.bytes.slice(this.smpl.at + start * 2, this.smpl.at + end * 2).buffer));
          return;
        }
        // 표본과 같은 표본율로 풀어야 다시 뽑기(resample) 없이 원래 길이·반복 자리가 그대로다
        const ctx = new OfflineAudioContext(1, 1, rate);
        const ogg = this.bytes.slice(this.smpl.at + start, this.smpl.at + end);
        const length = openEnd(ogg);
        const audio = await ctx.decodeAudioData(ogg.buffer);
        this.pcm.set(s, toInt16(audio.getChannelData(0).subarray(0, length)));
      }),
    );
    return this.write();
  }

  /** 보조 파일이면 내놓지 않을 악기를 치운다. alphaTab은 겹치는 악기를 나중에 넣은 파일에서 고르므로, 안 치우면 기본 파일의 악기를 다 덮는다 */
  private presetHeads(c: Chunk): Uint8Array {
    const out = this.bytes.slice(c.at, c.at + c.size);
    if (!this.only) return out;
    const v = new DataView(out.buffer);
    for (let h = 0; h + 38 < c.size; h += 38) {
      if (v.getUint16(h + 22, true) !== 0 || !this.only.includes(v.getUint16(h + 20, true))) v.setUint16(h + 22, PARKED_BANK, true);
    }
    return out;
  }

  private write(): Uint8Array {
    const shdr = this.pdta.get('shdr')!;
    const heads = this.bytes.slice(shdr.at, shdr.at + shdr.size);
    const hv = new DataView(heads.buffer);
    let total = 0;
    for (const x of this.pcm.values()) total += x.length + GUARD;
    const wave = new Int16Array(total);
    let at = 0;
    for (let s = 0; s < shdr.size / 46 - 1; s++) {
      const h = s * 46;
      const x = this.pcm.get(s);
      const type = hv.getUint16(h + 44, true);
      if (!x) {
        // 안 쓰는 표본: 빈 소리
        for (const o of [20, 24, 28, 32]) hv.setUint32(h + o, 0, true);
      } else {
        // 압축된 파일의 반복 자리는 표본 처음부터 센 값이고, sf2는 전체 소리에서의 자리다
        const from = type & 16 ? 0 : hv.getUint32(h + 20, true);
        const loop = [28, 32].map((o) => hv.getUint32(h + o, true) - from);
        wave.set(x, at);
        hv.setUint32(h + 20, at, true);
        hv.setUint32(h + 24, at + x.length, true);
        hv.setUint32(h + 28, at + loop[0], true);
        hv.setUint32(h + 32, at + loop[1], true);
        at += x.length + GUARD;
      }
      hv.setUint16(h + 44, (type & ~16) || 1, true);
    }
    const body = (c: Chunk) => (c.id === 'shdr' ? heads : c.id === 'phdr' ? this.presetHeads(c) : this.bytes.subarray(c.at, c.at + c.size));
    const sdta = list('sdta', [['smpl', new Uint8Array(wave.buffer)]]);
    const pdta = list('pdta', [...this.pdta.values()].map((c) => [c.id, body(c)]));
    return chunk('RIFF', [ascii('sfbk'), sdta, pdta]);
  }
}

/**
 * 마지막 묶음의 '끝' 표시를 지우고 원래 길이를 돌려준다.
 * 브라우저 디코더는 이 표시가 있으면 짧은 표본의 끝 조각(백여 개)을 버리는데, 그러면 반복 구간이 잘려 피아노가 딱 끊긴다
 */
function openEnd(ogg: Uint8Array): number {
  const v = new DataView(ogg.buffer, ogg.byteOffset, ogg.byteLength);
  let last = 0;
  let size = 0;
  for (let p = 0; p + 27 <= ogg.length; p += size) {
    const n = ogg[p + 26];
    size = 27 + n;
    for (let i = 0; i < n; i++) size += ogg[p + 27 + i];
    last = p;
  }
  const page = ogg.subarray(last, last + size);
  page[5] &= ~4;
  page.fill(0, 22, 26);
  let crc = 0;
  for (const b of page) crc = (crc << 8) ^ CRC[(crc >>> 24) ^ b];
  v.setUint32(last + 22, crc >>> 0, true);
  return v.getUint32(last + 6, true);
}

/** Ogg 묶음 검사값(CRC-32, 0x04c11db7) 표 */
const CRC = Array.from({ length: 256 }, (_, i) => {
  let r = i << 24;
  for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
  return r;
});

function toInt16(x: Float32Array): Int16Array {
  const out = new Int16Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = Math.max(-1, Math.min(1, x[i])) * 32767;
  return out;
}

const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const list = (name: string, items: [string, Uint8Array][]) => chunk('LIST', [ascii(name), ...items.map(([id, b]) => chunk(id, [b]))]);

function chunk(id: string, parts: Uint8Array[]): Uint8Array {
  const size = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(8 + size + (size & 1));
  out.set(ascii(id));
  new DataView(out.buffer).setUint32(4, size, true);
  let at = 8;
  for (const p of parts) out.set(p, at), (at += p.length);
  return out;
}

/** 기본 악기 파일(FluidR3)에서 소리가 안 나거나 거의 안 나서 보조 파일(sonivox) 것을 쓰는 악기 */
export const FROM_AUX = [0, 1, 3, 23, 96];

/**
 * 악기 번호마다의 크기 보정. FluidR3는 악기끼리 크기가 들쭉날쭉해서(드라이브 기타는 핑거 베이스의 1/6) 합주에서 기타가 묻힌다.
 * 같은 악절을 sonivox와 FluidR3로 만들어 잰 크기(RMS)의 비율 (2026-12-22, 0.4~5배로 제한)
 */
const GAINS = [
  1, 1, 5, 1, 5, 3.6, 5, 4, 4.6, 2.1, 1, 1.1, 2.1, 1.5, 1.2, 5,
  1.7, 1.1, 1.7, 2.2, 4.2, 5, 2.7, 1, 1.9, 3.4, 5, 0.4, 0.4, 2.7, 3.2, 5,
  0.9, 1.2, 0.9, 1.3, 1, 1, 4.8, 1.6, 3.8, 2.9, 1.8, 5, 2.9, 0.5, 1.4, 0.8,
  2.5, 2.7, 5, 5, 2.7, 3.1, 1.9, 1.6, 0.8, 1, 0.9, 2, 0.9, 1.1, 5, 5,
  0.9, 0.7, 1.3, 1.9, 4.7, 5, 3.2, 5, 5, 5, 3.9, 2, 0.6, 1.7, 1.6, 0.4,
  2.2, 2.9, 0.5, 0.6, 0.8, 0.5, 5, 1.2, 5, 4.8, 1.3, 1.4, 5, 1.2, 1, 5,
  1, 1.4, 2.3, 5, 2, 4.3, 3.5, 5, 0.6, 0.8, 2.7, 0.5, 2.8, 1.9, 1.6, 1.2,
  1.2, 3.2, 0.7, 4.8, 1.3, 1.2, 0.5, 2.1, 1.2, 0.4, 2.4, 0.8, 0.8, 1.1, 0.7, 0.4,
];
const DRUM_GAIN = 0.6;

export function soundGain(track: model.Track): number {
  if (getHost()?.player?.soundFont) return 1;
  return track.staves[0]?.isPercussion ? DRUM_GAIN : (GAINS[track.playbackInfo.program] ?? 1);
}

/** 재생 데이터(midi)에서 쓰는 악기 */
export function programsOf(file: midi.MidiFile): Programs {
  const p: Programs = { melodic: new Set(), banks: new Set([0]), drums: new Set([0]) };
  for (const e of file.events) {
    if (e.type === midi.MidiEventType.ControlChange) {
      const c = e as midi.ControlChangeEvent;
      if (c.controller === midi.ControllerType.BankSelectCoarse || c.controller === midi.ControllerType.BankSelectFine) p.banks.add(c.value).add(c.value << 7);
    }
    if (e.type !== midi.MidiEventType.ProgramChange) continue;
    const c = e as midi.ProgramChangeEvent;
    (c.channel === 9 ? p.drums : p.melodic).add(c.program);
  }
  return p;
}

/** 앱의 소리: 기본 악기 파일 + 보조 파일(기본 파일에 없는 악기)을 필요한 만큼씩 풀어 재생기에 넣는다 */
export class SoundLoader {
  private banks: Promise<SoundBank[]> | null = null;
  private wanted: Programs | null = null;
  private running: Promise<void> | null = null;
  /** 지금 곡에 필요한 소리가 다 들어갔는가 */
  ready = false;

  constructor(
    private readonly files: { url: string; only?: number[] }[],
    /** i번째 파일의 소리를 재생기에 넣는다 (i=0이면 있던 것을 바꾸고, 그다음은 덧붙인다) */
    private readonly put: (data: Uint8Array, append: boolean) => void,
    private readonly onState: (state: 'loading' | 'ready' | 'failed', error?: unknown) => void,
  ) {}

  /** 이 악기들이 소리 나게 한다. 이미 다 있으면 아무 일도 안 한다 */
  need(p: Programs) {
    this.wanted = p;
    this.running ??= this.run().finally(() => (this.running = null));
  }

  private async run() {
    try {
      this.banks ??= Promise.all(
        this.files.map(async (f) => {
          const r = await fetch(f.url);
          if (!r.ok) throw new Error(`소리 파일을 읽지 못했습니다 (${r.status})`);
          return new SoundBank(new Uint8Array(await r.arrayBuffer()), f.only);
        }),
      );
      // 준비하는 사이에 다른 곡을 열었으면 그 곡 것까지 이어서 준비한다
      while (this.wanted) {
        const p = this.wanted;
        this.wanted = null;
        const banks = await this.banks;
        if (this.ready && banks.every((b) => !b.missing(p).length)) continue;
        this.ready = false;
        this.onState('loading');
        const data = await Promise.all(banks.map((b) => b.build(p)));
        data.forEach((d, i) => this.put(d, i > 0));
        this.ready = true;
      }
      this.onState('ready');
    } catch (e) {
      this.banks = null;
      this.ready = false;
      this.onState('failed', e);
    }
  }
}
