import { soundGain } from './soundbank';
import { AlphaTabApi, midi, model, Settings, synth } from '@coderline/alphatab';

// 반주 음원 만들기: 고른 트랙만, 고른 빠르기로 소리를 만들어 WAV 파일로. 재생하듯 기다리지 않고 한꺼번에 계산한다.

export const SAMPLE_RATE = 44100;

export interface AudioOptions {
  /** 소리를 낼 트랙 */
  tracks: number[];
  /** 빠르기 배율 (1 = 악보대로) */
  speed: number;
  metronome: boolean;
  /** 시작 전에 한 마디 세기 */
  countIn: boolean;
  /** 재생 위치(tick) 구간. 없으면 곡 전체 */
  range?: { startTick: number; endTick: number };
}

interface Exporter {
  initialize(o: synth.AudioExportOptions, m: midi.MidiFile, sync: unknown[], pitches: Map<number, number>): Promise<void>;
  render(ms: number): Promise<{ samples: Float32Array; currentTime: number; endTime: number } | undefined>;
  destroy(): void;
}

/** 재생 데이터의 빠르기를 배율만큼 바꾼다 (악보의 빠르기 표시는 그대로) */
export function scaleTempo(file: midi.MidiFile, speed: number) {
  for (const e of file.tracks.length ? file.tracks.flatMap((t) => t.events) : file.events)
    if (e instanceof midi.TempoChangeEvent) e.beatsPerMinute *= speed;
}

/** 시작 전 한 마디 세기: 첫 박은 높은 '딱', 나머지는 낮은 '딱' (좌우 같은 소리) */
export function countInSamples(beats: number, secondsPerBeat: number, rate = SAMPLE_RATE): Float32Array {
  const per = Math.round(secondsPerBeat * rate);
  const out = new Float32Array(per * beats * 2);
  const len = Math.min(per, Math.round(rate * 0.06));
  for (let b = 0; b < beats; b++)
    for (let i = 0; i < len; i++) {
      const t = i / rate;
      const v = Math.sin(2 * Math.PI * (b ? 1000 : 1500) * t) * Math.exp(-t * 70) * 0.9;
      out[(b * per + i) * 2] = out[(b * per + i) * 2 + 1] = v;
    }
  return out;
}

/** 소리 조각들을 16비트 스테레오 WAV로. 가장 큰 소리가 넘치면(찌그러짐) 전체를 그만큼 줄인다 */
export function toWav(chunks: Float32Array[], rate = SAMPLE_RATE): Uint8Array {
  let n = 0;
  let peak = 0;
  for (const c of chunks) {
    n += c.length;
    for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]));
  }
  const gain = (peak > 0.97 ? 0.97 / peak : 1) * 32767;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (at: number, s: string) => [...s].forEach((ch, i) => v.setUint8(at + i, ch.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, n * 2, true);
  const pcm = new Int16Array(buf, 44);
  let at = 0;
  for (const c of chunks) for (let i = 0; i < c.length; i++) pcm[at++] = Math.round(c[i] * gain);
  return new Uint8Array(buf);
}

/** 소리를 만든다. onProgress가 false를 돌려주면 그만두고 null */
export async function renderAudio(
  api: AlphaTabApi,
  score: model.Score,
  settings: Settings,
  o: AudioOptions,
  onProgress: (percent: number) => boolean,
): Promise<Uint8Array | null> {
  const file = new midi.MidiFile();
  const gen = new midi.MidiFileGenerator(score, settings, new midi.AlphaSynthMidiFileHandler(file));
  gen.applyTranspositionPitches = false;
  gen.generate();
  scaleTempo(file, o.speed);
  const opts = new synth.AudioExportOptions();
  opts.sampleRate = SAMPLE_RATE;
  opts.useSyncPoints = false;
  opts.metronomeVolume = o.metronome ? 1 : 0;
  if (o.range) {
    opts.playbackRange = new synth.PlaybackRange();
    Object.assign(opts.playbackRange, o.range);
  }
  for (const t of score.tracks)
    for (const ch of [t.playbackInfo.primaryChannel, t.playbackInfo.secondaryChannel]) opts.trackVolume.set(ch, o.tracks.includes(t.index) ? soundGain(t) : 0);
  // api.exportAudio는 화면 악보의 빠르기로만 만들므로, 같은 만들기 도구에 빠르기를 바꾼 재생 데이터를 직접 넘긴다
  const facade = api.uiFacade as unknown as { createWorkerAudioExporter(p: unknown): Exporter };
  const exporter = facade.createWorkerAudioExporter((api.player as unknown as { instance?: unknown } | null)?.instance ?? null);
  try {
    await exporter.initialize(opts, file, [], gen.transpositionPitches);
    const chunks: Float32Array[] = [];
    const mb = score.masterBars[0];
    if (o.countIn) chunks.push(countInSamples(mb.timeSignatureNumerator, (60 / (score.tempo * o.speed)) * (4 / mb.timeSignatureDenominator)));
    const from = o.range?.startTick ?? 0;
    let first = -1;
    for (;;) {
      const c = await exporter.render(2000);
      if (!c) break;
      chunks.push(c.samples);
      if (first < 0) first = c.currentTime;
      const span = Math.max(1, c.endTime - (from ? first : 0));
      if (!onProgress(Math.min(99, ((c.currentTime - (from ? first : 0)) / span) * 100))) return null;
    }
    return toWav(chunks);
  } finally {
    exporter.destroy();
  }
}
