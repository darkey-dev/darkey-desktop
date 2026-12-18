import { useState, type FormEvent, type ReactNode } from "react";
import { api, errorText, type Probe, type VaultStatus } from "../api";
import { Button, cx, ErrorBanner, Field, Icon, Input, type IconName } from "../components/ui";
import { t } from "../i18n";
import { AuthShell, GateCard } from "./AuthShell";

function Choice({
  icon,
  title,
  body,
  disabled,
  onClick,
}: {
  icon: IconName;
  title: string;
  body: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "group flex w-full items-start gap-4 rounded-[24px] border border-edge bg-raised/60 p-4 text-left",
        "transition-[border-color,background] duration-200 hover:border-brand/40 hover:bg-raised disabled:opacity-50",
      )}
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-selected text-brand-light">
        <Icon name={icon} className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1 pt-0.5">
        <span className="block text-[15px] font-semibold text-fg">{title}</span>
        <span className="mt-1 block text-[13px] leading-relaxed text-muted">{body}</span>
      </span>
      <Icon name="chevron" className="mt-3 text-faint transition-colors group-hover:text-fg" />
    </button>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="py-3">
      <div className="text-[11px] font-bold tracking-[0.14em] text-faint uppercase">{label}</div>
      <div className="mt-1.5 text-[13px] leading-relaxed">{children}</div>
    </div>
  );
}

/** First launch, or after "change server": where the vault lives. */
export function ServerSetup({ onConnected }: { onConnected: (status: VaultStatus) => void }) {
  const [step, setStep] = useState<"choose" | "remote">("choose");
  const [url, setUrl] = useState("");
  const [probe, setProbe] = useState<Probe | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const useLocal = () => run(async () => onConnected(await api.connectServer({ mode: "local" })));

  function check(e: FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    setProbe(null);
    run(async () => setProbe(await api.probeServer(url.trim())));
  }

  // A certificate the system already trusts is not pinned, so that its renewals keep working.
  const trust = () =>
    run(async () => {
      if (!probe) return;
      const fingerprint = probe.trustedBySystem ? null : probe.fingerprint;
      onConnected(await api.connectServer({ mode: "remote", url: url.trim(), fingerprint }));
    });

  if (step === "choose") {
    return (
      <AuthShell>
        <GateCard title={t("server.title")} intro={t("server.intro")}>
          <div className="flex flex-col gap-3">
            <Choice
              icon="computer"
              title={t("server.localTitle")}
              body={t("server.localBody")}
              disabled={busy}
              onClick={useLocal}
            />
            <Choice
              icon="globe"
              title={t("server.remoteTitle")}
              body={t("server.remoteBody")}
              disabled={busy}
              onClick={() => {
                setError(null);
                setStep("remote");
              }}
            />
          </div>
          <div className="mt-4">
            <ErrorBanner message={error} />
          </div>
        </GateCard>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <GateCard title={t("server.remoteTitle")} intro={t("server.remoteIntro")}>
        <form onSubmit={check} className="flex flex-col gap-4">
          <Field label={t("server.url")} hint={probe ? undefined : t("server.urlHint")}>
            {(id) => (
              <Input
                id={id}
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  setProbe(null);
                }}
                placeholder="https://darkey.exemple.fr"
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                autoFocus
                className="font-mono text-[13px]"
              />
            )}
          </Field>

          {probe && (
            <div className="animate-enter rounded-[22px] bg-bg/60 px-4 py-1 ring-1 ring-edge">
              <div className="divide-y divide-edge">
                <Fact label={t("server.vault")}>
                  {probe.status.initialized
                    ? probe.status.username
                      ? t("server.vaultOf", { name: probe.status.username })
                      : t("server.vaultExists")
                    : t("server.vaultEmpty")}
                </Fact>
                <Fact label={t("server.certificate")}>
                  <p className="text-muted">
                    {probe.trustedBySystem ? t("server.trusted") : t("server.selfSigned")}
                  </p>
                  {!probe.trustedBySystem && (
                    <code className="mt-2 block font-mono text-[12px] leading-relaxed break-all text-fg/90 select-text">
                      {probe.fingerprint}
                    </code>
                  )}
                </Fact>
              </div>
            </div>
          )}

          <ErrorBanner message={error} />

          <div className="flex gap-2">
            <Button
              variant="ghost"
              size="lg"
              disabled={busy}
              onClick={() => {
                setStep("choose");
                setProbe(null);
                setError(null);
              }}
            >
              {t("common.back")}
            </Button>
            {probe ? (
              <Button size="lg" className="flex-1" disabled={busy} onClick={trust}>
                {busy ? t("server.connecting") : probe.trustedBySystem ? t("server.connect") : t("server.trust")}
              </Button>
            ) : (
              <Button type="submit" size="lg" className="flex-1" disabled={busy || !url.trim()}>
                {busy ? t("server.checking") : t("server.check")}
              </Button>
            )}
          </div>
        </form>
      </GateCard>
    </AuthShell>
  );
}
