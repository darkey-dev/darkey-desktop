import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import {
  api,
  errorText,
  MAX_FILE_SIZE,
  onFileDrop,
  SECRET_NAME_RE,
  type PickedFile,
  type Project,
  type SecretMeta,
} from "../api";
import {
  Button,
  Card,
  ConfirmDialog,
  CopyField,
  cx,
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
  Segmented,
  listClass,
  Tile,
  useToast,
} from "../components/ui";
import { formatDate, formatSize } from "../format";
import { t } from "../i18n";

const REVEAL_SECS = 10;

type Revealed = { name: string; value: string; left: number };
type Kind = SecretMeta["kind"];
type Editing = { existing: SecretMeta | null; kind: Kind; file: PickedFile | null };

/** "AuthKey_ABC123.p8" → "AUTHKEY_ABC123": a starting point the user can edit. */
export function suggestName(filename: string): string {
  const dot = filename.lastIndexOf(".");
  const stem = dot > 0 ? filename.slice(0, dot) : filename;
  let name = stem
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!name) name = "FILE";
  if (/^[0-9]/.test(name)) name = `FILE_${name}`;
  return name.slice(0, 128);
}

export function Secrets({ project, onBack }: { project: Project; onBack: () => void }) {
  const toast = useToast();
  const [secrets, setSecrets] = useState<SecretMeta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [dragging, setDragging] = useState(false);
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

  // A file dropped anywhere on the page opens the form with it, or goes into the open form.
  const toastRef = useRef(toast);
  toastRef.current = toast;
  useEffect(
    () =>
      onFileDrop({
        over: setDragging,
        drop: async (paths) => {
          if (paths.length !== 1) return toastRef.current(t("secrets.dropOne"), "error");
          try {
            const file = await api.inspectFile(paths[0]);
            setEditing((e) => ({ existing: e?.existing ?? null, kind: "file", file }));
          } catch (err) {
            toastRef.current(errorText(err), "error");
          }
        },
      }),
    [],
  );

  async function reveal(name: string) {
    try {
      const value = await api.revealSecret(project.id, name);
      setRevealed({ name, value, left: REVEAL_SECS });
    } catch (e) {
      toast(errorText(e), "error");
    }
  }

  async function exportFile(name: string) {
    try {
      const path = await api.exportSecret(project.id, name);
      if (path) toast(t("secrets.exported", { path }));
    } catch (e) {
      toast(errorText(e), "error");
    }
  }

  async function copyUsage(name: string) {
    try {
      await api.copyText(`$${name}`);
      toast(t("secrets.usageCopied", { name }));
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
    <Button onClick={() => setEditing({ existing: null, kind: "text", file: null })}>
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
            className="mb-4 inline-flex items-center gap-1.5 font-mono text-[11px] tracking-[0.14em] text-muted uppercase transition-colors hover:text-fg"
          >
            <Icon name="back" className="h-3.5 w-3.5" />
            {t("nav.projects")}
          </button>
        }
      />
      <ErrorBanner message={error} />

      <Card className="mb-10 p-6">
        <p className="text-[16px] font-medium">{t("secrets.useTitle")}</p>
        <p className="mt-1 mb-4 text-[13px] leading-relaxed text-muted">{t("secrets.useIntro")}</p>
        <CopyField prompt text={t("agents.tokenUsageExample", { project: project.id })} />
        <div className="mt-3 flex items-center gap-2 font-mono text-[11.5px] text-faint">
          <span className="tracking-[0.1em] uppercase">{t("secrets.projectId")}</span>
          <code className="text-muted select-text">{project.id}</code>
        </div>
      </Card>

      {secrets && secrets.length === 0 && (
        <EmptyState title={t("secrets.empty")} hint={t("secrets.emptyHint")} action={addButton} />
      )}
      {secrets && secrets.length > 0 && (
        <>
          <SectionLabel>{t("secrets.title")}</SectionLabel>
          <ul className={listClass}>
            {secrets.map((s) => {
              const shown = revealed?.name === s.name ? revealed : null;
              const isFile = s.kind === "file";
              return (
                <li key={s.name}>
                  <Tile className={shown ? "bg-raised/60 shadow-[inset_2px_0_0_var(--color-brand)]" : undefined}>
                    <div className="flex items-center gap-4 py-3 pr-3 pl-4">
                      <span
                        className={
                          "flex h-9 w-9 shrink-0 items-center justify-center border transition-colors " +
                          (shown ? "border-brand/50 bg-brand/10 text-brand-light" : "border-edge bg-bg text-faint")
                        }
                      >
                        <Icon name={isFile ? "file" : "key"} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <p className="truncate font-mono text-[13.5px] font-medium">{s.name}</p>
                          {isFile && (
                            <span className="inline-flex min-w-0 items-center gap-1.5 border border-edge px-1.5 py-[3px] font-mono text-[11px] leading-none text-muted">
                              <span className="truncate">{s.filename}</span>
                              {s.size !== null && <span className="shrink-0 text-faint">· {formatSize(s.size)}</span>}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-[12.5px] text-muted">
                          {t("secrets.createdOn", { date: formatDate(s.created_at) })} ·{" "}
                          {t("secrets.updatedOn", { date: formatDate(s.updated_at) })}
                        </p>
                        {isFile && (
                          <p className="mt-1 truncate font-mono text-[11.5px] text-faint">
                            {t("secrets.fileUsage", { name: s.name, filename: s.filename ?? "" })}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {isFile ? (
                          <>
                            <Button size="sm" variant="secondary" onClick={() => exportFile(s.name)}>
                              <Icon name="download" className="h-3.5 w-3.5" />
                              {t("secrets.export")}
                            </Button>
                            <IconButton icon="terminal" label={t("secrets.copyUsage")} onClick={() => copyUsage(s.name)} />
                            <IconButton
                              icon="upload"
                              label={t("secrets.replace")}
                              onClick={() => setEditing({ existing: s, kind: "file", file: null })}
                            />
                          </>
                        ) : (
                          <>
                            {shown ? (
                              <IconButton icon="eyeOff" tone="lit" label={t("secrets.hideNow")} onClick={() => setRevealed(null)} />
                            ) : (
                              <IconButton icon="eye" label={t("secrets.reveal")} onClick={() => reveal(s.name)} />
                            )}
                            <IconButton icon="copy" label={t("secrets.copy")} onClick={() => copy(s.name)} />
                            <IconButton
                              icon="pencil"
                              label={t("secrets.edit")}
                              onClick={() => setEditing({ existing: s, kind: "text", file: null })}
                            />
                          </>
                        )}
                        <IconButton icon="trash" tone="danger" label={t("common.delete")} onClick={() => setToDelete(s.name)} />
                      </div>
                    </div>
                    {shown && (
                      <div className="animate-enter px-4 pb-4">
                        <code className="block border border-brand/40 bg-bg px-4 py-3 font-mono text-[12.5px] leading-relaxed break-all text-fg select-text">
                          {shown.value}
                        </code>
                        <div className="mt-2.5 flex items-center gap-3">
                          <div className="h-[2px] flex-1 overflow-hidden bg-edge">
                            <div key={shown.name} className="h-full origin-left animate-drain bg-brand" />
                          </div>
                          <span className="shrink-0 font-mono text-[11.5px] text-muted tabular-nums">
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
          editing={editing}
          onKind={(kind) => setEditing({ ...editing, kind })}
          onFile={(file) => setEditing({ ...editing, kind: "file", file })}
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
      {dragging && !editing && !toDelete && <DropOverlay project={project.name} />}
    </div>
  );
}

function DropOverlay({ project }: { project: string }) {
  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-40 flex animate-enter items-center justify-center bg-black/75 p-10">
      <div className="flex h-full w-full flex-col items-center justify-center border border-brand bg-brand/[0.04] text-center">
        <Icon name="upload" className="mb-5 h-7 w-7 text-brand-light" />
        <p className="text-[24px] font-medium tracking-[-0.025em]">{t("secrets.dropTitle")}</p>
        <p className="mt-2 text-sm text-muted">{t("secrets.dropHint", { project })}</p>
      </div>
    </div>,
    document.body,
  );
}

function SecretForm({
  projectId,
  editing,
  onKind,
  onFile,
  existingNames,
  onClose,
  onSaved,
}: {
  projectId: string;
  editing: Editing;
  onKind: (kind: Kind) => void;
  onFile: (file: PickedFile) => void;
  existingNames: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const existingName = editing.existing?.name ?? null;
  const { kind, file } = editing;
  const [name, setName] = useState(existingName ?? (file ? suggestName(file.filename) : ""));
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The name follows the file until the user types one.
  const [nameTouched, setNameTouched] = useState(existingName !== null);

  useEffect(() => {
    if (file && !nameTouched) setName(suggestName(file.filename));
    setError(null);
  }, [file, nameTouched]);

  const nameInvalid = name.length > 0 && !SECRET_NAME_RE.test(name);
  const overwrites = existingName === null && existingNames.includes(name);
  const tooLarge = !!file && file.size > MAX_FILE_SIZE;
  const ready = kind === "text" ? !!value : !!file && !tooLarge;

  async function pick() {
    try {
      const picked = await api.pickFile();
      if (picked) onFile(picked);
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!SECRET_NAME_RE.test(name)) return setError(t("secrets.nameInvalid"));
    if (kind === "text" && !value) return setError(t("secrets.valueRequired"));
    if (kind === "file" && !file) return setError(t("secrets.fileRequired"));
    if (tooLarge) return setError(t("secrets.fileTooLarge"));
    setBusy(true);
    try {
      if (kind === "file" && file) await api.putSecretFile(projectId, name, file.path);
      else await api.putSecret(projectId, name, value);
      setValue("");
      onSaved();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  const title = existingName
    ? t(editing.existing?.kind === "file" ? "secrets.replaceTitle" : "secrets.editTitle", { name: existingName })
    : t("secrets.addTitle");
  const intro = existingName
    ? editing.existing?.kind === "file"
      ? t("secrets.replaceHint")
      : t("secrets.editHint")
    : kind === "file"
      ? t("secrets.addIntroFile")
      : t("secrets.addIntro");

  return (
    <Modal title={title} intro={intro} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-5">
        <Segmented<Kind>
          options={[
            { value: "text", label: t("secrets.kindText") },
            { value: "file", label: t("secrets.kindFile") },
          ]}
          value={kind}
          onChange={onKind}
        />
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
              onChange={(e) => {
                setNameTouched(true);
                setName(e.target.value.toUpperCase().replace(/[\s-]/g, "_"));
              }}
              placeholder={kind === "file" ? "APPLE_AUTH_KEY" : t("secrets.namePlaceholder")}
              className="font-mono"
              spellCheck={false}
              autoComplete="off"
              autoFocus={existingName === null && kind === "text"}
            />
          )}
        </Field>
        {kind === "text" ? (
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
        ) : (
          <div className="flex flex-col gap-2">
            <span className="text-[13px] font-medium text-fg">{t("secrets.file")}</span>
            {file ? (
              <div
                className={cx(
                  "flex items-center gap-3 border bg-bg py-2.5 pr-2.5 pl-3.5",
                  tooLarge ? "border-brand/60" : "border-edge",
                )}
              >
                <Icon name="file" className="text-brand-light" />
                <span className="min-w-0 flex-1 truncate font-mono text-[13px]" title={file.path}>
                  {file.filename}
                </span>
                <span className="shrink-0 font-mono text-[12px] text-muted tabular-nums">{formatSize(file.size)}</span>
                <Button size="sm" variant="ghost" onClick={pick}>
                  {t("secrets.fileChange")}
                </Button>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2.5 border border-edge bg-bg px-4 py-6 text-center">
                <Icon name="upload" className="h-5 w-5 text-faint" />
                <Button size="sm" variant="secondary" onClick={pick} autoFocus>
                  {t("secrets.filePick")}
                </Button>
                <span className="font-mono text-[11px] tracking-[0.1em] text-faint uppercase">{t("secrets.fileDrop")}</span>
              </div>
            )}
            <p className={cx("text-[12.5px] leading-relaxed", tooLarge ? "text-brand-light" : "text-muted")}>
              {tooLarge ? t("secrets.fileTooLarge") : t("secrets.fileHint")}
            </p>
          </div>
        )}
        <ErrorBanner message={error} />
        <div className="mt-2 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" disabled={busy || nameInvalid || !name || !ready}>
            {t("common.save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
