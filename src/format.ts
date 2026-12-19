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

const sizeUnits = ["o", "Ko", "Mo"];

/** 1536 → "1,5 Ko". */
export function formatSize(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < sizeUnits.length - 1) {
    value /= 1024;
    unit++;
  }
  const n = new Intl.NumberFormat(tags[locale] ?? locale, { maximumFractionDigits: unit === 0 ? 0 : 1 }).format(value);
  return `${n} ${sizeUnits[unit]}`;
}

/** 3600 → "1 h", 5400 → "1 h 30", 900 → "15 min", 86400 → "1 jour". */
export function formatDuration(secs: number): string {
  const day = 86400;
  if (secs >= day && secs % day === 0) {
    const d = secs / day;
    return `${d} ${d > 1 ? "jours" : "jour"}`;
  }
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (h > 0) return m > 0 ? `${h} h ${String(m).padStart(2, "0")}` : `${h} h`;
  if (m > 0) return `${m} min`;
  return `${secs} s`;
}

/** Seconds left as m:ss. */
export function formatCountdown(secs: number): string {
  const s = Math.max(0, secs);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
