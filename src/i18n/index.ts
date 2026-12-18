import fr from "./fr";

type Widen<T> = { readonly [K in keyof T]: T[K] extends string ? string : Widen<T[K]> };
/** Shape every locale must follow, derived from the French reference file. */
export type Dictionary = Widen<typeof fr>;

type Paths<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Paths<T[K], `${P}${K}.`>;
}[keyof T & string];
export type TranslationKey = Paths<typeof fr>;

const locales: Record<string, Dictionary> = { fr };
let dict: Dictionary = fr;
export let locale = "fr";

export function setLocale(next: string) {
  if (locales[next]) {
    dict = locales[next];
    locale = next;
  }
}

function lookup(node: unknown, parts: string[]): string | undefined {
  if (typeof node === "string") return parts.length === 0 ? node : undefined;
  if (typeof node !== "object" || node === null || parts.length === 0) return undefined;
  const rec = node as Record<string, unknown>;
  for (let i = parts.length; i > 0; i--) {
    // Keys may contain dots themselves (audit action ids like "vault.init").
    const key = parts.slice(0, i).join(".");
    if (key in rec) {
      const found = lookup(rec[key], parts.slice(i));
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

export function t(key: TranslationKey, params?: Record<string, string | number>): string {
  const template = lookup(dict, key.split(".")) ?? key;
  if (!params) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (m, name: string) =>
    name in params ? String(params[name]) : m,
  );
}

/** For keys built at runtime (error codes, audit actions): `undefined` when missing. */
export function tMaybe(key: string, params?: Record<string, string | number>): string | undefined {
  const found = lookup(dict, key.split("."));
  return found === undefined ? undefined : t(key as TranslationKey, params);
}
