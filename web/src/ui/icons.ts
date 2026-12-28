// 선 아이콘 (24×24, 굵기 1.8). 글자 기호(▶ ■ ↶ …)는 글꼴마다 크기·모양이 달라 단추가 들쭉날쭉해서 직접 그린다.

const PATHS = {
  play: '<path d="M7 4.8v14.4a.6.6 0 0 0 .9.5l11.6-7.2a.6.6 0 0 0 0-1L7.9 4.3a.6.6 0 0 0-.9.5Z" fill="currentColor"/>',
  pause: '<path d="M8 5v14M16 5v14" stroke-width="3.2"/>',
  start: '<path d="M6 5v14M19 5.6v12.8a.6.6 0 0 1-.9.5L9 12.5a.6.6 0 0 1 0-1l9.1-6.4a.6.6 0 0 1 .9.5Z"/>',
  loop: '<path d="M4 11V9a3 3 0 0 1 3-3h12M16 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H5M8 21l-3-3 3-3"/>',
  metronome: '<path d="M8.5 4h7L19 20H5L8.5 4ZM7 15h10M12 15l5.5-8.5"/>',
  count: '<circle cx="12" cy="13" r="7.5"/><path d="M12 13V8.5M9.5 2.8h5M12 13l2.6 1.6"/>',
  volume: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4ZM15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>',
  volumeOff: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4ZM16 9.5l5 5M21 9.5l-5 5"/>',
  solo: '<path d="M4 14v-2a8 8 0 0 1 16 0v2M4 14h3v6H5.500a1.500 1.500 0 0 1-1.500-1.500V14ZM20 14h-3v6h1.500a1.500 1.500 0 0 0 1.500-1.500V14Z"/>',
  undo: '<path d="M8 5 4 9l4 4M4.500 9H14a5.500 5.500 0 0 1 0 11h-4"/>',
  redo: '<path d="m16 5 4 4-4 4M19.500 9H10a5.500 5.500 0 0 0 0 11h4"/>',
  check: '<path d="m5 12.500 4.500 4.500L19 7.500"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  left: '<path d="m15 6-6 6 6 6"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  more: '<g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.700"/><circle cx="12" cy="12" r="1.700"/><circle cx="19" cy="12" r="1.700"/></g>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  wand: '<path d="m4 20 11-11M13 7l4 4M18 3v4M16 5h4M8 4v3M6.500 5.500h3M19 14v3M17.500 15.500h3"/>',
  file: '<path d="M6 3.500h8l4.500 4.500v12.500H6v-17ZM14 3.500V8h4.500"/>',
  filePlus: '<path d="M6 3.500h8l4.500 4.500v12.500H6v-17ZM14 3.500V8h4.500M12.200 11.500v5.500M9.500 14.200H15"/>',
  folder: '<path d="M3.500 6.500a1 1 0 0 1 1-1h5l2 2.500h8a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1v-11.500Z"/>',
  scan: '<path d="M4 8V5.500A1.500 1.500 0 0 1 5.500 4H8M16 4h2.500A1.500 1.500 0 0 1 20 5.500V8M20 16v2.500a1.500 1.500 0 0 1-1.500 1.500H16M8 20H5.500A1.500 1.500 0 0 1 4 18.500V16M7.500 10h9M7.500 14h9"/>',
  layers: '<path d="m12 3.500 8.500 4.500-8.500 4.500L3.500 8 12 3.500ZM3.500 12l8.500 4.500 8.500-4.500M3.500 16l8.500 4.500 8.500-4.500"/>',
  columns: '<rect x="3.500" y="4.500" width="17" height="15" rx="1.500"/><path d="M12 4.500v15"/>',
  review: '<path d="M4 5.500h10M4 10h7M4 14.500h5M12.500 16l2.700 2.700L21 12.800"/>',
  practice: '<path d="M4 18.500 9 13l3.500 3L20 7.500M15 7.500h5v5"/>',
  help: '<circle cx="12" cy="12" r="8.500"/><path d="M9.700 9.500a2.400 2.400 0 1 1 3.400 2.300c-.7.300-1.100.8-1.100 1.700M12 16.700v.100"/>',
  music: '<path d="M9 17.500V6l10-2v11.500"/><circle cx="6.500" cy="17.500" r="2.500"/><circle cx="16.500" cy="15.500" r="2.500"/>',
  save: '<path d="M5 4.500h11l3.500 3.500v11.500H5a.5.5 0 0 1-.5-.5V5a.5.5 0 0 1 .5-.5ZM8 4.500v4.500h7V4.500M8 19.500V14h8v5.500"/>',
  download: '<path d="M12 4v11M7.500 11 12 15.500 16.500 11M4.500 19.500h15"/>',
} as const;

export type IconName = keyof typeof PATHS;

export const icon = (name: IconName) =>
  `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;

/** index.html의 <i data-icon="이름"></i> 자리를 아이콘으로 바꾼다 */
export function fillIcons(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>('[data-icon]').forEach((e) => (e.outerHTML = icon(e.dataset.icon as IconName)));
}

/** 음표 길이 그림 (1 온음표 … 32분음표) */
export function noteIcon(d: number): string {
  const flags = d >= 8 ? Math.log2(d) - 2 : 0;
  const head =
    d === 1
      ? '<ellipse cx="12" cy="14" rx="5" ry="3.4" stroke-width="2.4"/>'
      : `<ellipse cx="9" cy="18" rx="3.700" ry="2.700" transform="rotate(-20 9 18)" ${d === 2 ? 'stroke-width="1.800"' : 'fill="currentColor"'}/><path d="M12.500 17V3.500"/>`;
  const tails = Array.from({ length: flags }, (_, i) => `<path d="M12.500 ${3.5 + i * 3.6}c.5 2.600 4.500 3 4.300 6.500"/>`).join('');
  return `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">${head}${tails}</svg>`;
}
