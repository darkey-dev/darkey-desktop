import { locale } from "./i18n";

const tags: Record<string, string> = { fr: "fr-FR" };

export function formatDate(unixSecs: number): string {
  return new Intl.DateTimeFormat(tags[locale] ?? locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(unixSecs * 1000));
}

export function nowSecs(): number {
  return Math.floor(Date.now() / 1000);
}
