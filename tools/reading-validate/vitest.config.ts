import { defineProject } from 'vitest/config';

export default defineProject({
  test: { name: 'reading-validate', include: ['src/**/*.test.ts'] },
});
