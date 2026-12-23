import { defineConfig } from 'vitest/config';

// Each test plays the whole story, canary generation included, which is slow on a busy machine.
export default defineConfig({ test: { testTimeout: 60_000 } });
