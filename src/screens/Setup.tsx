import { useState, type FormEvent } from "react";
import { api, errorText, MIN_PASSWORD_LEN } from "../api";
import { Button, Card, ErrorBanner, Field, SecretInput } from "../components/ui";
import { t } from "../i18n";
import { AuthShell } from "./AuthShell";

export function Setup({ onCreated }: { onCreated: (recoveryPhrase: string) => void }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const tooShort = password.length > 0 && [...password].length < MIN_PASSWORD_LEN;
  const mismatch = confirm.length > 0 && confirm !== password;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if ([...password].length < MIN_PASSWORD_LEN) return setError(t("setup.tooShort", { min: MIN_PASSWORD_LEN }));
    if (password !== confirm) return setError(t("setup.mismatch"));
    setBusy(true);
    setError(null);
    try {
      const { recovery_phrase } = await api.init(password);
      setPassword("");
      setConfirm("");
      onCreated(recovery_phrase);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell>
      <Card className="p-6">
        <h1 className="text-lg font-semibold">{t("setup.title")}</h1>
        <p className="mt-1 mb-5 text-sm text-muted">{t("setup.intro")}</p>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <Field
            label={t("setup.password")}
            hint={t("setup.hint", { min: MIN_PASSWORD_LEN })}
            error={tooShort ? t("setup.tooShort", { min: MIN_PASSWORD_LEN }) : null}
          >
            {(id) => <SecretInput id={id} value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />}
          </Field>
          <Field label={t("setup.confirmPassword")} error={mismatch ? t("setup.mismatch") : null}>
            {(id) => <SecretInput id={id} value={confirm} onChange={(e) => setConfirm(e.target.value)} />}
          </Field>
          <ErrorBanner message={error} />
          <Button type="submit" disabled={busy || tooShort || mismatch || !password || !confirm}>
            {busy ? t("setup.creating") : t("setup.submit")}
          </Button>
        </form>
      </Card>
    </AuthShell>
  );
}

export function RecoveryPhrase({ phrase, onDone }: { phrase: string; onDone: () => void }) {
  const [noted, setNoted] = useState(false);
  const words = phrase.split(/\s+/).filter(Boolean);
  return (
    <AuthShell>
      <Card className="p-6">
        <h1 className="text-lg font-semibold">{t("setup.phraseTitle")}</h1>
        <p className="mt-1 text-sm text-muted">{t("setup.phraseIntro")}</p>
        <ol className="my-5 grid select-text grid-cols-3 gap-2">
          {words.map((w, i) => (
            <li
              key={i}
              className="flex items-baseline gap-2 rounded-lg border border-edge bg-bg px-3 py-2 font-mono text-sm"
            >
              <span className="w-5 text-right text-xs text-muted">{i + 1}</span>
              <span>{w}</span>
            </li>
          ))}
        </ol>
        <p className="mb-4 rounded-lg border border-brand-deep/60 bg-brand-deep/15 px-3 py-2 text-sm text-brand-hover">
          {t("setup.phraseWarning")}
        </p>
        <label className="mb-5 flex cursor-pointer items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={noted}
            onChange={(e) => setNoted(e.target.checked)}
            className="h-4 w-4 accent-brand"
          />
          {t("setup.phraseConfirm")}
        </label>
        <Button className="w-full" disabled={!noted} onClick={onDone}>
          {t("setup.phraseContinue")}
        </Button>
      </Card>
    </AuthShell>
  );
}
