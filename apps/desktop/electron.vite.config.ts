import { defineConfig, externalizeDepsPlugin, loadEnv } from 'electron-vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import pkg from './package.json';

// Shared app code (engine + UI) lives in the sekel-core submodule.
const core = path.resolve(__dirname, '../../core/packages');

export default defineConfig(({ mode }) => {
    const envDir = path.resolve(__dirname, '../..');
    // Merge filesystem .env files AND process.env so CI runners (which have no
    // .env files; values come from GitHub Secrets via the workflow's env:
    // block) can supply build-time substitutions for the main-process bundle.
    //
    // Only public values may be inlined: anything in a define: block can be
    // read out of the installer. Server-only keys (OpenAI, the Supabase
    // service role) stay in Supabase function secrets and are used through
    // the ai-proxy and admin edge functions. buildSecrets.test.ts guards this.
    const fileEnv = loadEnv(mode, envDir, ['VITE_']);
    const env = { ...fileEnv, ...process.env };
    // Renderer + preload don't have access to electron's app.getVersion(),
    // so we inline the version at build time for Sentry's release tag and
    // for any other renderer-side metadata that needs it.
    const appVersion = JSON.stringify(pkg.version);


    return {
        main: {
            // @sekel/* ship as TypeScript source: bundle them, keep real deps external.
            plugins: [externalizeDepsPlugin({ exclude: ['electron-store', '@sekel/observability', '@sekel/app', '@sekel/db'] })],
            define: {
                // Electron does not set NODE_ENV in packaged builds; inline it
                // here so Sentry's environment tag resolves correctly.
                'process.env.NODE_ENV': JSON.stringify(mode),
                'process.env.VITE_SUPABASE_PROJECT_URL': JSON.stringify(env.VITE_SUPABASE_PROJECT_URL ?? ''),
                'process.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(env.VITE_SUPABASE_ANON_KEY ?? ''),
            },
            build: {
                outDir: 'dist/main',
                rollupOptions: {
                    // fsrsOptimizer: the utility process that fits personalized
                    // FSRS parameters (SEKEL-170), forked from dist/main by
                    // main/fsrs/service.ts. Its native optimizer
                    // (@open-spaced-repetition/binding) is a dependency, so
                    // externalizeDepsPlugin keeps it external like better-sqlite3.
                    input: {
                        main: 'src/main.ts',
                        fsrsOptimizer: path.join(core, 'app/src/main/fsrs/optimizerProcess.ts'),
                    },
                },
            },
        },
        preload: {
            // BrowserWindow uses sandbox:true — only a small allowlist of modules
            // (electron, events, timers, url) is available via require() at runtime.
            // Bundle @sentry/electron into preload.js so its renderer entry can load.
            plugins: [externalizeDepsPlugin({ exclude: ['@sentry/electron', '@sekel/app'] })],
            define: {
                'process.env.NODE_ENV': JSON.stringify(mode),
                __APP_VERSION__: appVersion,
            },
            build: {
                outDir: 'dist/preload',
                rollupOptions: {
                    input: 'src/preload.ts',
                },
            },
        },
        renderer: {
            plugins: [react()],
            root: '.',
            envDir,
            define: {
                __APP_VERSION__: appVersion,
            },
            build: {
                outDir: 'dist/renderer',
                rollupOptions: {
                    input: 'index.html',
                },
            },
            resolve: {
                dedupe: ['react', 'react-dom', 'react-i18next', 'lucide-react', 'recharts'],
                alias: {
                    '@sekel/components': path.join(core, 'components/src/index.ts'),
                    '@sekel/db': path.join(core, 'db/src/index.ts'),
                },
            },
            server: {
                fs: { allow: [path.resolve(__dirname, '../..')] },
            },
        },
    };
});
