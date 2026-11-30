import { defineConfig } from 'vitest/config';

// The app's unit/component tests live with the code in sekel-core
// (core/packages/app). Only shell tests stay here.
export default defineConfig({
    test: {
        environment: 'node',
        include: ['src/**/*.test.ts'],
        exclude: ['e2e/**'],
    },
});
