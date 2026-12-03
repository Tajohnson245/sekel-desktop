import * as Sentry from '@sentry/electron/renderer';
import { mountApp } from '@sekel/app';

Sentry.init({
    dsn: 'https://cacb0014cc3c9ce493a71a738929f415@o4511351709171712.ingest.us.sentry.io/4511351710285824',
    environment: process.env.NODE_ENV === 'production' ? 'production' : 'development',
    release: __APP_VERSION__,
});

// The app itself (UI, fonts, styles, i18n) comes from sekel-core's @sekel/app.
mountApp(document.getElementById('root')!);
