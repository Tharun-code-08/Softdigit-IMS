/** Small, dependency-free catalog. Missing translations always fall back to English. */
const catalog = {
  en: { 'regional.title': 'Localization and regional settings', 'regional.save': 'Save', 'regional.personal': 'My presentation preferences' },
  hi: { 'regional.title': 'स्थानीयकरण और क्षेत्रीय सेटिंग्स', 'regional.save': 'सहेजें', 'regional.personal': 'मेरी प्रदर्शन प्राथमिकताएँ' },
} as const;

export type TranslationLocale = keyof typeof catalog;

export function translate(locale: string | null | undefined, key: keyof typeof catalog.en): string {
  const language = (locale ?? 'en').split('-')[0] as TranslationLocale;
  return catalog[language]?.[key] ?? catalog.en[key];
}
