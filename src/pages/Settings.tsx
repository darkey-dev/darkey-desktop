import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { api, errorText, MIN_PASSWORD_LEN, type ServerInfo } from "../api";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  CopyField,
  ErrorBanner,
  Field,
  PageHeader,
  SecretInput,
  useToast,
} from "../components/ui";
import { t } from "../i18n";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[13rem_1fr] items-center gap-4 py-3.5">
      <dt className="font-mono text-[11px] tracking-[0.12em] text-muted uppercase">{label}</dt>
      <dd className="min-w-0 text-[13px]">{children}</dd>
    </div>
  );
}

function Section({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <section className="p-7">
      <h2 className="text-[19px] font-medium tracking-[-0.02em]">{title}</h2>
      <p className="mt-1.5 max-w-xl text-[13px] leading-relaxed text-muted">{intro}</p>
      <div className="mt-5">{children}</div>
    </section>
  );
}

export function Settings({ onChangeServer }: { onChangeServer: () => Promise<void> }) {
  const [info, setInfo] = useState<ServerInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmChange, setConfirmChange] = useState(false);

  useEffect(() => {
    api.serverInfo().then(setInfo, (e) => setError(errorText(e)));
  }, []);

  const remote = info?.mode === "remote" && info.url;
  const server = remote ? info.url! : info ? `https://${info.address}` : "";
  const login = info
    ? `darkey login --server ${server}${info.fingerprint ? ` --fingerprint ${info.fingerprint}` : ""}`
    : "";

  return (
    <>
      <PageHeader title={t("settings.title")} subtitle={t("settings.subtitle")} />
      <ErrorBanner message={error} />
      {info && (
        <Card className="divide-y divide-edge">
          <Section
            title={remote ? t("settings.remoteTitle") : t("settings.serverTitle")}
            intro={remote ? t("settings.remoteIntro") : t("settings.serverIntro")}
          >
            <dl className="-my-3.5 divide-y divide-edge">
              <Row label={t("settings.address")}>
                <span className="font-mono select-text">{server}</span>
              </Row>
              {!remote && (
                <Row label={t("settings.status")}>
                  {info.listening ? (
                    <Badge tone="ok">{t("settings.listening")}</Badge>
                  ) : (
                    <div className="flex flex-col gap-1">
                      <span>
                        <Badge tone="bad">{t("settings.notListening")}</Badge>
                      </span>
                      {info.error && <span className="text-xs text-muted">{info.error}</span>}
                    </div>
                  )}
                </Row>
              )}
              <Row label={t("settings.fingerprint")}>
                {info.fingerprint ? (
                  <CopyField text={info.fingerprint} />
                ) : (
                  <span className="text-muted">{t("settings.systemTrusted")}</span>
                )}
              </Row>
              {!remote && (
                <Row label={t("settings.dataDir")}>
                  <span className="font-mono text-xs break-all text-muted select-text">{info.data_dir}</span>
                </Row>
              )}
            </dl>
            <Button variant="secondary" className="mt-6" onClick={() => setConfirmChange(true)}>
              {t("server.change")}
            </Button>
          </Section>
          <Section
            title={t("settings.cliTitle")}
            intro={info.fingerprint ? t("settings.cliIntro") : t("settings.cliIntroTrusted")}
          >
            <CopyField prompt text={login} />
          </Section>
          <ChangePassword />
        </Card>
      )}
      {confirmChange && (
        <ConfirmDialog
          title={t("settings.changeTitle")}
          body={t("settings.changeBody")}
          confirmLabel={t("server.change")}
          onConfirm={onChangeServer}
          onClose={() => setConfirmChange(false)}
        />
      )}
    </>
  );
}

function ChangePassword() {
  const toast = useToast();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if ([...password].length < MIN_PASSWORD_LEN) return setError(t("setup.tooShort", { min: MIN_PASSWORD_LEN }));
    if (password !== confirm) return setError(t("setup.mismatch"));
    setBusy(true);
    setError(null);
    try {
      await api.changePassword(password);
      setPassword("");
      setConfirm("");
      toast(t("settings.passwordChanged"));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title={t("settings.passwordTitle")} intro={t("settings.passwordIntro")}>
      <form onSubmit={submit} className="grid max-w-2xl grid-cols-2 gap-4">
        <Field label={t("settings.newPassword")} hint={t("setup.hint", { min: MIN_PASSWORD_LEN })}>
          {(id) => <SecretInput id={id} value={password} onChange={(e) => setPassword(e.target.value)} />}
        </Field>
        <Field label={t("settings.confirmPassword")}>
          {(id) => <SecretInput id={id} value={confirm} onChange={(e) => setConfirm(e.target.value)} />}
        </Field>
        <div className="col-span-2">
          <ErrorBanner message={error} />
        </div>
        <div className="col-span-2">
          <Button type="submit" disabled={busy || !password || !confirm}>
            {t("common.save")}
          </Button>
        </div>
      </form>
    </Section>
  );
}
