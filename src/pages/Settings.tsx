import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { api, errorText, MIN_PASSWORD_LEN, type ServerInfo } from "../api";
import { Badge, Button, Card, ErrorBanner, Field, PageHeader, SecretInput, useToast } from "../components/ui";
import { t } from "../i18n";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[12rem_1fr] items-start gap-4 py-3">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="min-w-0 text-sm">{children}</dd>
    </div>
  );
}

function CopyBlock({ text }: { text: string }) {
  const toast = useToast();
  return (
    <div className="flex items-start gap-2">
      <code className="flex-1 rounded-lg border border-edge bg-bg px-3 py-2 font-mono text-xs break-all select-text">
        {text}
      </code>
      <Button
        size="sm"
        variant="secondary"
        onClick={async () => {
          try {
            await api.copyText(text);
            toast(t("common.copied"));
          } catch (e) {
            toast(errorText(e), "error");
          }
        }}
      >
        {t("common.copy")}
      </Button>
    </div>
  );
}

export function Settings() {
  const [info, setInfo] = useState<ServerInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.serverInfo().then(setInfo, (e) => setError(errorText(e)));
  }, []);

  return (
    <>
      <PageHeader title={t("settings.title")} subtitle={t("settings.subtitle")} />
      <ErrorBanner message={error} />
      {info && (
        <div className="flex flex-col gap-6">
          <Card className="p-5">
            <h2 className="font-semibold">{t("settings.serverTitle")}</h2>
            <p className="mt-1 text-sm text-muted">{t("settings.serverIntro")}</p>
            <dl className="mt-3 divide-y divide-edge">
              <Row label={t("settings.address")}>
                <span className="font-mono">https://{info.address}</span>
              </Row>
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
              <Row label={t("settings.fingerprint")}>
                <CopyBlock text={info.fingerprint} />
              </Row>
              <Row label={t("settings.dataDir")}>
                <span className="font-mono text-xs break-all text-muted">{info.data_dir}</span>
              </Row>
            </dl>
          </Card>
          <Card className="p-5">
            <h2 className="font-semibold">{t("settings.cliTitle")}</h2>
            <p className="mt-1 mb-3 text-sm text-muted">{t("settings.cliIntro")}</p>
            <CopyBlock text={`darkey login --fingerprint ${info.fingerprint}`} />
          </Card>
          <ChangePassword />
        </div>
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
    <Card className="p-5">
      <h2 className="font-semibold">{t("settings.passwordTitle")}</h2>
      <p className="mt-1 mb-4 text-sm text-muted">{t("settings.passwordIntro")}</p>
      <form onSubmit={submit} className="grid max-w-xl grid-cols-2 gap-4">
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
    </Card>
  );
}
