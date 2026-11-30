import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector/cjs';

import en from './locales/en/translation.json';
import es from './locales/es/translation.json';
import fr from './locales/fr/translation.json';
import de from './locales/de/translation.json';
import zh from './locales/zh/translation.json';

i18n
    // detect user language
    // learn more: https://github.com/i18next/i18next-browser-languageDetector
    .use(LanguageDetector)
    // pass the i18n instance to react-i18next.
    .use(initReactI18next)
    // init i18next
    // for all options read: https://www.i18next.com/overview/configuration-options
    .init({
        debug: import.meta.env.DEV,
        fallbackLng: 'en',
        interpolation: {
            escapeValue: false, // not needed for react as it escapes by default
        },
        resources: {
            en: { translation: en },
            es: { translation: es },
            fr: { translation: fr },
            de: { translation: de },
            zh: { translation: zh }
        }
    });

// Notifications are rendered in the main process; keep its language in step
// with the UI (initial language + every switch in Settings).
function syncNotificationLanguage(lng: string | undefined) {
    if (typeof window === 'undefined' || !lng) return;
    void window.electronAPI?.notify?.setLanguage?.(lng)?.catch(() => { /* best effort */ });
}
syncNotificationLanguage(i18n.language);
i18n.on('languageChanged', syncNotificationLanguage);

export default i18n;
