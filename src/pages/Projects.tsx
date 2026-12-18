import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, errorText, type Project } from "../api";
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
  useToast,
} from "../components/ui";
import { formatDate } from "../format";
import { t } from "../i18n";

function CopyId({ id }: { id: string }) {
  const toast = useToast();
  return (
    <button
      type="button"
      title={t("projects.copyId")}
      onClick={async () => {
        try {
          await api.copyText(id);
          toast(t("projects.idCopied"));
        } catch (e) {
          toast(errorText(e), "error");
        }
      }}
      className="mt-1 inline-flex max-w-full items-center gap-1.5 rounded border border-edge bg-bg px-1.5 py-0.5 font-mono text-[11px] text-muted hover:border-brand-deep hover:text-text"
    >
      <span className="truncate select-text">{id}</span>
      <span className="shrink-0 text-brand">{t("common.copy")}</span>
    </button>
  );
}

export function Projects({ onOpen }: { onOpen: (p: Project) => void }) {
  const toast = useToast();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [toRotate, setToRotate] = useState<Project | null>(null);
  const [toDelete, setToDelete] = useState<Project | null>(null);

  const load = useCallback(async () => {
    try {
      setProjects(await api.projects());
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const createButton = <Button onClick={() => setCreating(true)}>{t("projects.create")}</Button>;

  return (
    <>
      <PageHeader title={t("projects.title")} subtitle={t("projects.subtitle")} actions={createButton} />
      <ErrorBanner message={error} />
      {projects && projects.length === 0 && (
        <EmptyState title={t("projects.empty")} hint={t("projects.emptyHint")} action={createButton} />
      )}
      {projects && projects.length > 0 && (
        <Card className="divide-y divide-edge">
          {projects.map((p) => (
            <div key={p.id} className="flex items-center gap-4 px-5 py-4">
              <button type="button" onClick={() => onOpen(p)} className="min-w-0 flex-1 text-left">
                <p className="truncate font-medium hover:text-brand-hover">{p.name}</p>
                <p className="mt-0.5 text-xs text-muted">
                  {t("projects.created", { date: formatDate(p.created_at) })}
                  {p.rotated_at && <> · {t("projects.rotated", { date: formatDate(p.rotated_at) })}</>}
                </p>
              </button>
              <CopyId id={p.id} />
              <div className="flex shrink-0 gap-2">
                <Button size="sm" variant="secondary" onClick={() => onOpen(p)}>
                  {t("projects.open")}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setToRotate(p)}>
                  {t("projects.rotate")}
                </Button>
                <Button size="sm" variant="danger" onClick={() => setToDelete(p)}>
                  {t("common.delete")}
                </Button>
              </div>
            </div>
          ))}
        </Card>
      )}

      {creating && (
        <CreateProject
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            toast(t("projects.createdOk"));
            load();
          }}
        />
      )}
      {toRotate && (
        <ConfirmDialog
          title={t("projects.rotateTitle", { name: toRotate.name })}
          body={t("projects.rotateBody")}
          confirmLabel={t("projects.rotate")}
          onClose={() => setToRotate(null)}
          onConfirm={async () => {
            try {
              await api.rotateProject(toRotate.id);
              toast(t("projects.rotated_ok"));
              load();
            } catch (e) {
              toast(errorText(e), "error");
            }
            setToRotate(null);
          }}
        />
      )}
      {toDelete && (
        <ConfirmDialog
          title={t("projects.deleteTitle", { name: toDelete.name })}
          body={t("projects.deleteBody")}
          confirmLabel={t("common.delete")}
          onClose={() => setToDelete(null)}
          onConfirm={async () => {
            try {
              await api.deleteProject(toDelete.id);
              toast(t("projects.deleted"));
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

function CreateProject({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 100) return setError(t("projects.nameRequired"));
    setBusy(true);
    try {
      await api.createProject(trimmed);
      onCreated();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <Modal title={t("projects.create")} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label={t("projects.newName")}>
          {(id) => (
            <Input
              id={id}
              value={name}
              maxLength={100}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("projects.newPlaceholder")}
              autoFocus
            />
          )}
        </Field>
        <ErrorBanner message={error} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" disabled={busy || !name.trim()}>
            {t("common.create")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
