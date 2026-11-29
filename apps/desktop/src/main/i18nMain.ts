/**
 * Main-process translations for OS notifications.
 *
 * The renderer owns the user's language choice (i18next + Settings). It pushes
 * the active language here via `notify:setLanguage`, and this separate i18next
 * instance renders notification copy from the same locale files, so scheduled
 * reminders read in the user's language even though they are produced in main.
 */

import i18next, { type TFunction } from 'i18next';
import en from '../locales/en/translation.json';
import de from '../locales/de/translation.json';
import es from '../locales/es/translation.json';
import fr from '../locales/fr/translation.json';
import zh from '../locales/zh/translation.json';

export const SUPPORTED_LANGUAGES = ['en', 'de', 'es', 'fr', 'zh'] as const;

const instance = i18next.createInstance();
void instance.init({
    lng: 'en',
    fallbackLng: 'en',
    initAsync: false,
    interpolation: { escapeValue: false },
    resources: {
        en: { translation: en },
        de: { translation: de },
        es: { translation: es },
        fr: { translation: fr },
        zh: { translation: zh },
    },
});

/** Normalize 'de-DE' → 'de'; unknown languages fall back to English. */
export function normalizeLanguage(lng: string | null | undefined): string {
    const base = (lng ?? '').toLowerCase().split(/[-_]/)[0];
    return (SUPPORTED_LANGUAGES as readonly string[]).includes(base) ? base : 'en';
}

export function setMainLanguage(lng: string | null | undefined): string {
    const norm = normalizeLanguage(lng);
    if (instance.language !== norm) void instance.changeLanguage(norm);
    return norm;
}

export const tMain: TFunction = ((...args: Parameters<TFunction>) => instance.t(...args)) as TFunction;
