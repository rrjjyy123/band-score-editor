import type { OpenedFile } from '../bridge';
import type { PartRole } from '../score/tracks';
import { esc } from './dialog';
import { icon } from './icons';

// PDF·사진을 여러 개 골랐을 때: 한 곡의 쪽들인지, 서로 다른 악보인지, 한 곡의 파트보들인지 고르고 순서를 정한다.

export type ScanMode = 'join' | 'each' | 'band';

/** 파일 이름으로 파트 짐작 */
export const guessRole = (name: string): PartRole | '' =>
  /보컬|멜로디|노래|vocal|melody/i.test(name) ? 'vocal' : /기타|guitar/i.test(name) ? 'guitar' : /베이스|bass/i.test(name) ? 'bass' : /키보드|피아노|keys|piano/i.test(name) ? 'keys' : /드럼|drum/i.test(name) ? 'drums' : '';

/** 1, 2, 10 순서 (글자 순서면 1, 10, 2가 된다) */
export const byName = <T extends { name: string }>(files: T[]): T[] => [...files].sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));

/** 미리 골라 둘 방법: 파트 이름이 둘 이상이면 총보, 모두 사진이면 한 곡의 쪽들, 아니면 따로따로 */
export function guessMode(names: string[]): ScanMode {
  if (new Set(names.map(guessRole).filter(Boolean)).size > 1) return 'band';
  return names.every((n) => !/\.pdf$/i.test(n)) ? 'join' : 'each';
}

const MODES: { value: ScanMode; title: string; text: string }[] = [
  { value: 'join', title: '한 곡으로 이어 읽기', text: '한 곡을 여러 장으로 나눠 찍은 사진일 때. 아래 순서대로 이어 악보 하나로 만듭니다.' },
  { value: 'each', title: '따로따로 읽기', text: '서로 다른 악보일 때. 파일마다 악보를 만들어 원본 옆에 .bscore로 저장합니다.' },
  { value: 'band', title: '밴드 총보로 합치기', text: '같은 곡의 기타·베이스·드럼 파트보일 때. 파트를 맞춰 한 악보로 합칩니다.' },
];

export function scanDialog(given: OpenedFile[]): Promise<{ mode: ScanMode; files: OpenedFile[] } | null> {
  const files = byName(given);
  const guess = guessMode(files.map((f) => f.name));
  const d = document.getElementById('dialog') as HTMLDialogElement;
  d.innerHTML = `<form method="dialog"><h2>파일 ${files.length}개를 어떻게 읽을까요?</h2>
    <div class="scan-modes">${MODES.map((m) => `<label><input type="radio" name="mode" value="${m.value}" ${m.value === guess ? 'checked' : ''}><span><b>${m.title}</b><small>${m.text}</small></span></label>`).join('')}</div>
    <ol class="scan-files"></ol>
    <div class="actions"><button type="button" class="scan-cancel">취소</button><button value="ok" class="primary" type="submit">읽기</button></div></form>`;
  const form = d.querySelector('form')!;
  const list = d.querySelector<HTMLOListElement>('.scan-files')!;
  const mode = () => new FormData(form).get('mode') as ScanMode;
  const draw = () => {
    // 순서는 이어 읽을 때만 뜻이 있다
    const order = mode() === 'join';
    list.innerHTML = files
      .map((f, i) => {
        const move = (by: number, label: string, ic: 'up' | 'down', off: boolean) =>
          `<button type="button" data-i="${i}" data-by="${by}" title="${label}" aria-label="${esc(f.name)} ${label}" ${off ? 'disabled' : ''}>${icon(ic)}</button>`;
        return `<li><span title="${esc(f.path ?? f.name)}">${esc(f.name)}</span>${order ? move(-1, '위로', 'up', i === 0) + move(1, '아래로', 'down', i === files.length - 1) : ''}</li>`;
      })
      .join('');
  };
  form.addEventListener('change', draw);
  list.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button[data-by]');
    if (!b) return;
    const i = Number(b.dataset.i);
    const to = i + Number(b.dataset.by);
    [files[i], files[to]] = [files[to], files[i]];
    draw();
    // 같은 단추를 이어 누를 수 있게 옮긴 자리로 초점을 (끝에 닿아 꺼졌으면 반대쪽 단추로)
    const mine = [...list.querySelectorAll<HTMLButtonElement>(`button[data-i="${to}"]`)];
    (mine.find((x) => x.dataset.by === b.dataset.by && !x.disabled) ?? mine.find((x) => !x.disabled))?.focus();
  });
  draw();
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      resolve(ok ? { mode: mode(), files } : null);
    };
    // 취소는 제출 단추가 아니어야 Enter가 '읽기'로 간다
    form.addEventListener('submit', () => finish(true));
    form.querySelector<HTMLButtonElement>('.scan-cancel')!.onclick = () => (d.close(), finish(false));
    d.addEventListener('cancel', () => finish(false), { once: true });
    d.showModal();
    d.querySelector<HTMLInputElement>('input[name=mode]:checked')?.focus();
  });
}
