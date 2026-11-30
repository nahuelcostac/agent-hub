import { en, type MessageKey } from "./en.js";

export function t(key: MessageKey): string {
  return en[key];
}
