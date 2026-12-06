import { defineConfig } from 'vitest/config';
// The cross-checks that run every preset and many seeded random programs take a few seconds on an
// idle machine and 5-10x longer when it is busy; the default 5 s limit made them fail at random.
export default defineConfig({ test: { include: ['src/**/*.test.ts'], testTimeout: 60_000 } });
