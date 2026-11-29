/**
 * SEKEL-170: Electron utility process that fits personalized FSRS
 * parameters. Bundled as dist/main/fsrsOptimizer.js (electron.vite.config.ts)
 * and started with utilityProcess.fork by main/fsrs/service.ts, so the fit —
 * seconds on a large collection — runs off the main process, and a crash in
 * the native optimizer can't take the app down.
 *
 * Protocol: parent → { type: 'run', set: TrainingSet }
 *           child  → { type: 'progress', progress } | { type: 'result', outcome } | { type: 'error', message }
 */
import { optimizeTrainingSet } from './optimizerCore';
import type { TrainingSet } from '../../lib/fsrsPersonalization';

const port = process.parentPort;

port.on('message', (event: { data: unknown }) => {
    const msg = event.data as { type?: string; set?: TrainingSet } | null;
    if (!msg || msg.type !== 'run' || !msg.set) return;
    optimizeTrainingSet(msg.set, (progress) => port.postMessage({ type: 'progress', progress }))
        .then((outcome) => port.postMessage({ type: 'result', outcome }))
        .catch((err: unknown) => port.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) }));
});
