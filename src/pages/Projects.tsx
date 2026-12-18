import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, errorText, type Project } from "../api";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  Field,
  Icon,
  IconButton,
  Input,
  Modal,
  Monogram,
  PageHeader,
  SectionLabel,
  Tile,
  useToast,
} from "../components/ui";
import { formatDate } from "../format";
import { t } from "../i18n";

/** The project id, needed by `darkey run --project`: small, monospace, one click to copy. */
function CopyId({ id }: { id: string }) {
  const toast = useToast();
  return (
    <button
      type="button"
      title={t("projects.copyId")}
      onClick={async (e) => {
        e.stopPropagation();
        try {
          await api.copyText(id);
          toast(t("projects.idCopied"));
        } catch (err) {
          toast(errorText(err), "error");
        }
      }}
      className="group/id mt-2 inline-flex max-w-full items-center gap-2 rounded-full bg-bg/60 py-1 pr-2.5 pl-3 font-mono text-[11.5px] text-faint ring-1 ring-edge transition-colors hover:text-fg hover:ring-brand/40"
    >
      <span className="truncate">{id}</span>
      <Icon name="copy" className="h-3.5 w-3.5 text-faint group-hover/id:text-brand-light" />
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

  const createButton = (
    <Button onClick={() => setCreating(true)}>
      <Icon name="plus" />
      {t("projects.create")}
    </Button>
  );

  return (
    <>
      <PageHeader title={t("projects.title")} subtitle={t("projects.subtitle")} actions={createButton} />
      <ErrorBanner message={error} />
      {projects && projects.length === 0 && (
        <EmptyState title={t("projects.empty")} hint={t("projects.emptyHint")} action={createButton} />
      )}
      {projects && projects.length > 0 && (
        <>
          <SectionLabel>{t("projects.listLabel")}</SectionLabel>
          <ul className="flex flex-col gap-2">
            {projects.map((p) => (
              <li key={p.id}>
                <Tile className="flex items-center gap-4 py-4 pr-4 pl-4">
                  <Monogram name={p.name} />
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => onOpen(p)}
                      className="block max-w-full text-left"
                      aria-label={t("projects.openNamed", { name: p.name })}
                    >
                      <p className="truncate text-[15px] font-semibold hover:text-brand-light">{p.name}</p>
                      <p className="mt-0.5 truncate text-[12.5px] text-muted">
                        {t("projects.created", { date: formatDate(p.created_at) })}
                        {p.rotated_at && <> · {t("projects.rotated", { date: formatDate(p.rotated_at) })}</>}
                      </p>
                    </button>
                    <CopyId id={p.id} />
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <IconButton icon="rotate" label={t("projects.rotate")} onClick={() => setToRotate(p)} />
                    <IconButton icon="trash" tone="danger" label={t("common.delete")} onClick={() => setToDelete(p)} />
                    <Button size="sm" variant="secondary" className="ml-1" onClick={() => onOpen(p)}>
                      {t("projects.open")}
                      <Icon name="chevron" className="-mr-1 h-3.5 w-3.5" />
                    </Button>
                  </div>
                </Tile>
              </li>
            ))}
          </ul>
        </>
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
    <Modal title={t("projects.create")} intro={t("projects.createIntro")} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-5">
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
        <div className="mt-2 flex justify-end gap-2">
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
