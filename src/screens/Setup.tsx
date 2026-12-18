import { useState, type FormEvent } from "react";
import { api, errorText, MAX_USERNAME_LEN, MIN_PASSWORD_LEN } from "../api";
import { Button, Checkbox, ErrorBanner, Field, Input, SecretInput } from "../components/ui";
import { t } from "../i18n";
import { AuthShell, GateCard } from "./AuthShell";

export function Setup({
  onCreated,
  onChangeServer,
}: {
  onCreated: (recoveryPhrase: string) => void;
  onChangeServer: () => void;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const tooShort = password.length > 0 && [...password].length < MIN_PASSWORD_LEN;
  const mismatch = confirm.length > 0 && confirm !== password;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const name = username.trim();
    if (!name || [...name].length > MAX_USERNAME_LEN) return setError(t("setup.usernameInvalid", { max: MAX_USERNAME_LEN }));
    if ([...password].length < MIN_PASSWORD_LEN) return setError(t("setup.tooShort", { min: MIN_PASSWORD_LEN }));
    if (password !== confirm) return setError(t("setup.mismatch"));
    setBusy(true);
    setError(null);
    try {
      const { recovery_phrase } = await api.init(name, password);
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
      <GateCard title={t("setup.title")} intro={t("setup.intro")}>
        <form onSubmit={submit} className="flex flex-col gap-5">
          <Field label={t("setup.username")} hint={t("setup.usernameHint")}>
            {(id) => (
              <Input
                id={id}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                maxLength={MAX_USERNAME_LEN}
                autoComplete="username"
                autoFocus
              />
            )}
          </Field>
          <Field
            label={t("setup.password")}
            hint={t("setup.hint", { min: MIN_PASSWORD_LEN })}
            error={tooShort ? t("setup.tooShort", { min: MIN_PASSWORD_LEN }) : null}
          >
            {(id) => <SecretInput id={id} value={password} onChange={(e) => setPassword(e.target.value)} />}
          </Field>
          <Field label={t("setup.confirmPassword")} error={mismatch ? t("setup.mismatch") : null}>
            {(id) => <SecretInput id={id} value={confirm} onChange={(e) => setConfirm(e.target.value)} />}
          </Field>
          <ErrorBanner message={error} />
          <Button
            type="submit"
            size="lg"
            className="w-full"
            disabled={busy || tooShort || mismatch || !username.trim() || !password || !confirm}
          >
            {busy ? t("setup.creating") : t("setup.submit")}
          </Button>
        </form>
      </GateCard>
      <ChangeServerLink onClick={onChangeServer} />
    </AuthShell>
  );
}

/** Under the gate card: back to the choice of server, for a wrong pick or a move. */
export function ChangeServerLink({ onClick, where }: { onClick: () => void; where?: string | null }) {
  return (
    <p className="mt-5 text-center text-[13px] text-faint">
      {where && <span className="mr-1.5">{where} ·</span>}
      <button type="button" onClick={onClick} className="font-medium text-muted underline-offset-4 hover:text-fg hover:underline">
        {t("server.change")}
      </button>
    </p>
  );
}

export function RecoveryPhrase({ phrase, onDone }: { phrase: string; onDone: () => void }) {
  const [noted, setNoted] = useState(false);
  const words = phrase.split(/\s+/).filter(Boolean);
  return (
    <AuthShell>
      <GateCard title={t("setup.phraseTitle")} intro={t("setup.phraseIntro")}>
        <ol className="grid grid-cols-3 gap-2 select-text">
          {words.map((w, i) => (
            <li
              key={i}
              className="flex animate-enter items-baseline gap-2 rounded-full bg-raised px-3.5 py-2 font-mono text-[13px]"
            >
              <span className="w-4 text-right text-[11px] text-faint tabular-nums">{i + 1}</span>
              <span className="truncate">{w}</span>
            </li>
          ))}
        </ol>
        <p className="mt-5 rounded-[18px] border border-brand/30 bg-brand/10 px-4 py-3 text-[13px] leading-relaxed text-brand-light">
          {t("setup.phraseWarning")}
        </p>
        <div className="mt-4 -ml-3">
          <Checkbox checked={noted} onChange={() => setNoted((n) => !n)}>
            {t("setup.phraseConfirm")}
          </Checkbox>
        </div>
        <Button size="lg" className="mt-5 w-full" disabled={!noted} onClick={onDone}>
          {t("setup.phraseContinue")}
        </Button>
      </GateCard>
    </AuthShell>
  );
}
