import { useState, type FormEvent } from "react";
import { api, ApiError, errorText, type UnlockMethod } from "../api";
import { Button, ErrorBanner, Field, SecretInput, Segmented, Textarea } from "../components/ui";
import { t } from "../i18n";
import { AuthShell, GateCard } from "./AuthShell";
import { ChangeServerLink } from "./Setup";

/** How long the light takes to fill the window before the app appears. */
const OPEN_MS = 720;

export function Unlock({
  username,
  where,
  onUnlocked,
  onChangeServer,
}: {
  username: string | null;
  /** The remote host, or null for this computer. */
  where: string | null;
  onUnlocked: () => void;
  onChangeServer: () => void;
}) {
  const [method, setMethod] = useState<UnlockMethod>("password");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!secret.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api.unlock(method, secret);
      setSecret("");
      setOpening(true);
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      setTimeout(onUnlocked, still ? 0 : OPEN_MS);
    } catch (err) {
      setError(err instanceof ApiError && err.code === "unauthorized" ? t("unlock.wrong") : errorText(err));
      setBusy(false);
    }
  }

  return (
    <AuthShell opening={opening}>
      <GateCard title={username ? t("unlock.hello", { name: username }) : t("unlock.title")} intro={t("unlock.intro")}>
        <div className="mb-5">
          <Segmented
            options={[
              { value: "password", label: t("unlock.withPassword") },
              { value: "recovery_phrase", label: t("unlock.withPhrase") },
            ]}
            value={method}
            onChange={(m) => {
              setMethod(m);
              setSecret("");
              setError(null);
            }}
          />
        </div>
        <form onSubmit={submit} className="flex flex-col gap-5">
          {method === "password" ? (
            <Field label={t("unlock.password")}>
              {(id) => <SecretInput id={id} value={secret} onChange={(e) => setSecret(e.target.value)} autoFocus />}
            </Field>
          ) : (
            <Field label={t("unlock.phrase")}>
              {(id) => (
                <Textarea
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
                  className="font-mono"
                />
              )}
            </Field>
          )}
          <ErrorBanner message={error} />
          <Button type="submit" size="lg" className="w-full" disabled={busy || !secret.trim()}>
            {busy ? t("unlock.unlocking") : t("unlock.submit")}
          </Button>
        </form>
      </GateCard>
      {!opening && <ChangeServerLink onClick={onChangeServer} where={where ?? t("server.thisComputer")} />}
    </AuthShell>
  );
}
