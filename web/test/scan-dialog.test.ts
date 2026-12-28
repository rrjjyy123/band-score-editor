import { describe, expect, it } from 'vitest';
import { byName, guessMode } from '../src/ui/scan-dialog';

describe('여러 PDF·사진 고르기', () => {
  it('파일 번호를 숫자 순서로 늘어놓는다', () => {
    const names = ['10.png', '2.png', '1.png'].map((name) => ({ name }));
    expect(byName(names).map((f) => f.name)).toEqual(['1.png', '2.png', '10.png']);
  });
  it('이름으로 읽는 방법을 짐작한다', () => {
    expect(guessMode(['1.png', '2.jpg'])).toBe('join');
    expect(guessMode).toBe('band');
    expect(guessMode(['고백.pdf', '한계.pdf'])).toBe('each');
    expect(guessMode).toBe('join');
    expect(guessMode).toBe('each');
  });
});
