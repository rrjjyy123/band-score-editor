import { defineConfig } from 'vitest/config';

// test/scratch는 임시 폴더 경로가 박힌 일회성 시험(파일을 쓰는 것도 있음)이라 전체 실행에서 뺀다.
// 하나만 돌릴 때: SCRATCH=1 npx vitest run test/scratch/이름.test.ts
export default defineConfig({
  test: { exclude: ['**/node_modules/**', ...(process.env.SCRATCH ? [] : ['test/scratch/**'])] },
});
