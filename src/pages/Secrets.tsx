import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, errorText, SECRET_NAME_RE, type Project, type SecretMeta } from "../api";
import {
  Button,
  Card,
  ConfirmDialog,
  CopyField,
  EmptyState,
  ErrorBanner,
  Field,
  Icon,
  IconButton,
  Input,
  Modal,
  PageHeader,
  SecretInput,
  SectionLabel,
  Tile,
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

  const addButton = (
    <Button onClick={() => setEditing({ name: null })}>
      <Icon name="plus" />
      {t("secrets.add")}
    </Button>
  );

  return (
    <div className="animate-enter">
      <PageHeader
        title={project.name}
        subtitle={t("secrets.subtitle")}
        actions={addButton}
        before={
          <button
            type="button"
            onClick={onBack}
            className="-ml-3 mb-3 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] text-muted transition-colors hover:bg-white/[0.05] hover:text-fg"
          >
            <Icon name="back" className="h-3.5 w-3.5" />
            {t("nav.projects")}
          </button>
        }
      />
      <ErrorBanner message={error} />

      <Card lit className="mb-10 p-6">
        <p className="font-display text-[17px] font-bold">{t("secrets.useTitle")}</p>
        <p className="mt-1 mb-4 text-[13px] leading-relaxed text-muted">{t("secrets.useIntro")}</p>
        <CopyField text={t("agents.tokenUsageExample", { project: project.id })} />
        <div className="mt-3 flex items-center gap-2 pl-1 text-[12px] text-faint">
          <span>{t("secrets.projectId")}</span>
          <code className="font-mono text-muted select-text">{project.id}</code>
        </div>
      </Card>

      {secrets && secrets.length === 0 && (
        <EmptyState title={t("secrets.empty")} hint={t("secrets.emptyHint")} action={addButton} />
      )}
      {secrets && secrets.length > 0 && (
        <>
          <SectionLabel>{t("secrets.title")}</SectionLabel>
          <ul className="flex flex-col gap-2">
            {secrets.map((s) => {
              const shown = revealed?.name === s.name ? revealed : null;
              return (
                <li key={s.name}>
                  <Tile className={shown ? "border-brand/30 bg-raised/60" : undefined}>
                    <div className="flex items-center gap-4 py-3.5 pr-3 pl-4">
                      <span
                        className={
                          "flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors " +
                          (shown ? "bg-brand/20 text-brand-light" : "bg-raised text-faint")
                        }
                      >
                        <Icon name="key" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-mono text-[14px] font-semibold tracking-tight">{s.name}</p>
                        <p className="mt-0.5 text-[12.5px] text-muted">
                          {t("secrets.createdOn", { date: formatDate(s.created_at) })} ·{" "}
                          {t("secrets.updatedOn", { date: formatDate(s.updated_at) })}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {shown ? (
                          <IconButton icon="eyeOff" tone="lit" label={t("secrets.hideNow")} onClick={() => setRevealed(null)} />
                        ) : (
                          <IconButton icon="eye" label={t("secrets.reveal")} onClick={() => reveal(s.name)} />
                        )}
                        <IconButton icon="copy" label={t("secrets.copy")} onClick={() => copy(s.name)} />
                        <IconButton icon="pencil" label={t("secrets.edit")} onClick={() => setEditing({ name: s.name })} />
                        <IconButton icon="trash" tone="danger" label={t("common.delete")} onClick={() => setToDelete(s.name)} />
                      </div>
                    </div>
                    {shown && (
                      <div className="animate-enter px-4 pb-4">
                        <code className="block rounded-[16px] bg-bg/80 px-4 py-3 font-mono text-[12.5px] leading-relaxed break-all text-fg ring-1 ring-brand/25 select-text">
                          {shown.value}
                        </code>
                        <div className="mt-2.5 flex items-center gap-3 px-1">
                          <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/[0.06]">
                            <div key={shown.name} className="h-full origin-left animate-drain rounded-full bg-brand-light/80" />
                          </div>
                          <span className="shrink-0 text-[12px] text-muted tabular-nums">
                            {t("secrets.hidesIn", { s: shown.left })}
                          </span>
                        </div>
                      </div>
                    )}
                  </Tile>
                </li>
              );
            })}
          </ul>
        </>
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
    </div>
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
      intro={existingName ? t("secrets.editHint") : t("secrets.addIntro")}
      onClose={onClose}
    >
      <form onSubmit={submit} className="flex flex-col gap-5">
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
              className="font-mono"
              spellCheck={false}
              autoComplete="off"
              autoFocus={existingName === null}
            />
          )}
        </Field>
        <Field label={t("secrets.value")}>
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
        <div className="mt-2 flex justify-end gap-2">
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
