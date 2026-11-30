import * as Sentry from '@sentry/electron/renderer';
import { contextBridge, ipcRenderer } from 'electron';
import { createElectronAPI } from '@sekel/app/src/platform/bridge';

Sentry.init({
    dsn: 'https://cacb0014cc3c9ce493a71a738929f415@o4511351709171712.ingest.us.sentry.io/4511351710285824',
    environment: process.env.NODE_ENV === 'production' ? 'production' : 'development',
    release: __APP_VERSION__,
});

// The API surface is defined once in sekel-core (platform/bridge.ts) and shared
// with the web build. process.platform is one of the few primitives available
// in a sandboxed preload; the renderer maps it to a label at use time.
contextBridge.exposeInMainWorld('electronAPI', createElectronAPI({
    platform: process.platform,
    invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
    on: (channel, listener) => ipcRenderer.on(channel, listener),
    removeListener: (channel, listener) => ipcRenderer.removeListener(channel, listener),
}));
