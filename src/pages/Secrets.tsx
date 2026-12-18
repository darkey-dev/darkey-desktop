import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, errorText, SECRET_NAME_RE, type Project, type SecretMeta } from "../api";
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  Field,
  Input,
  Modal,
  PageHeader,
  SecretInput,
  useToast,
} from "../components/ui";
import { formatDate } from "../format";
import { t } from "../i18n";

const REVEAL_SECS = 10;

type Revealed = { name: string; value: string; left: number };

export function Secrets({ project, onBack }: { project: Project; onBack: () => void }) {
  const toast = useToast();
  const [secrets, setSecrets] = useState<SecretMeta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ name: string | null } | null>(null);
  const [toDelete, setToDelete] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Revealed | null>(null);

  const load = useCallback(async () => {
    try {
      setSecrets(await api.secrets(project.id));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [project.id]);

  useEffect(() => {
    load();
  }, [load]);

  const revealing = revealed !== null;
  useEffect(() => {
    if (!revealing) return;
    const timer = setInterval(() => {
      setRevealed((r) => (r && r.left > 1 ? { ...r, left: r.left - 1 } : null));
    }, 1000);
    return () => clearInterval(timer);
  }, [revealing]);

  useEffect(() => () => setRevealed(null), [project.id]);

  async function reveal(name: string) {
    try {
      const value = await api.revealSecret(project.id, name);
      setRevealed({ name, value, left: REVEAL_SECS });
    } catch (e) {
      toast(errorText(e), "error");
    }
  }

  async function copy(name: string) {
    try {
      const secs = await api.copySecret(project.id, name);
      toast(t("secrets.copiedFor", { s: secs }));
    } catch (e) {
      toast(errorText(e), "error");
    }
  }

  const addButton = <Button onClick={() => setEditing({ name: null })}>{t("secrets.add")}</Button>;

  return (
    <>
      <button type="button" onClick={onBack} className="mb-3 text-sm text-muted hover:text-fg">
        ← {t("nav.projects")}
      </button>
      <PageHeader title={project.name} subtitle={t("secrets.subtitle")} actions={addButton} />
      <ErrorBanner message={error} />
      {secrets && secrets.length === 0 && (
        <EmptyState title={t("secrets.empty")} hint={t("secrets.emptyHint")} action={addButton} />
      )}
      {secrets && secrets.length > 0 && (
        <Card className="divide-y divide-edge">
          {secrets.map((s) => {
            const shown = revealed?.name === s.name ? revealed : null;
            return (
              <div key={s.name} className="px-5 py-4">
                <div className="flex items-center gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono font-medium">{s.name}</p>
                    <p className="mt-0.5 text-xs text-muted">
                      {t("secrets.createdOn", { date: formatDate(s.created_at) })} ·{" "}
                      {t("secrets.updatedOn", { date: formatDate(s.updated_at) })}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    {shown ? (
                      <Button size="sm" variant="secondary" onClick={() => setRevealed(null)}>
                        {t("secrets.hideNow")}
                      </Button>
                    ) : (
                      <Button size="sm" variant="secondary" onClick={() => reveal(s.name)}>
                        {t("secrets.reveal")}
                      </Button>
                    )}
                    <Button size="sm" variant="secondary" onClick={() => copy(s.name)}>
                      {t("secrets.copy")}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditing({ name: s.name })}>
                      {t("secrets.edit")}
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => setToDelete(s.name)}>
                      {t("common.delete")}
                    </Button>
                  </div>
                </div>
                {shown && (
                  <div className="mt-3 flex items-center gap-3">
                    <code className="min-w-0 flex-1 rounded-md border border-brand-deep/60 bg-bg px-3 py-2 font-mono text-xs break-all select-text">
                      {shown.value}
                    </code>
                    <span className="shrink-0 text-xs text-muted">{t("secrets.hidesIn", { s: shown.left })}</span>
                  </div>
                )}
              </div>
            );
          })}
        </Card>
      )}

      {editing && (
        <SecretForm
          projectId={project.id}
          existingName={editing.name}
          existingNames={secrets?.map((s) => s.name) ?? []}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setRevealed(null);
            toast(t("secrets.saved"));
            load();
          }}
        />
      )}
      {toDelete && (
        <ConfirmDialog
          title={t("secrets.deleteTitle", { name: toDelete })}
          body={t("secrets.deleteBody")}
          confirmLabel={t("common.delete")}
          onClose={() => setToDelete(null)}
          onConfirm={async () => {
            try {
              await api.deleteSecret(project.id, toDelete);
              if (revealed?.name === toDelete) setRevealed(null);
              toast(t("secrets.deleted"));
              load();
            } catch (e) {
              toast(errorText(e), "error");
            }
            setToDelete(null);
          }}
        />
      )}
    </>
  );
}

function SecretForm({
  projectId,
  existingName,
  existingNames,
  onClose,
  onSaved,
}: {
  projectId: string;
  existingName: string | null;
  existingNames: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(existingName ?? "");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const nameInvalid = name.length > 0 && !SECRET_NAME_RE.test(name);
  const overwrites = existingName === null && existingNames.includes(name);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!SECRET_NAME_RE.test(name)) return setError(t("secrets.nameInvalid"));
    if (!value) return setError(t("secrets.valueRequired"));
    setBusy(true);
    try {
      await api.putSecret(projectId, name, value);
      setValue("");
      onSaved();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <Modal
      title={existingName ? t("secrets.editTitle", { name: existingName }) : t("secrets.addTitle")}
      onClose={onClose}
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field
          label={t("secrets.name")}
          hint={overwrites ? t("secrets.exists") : t("secrets.nameHint")}
          error={nameInvalid ? t("secrets.nameInvalid") : null}
        >
          {(id) => (
            <Input
              id={id}
              value={name}
              readOnly={existingName !== null}
              onChange={(e) => setName(e.target.value.toUpperCase().replace(/[\s-]/g, "_"))}
              placeholder={t("secrets.namePlaceholder")}
              className="font-mono read-only:text-muted"
              spellCheck={false}
              autoComplete="off"
              autoFocus={existingName === null}
            />
          )}
        </Field>
        <Field label={t("secrets.value")} hint={existingName ? t("secrets.editHint") : undefined}>
          {(id) => (
            <SecretInput
              id={id}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={t("secrets.valuePlaceholder")}
              autoFocus={existingName !== null}
            />
          )}
        </Field>
        <ErrorBanner message={error} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" disabled={busy || nameInvalid || !name || !value}>
            {t("common.save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
