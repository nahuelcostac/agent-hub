import { en, type MessageKey } from "./en.js";
import { es } from "./es.js";

export type Locale = "en" | "es";
export type { MessageKey };

const catalogs: Record<Locale, Partial<Record<MessageKey, string>>> = {
  en,
  es,
};

export function t(key: MessageKey, locale: Locale = "en"): string {
  return catalogs[locale][key] ?? en[key];
}
