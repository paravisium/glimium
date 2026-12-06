/**
 * Traduction de l'interface.
 *
 * - Packs dans `src/locales/*.json` (fr = référence complète).
 * - `t('clé', { nom: 'Léo' })` remplace {nom} dans le texte.
 * - Hors français : repli `langue → en → fr → clé`.
 * - Changer de langue recharge l'interface.
 */
import fr from '@/locales/fr.json';
import en from '@/locales/en.json';
import es from '@/locales/es.json';
import pt from '@/locales/pt.json';
import de from '@/locales/de.json';
import it from '@/locales/it.json';
import nl from '@/locales/nl.json';
import pl from '@/locales/pl.json';
import ru from '@/locales/ru.json';
import uk from '@/locales/uk.json';
import ar from '@/locales/ar.json';
import tr from '@/locales/tr.json';
import zh from '@/locales/zh.json';
import ja from '@/locales/ja.json';
import ko from '@/locales/ko.json';
import hi from '@/locales/hi.json';

export type I18nKey = keyof typeof fr;
export type Lang =
  | 'fr' | 'en' | 'es' | 'pt' | 'de' | 'it' | 'nl' | 'pl'
  | 'ru' | 'uk' | 'ar' | 'tr' | 'zh' | 'ja' | 'ko' | 'hi';
export type LangPref = 'auto' | Lang;

export const LANGS: { id: Lang; label: string }[] = [
  { id: 'fr', label: 'Français' },
  { id: 'en', label: 'English' },
  { id: 'es', label: 'Español' },
  { id: 'pt', label: 'Português' },
  { id: 'de', label: 'Deutsch' },
  { id: 'it', label: 'Italiano' },
  { id: 'nl', label: 'Nederlands' },
  { id: 'pl', label: 'Polski' },
  { id: 'ru', label: 'Русский' },
  { id: 'uk', label: 'Українська' },
  { id: 'ar', label: 'العربية' },
  { id: 'tr', label: 'Türkçe' },
  { id: 'zh', label: '中文' },
  { id: 'ja', label: '日本語' },
  { id: 'ko', label: '한국어' },
  { id: 'hi', label: 'हिन्दी' },
];

const DICTS: Record<Lang, Partial<Record<I18nKey, string>>> = {
  fr: fr as Record<I18nKey, string>,
  en: en as Partial<Record<I18nKey, string>>,
  es: es as Partial<Record<I18nKey, string>>,
  pt: pt as Partial<Record<I18nKey, string>>,
  de: de as Partial<Record<I18nKey, string>>,
  it: it as Partial<Record<I18nKey, string>>,
  nl: nl as Partial<Record<I18nKey, string>>,
  pl: pl as Partial<Record<I18nKey, string>>,
  ru: ru as Partial<Record<I18nKey, string>>,
  uk: uk as Partial<Record<I18nKey, string>>,
  ar: ar as Partial<Record<I18nKey, string>>,
  tr: tr as Partial<Record<I18nKey, string>>,
  zh: zh as Partial<Record<I18nKey, string>>,
  ja: ja as Partial<Record<I18nKey, string>>,
  ko: ko as Partial<Record<I18nKey, string>>,
  hi: hi as Partial<Record<I18nKey, string>>,
};

const LANG_IDS = new Set<string>(LANGS.map((l) => l.id));
const KEY = 'glimium.lang';
const RTL = new Set<Lang>(['ar']);

export function getLangPref(): LangPref {
  try {
    const v = localStorage.getItem(KEY);
    return LANG_IDS.has(v || '') ? (v as Lang) : 'auto';
  } catch {
    return 'auto';
  }
}

function detect(): Lang {
  const langsNav = typeof navigator !== 'undefined' ? navigator.languages ?? [navigator.language] : [];
  for (const l of langsNav) {
    const base = String(l).slice(0, 2).toLowerCase();
    if (LANG_IDS.has(base)) return base as Lang;
  }
  return 'en';
}

export const lang: Lang = (() => {
  const p = getLangPref();
  return p === 'auto' ? detect() : p;
})();

function applyDocumentLang(l: Lang): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = l;
  document.documentElement.dir = RTL.has(l) ? 'rtl' : 'ltr';
}

applyDocumentLang(lang);

export function setLangPref(p: LangPref): void {
  try {
    if (p === 'auto') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, p);
  } catch {
    /* stockage indisponible */
  }
  window.location.reload();
}

export function t(key: I18nKey, vars?: Record<string, string | number>): string {
  const pack = DICTS[lang];
  let s: string =
    (pack && pack[key]) ||
    (lang !== 'en' ? DICTS.en[key] : undefined) ||
    fr[key as keyof typeof fr] ||
    key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}
