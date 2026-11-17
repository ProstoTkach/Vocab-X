import { defineProject } from 'vitest/config';

export default defineProject({
  test: { name: 'task-gen', include: ['src/**/*.test.ts'] },
});
