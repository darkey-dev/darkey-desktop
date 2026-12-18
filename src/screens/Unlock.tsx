import { useState, type FormEvent } from "react";
import { api, ApiError, errorText, type UnlockMethod } from "../api";
import { Button, Card, cx, ErrorBanner, Field, inputClass, SecretInput } from "../components/ui";
import { t } from "../i18n";
import { AuthShell } from "./AuthShell";

export function Unlock({ onUnlocked }: { onUnlocked: () => void }) {
  const [method, setMethod] = useState<UnlockMethod>("password");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!secret.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api.unlock(method, secret);
      setSecret("");
      onUnlocked();
    } catch (err) {
      setError(err instanceof ApiError && err.code === "unauthorized" ? t("unlock.wrong") : errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const tab = (m: UnlockMethod, label: string) => (
    <button
      type="button"
      onClick={() => {
        setMethod(m);
        setSecret("");
        setError(null);
      }}
      className={cx(
        "flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
        method === m ? "bg-brand-deep/40 text-fg" : "text-muted hover:text-fg",
      )}
    >
      {label}
    </button>
  );

  return (
    <AuthShell>
      <Card className="p-6">
        <h1 className="text-lg font-semibold">{t("unlock.title")}</h1>
        <p className="mt-1 mb-5 text-sm text-muted">{t("unlock.intro")}</p>
        <div className="mb-5 flex gap-1 rounded-lg border border-edge bg-bg p-1">
          {tab("password", t("unlock.withPassword"))}
          {tab("recovery_phrase", t("unlock.withPhrase"))}
        </div>
        <form onSubmit={submit} className="flex flex-col gap-4">
          {method === "password" ? (
            <Field label={t("unlock.password")}>
              {(id) => <SecretInput id={id} value={secret} onChange={(e) => setSecret(e.target.value)} autoFocus />}
            </Field>
          ) : (
            <Field label={t("unlock.phrase")}>
              {(id) => (
                <textarea
                  id={id}
                  rows={3}
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  placeholder={t("unlock.phrasePlaceholder")}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  autoFocus
                  className={cx(inputClass, "h-auto py-2 font-mono")}
                />
              )}
            </Field>
          )}
          <ErrorBanner message={error} />
          <Button type="submit" disabled={busy || !secret.trim()}>
            {busy ? t("unlock.unlocking") : t("unlock.submit")}
          </Button>
        </form>
      </Card>
    </AuthShell>
  );
}
