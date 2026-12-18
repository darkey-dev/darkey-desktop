import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, errorText, type AgentInfo, type CreatedAgent, type Project } from "../api";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  Field,
  Input,
  inputClass,
  Modal,
  PageHeader,
  useToast,
} from "../components/ui";
import { formatDate, nowSecs } from "../format";
import { t, type TranslationKey } from "../i18n";

const HOUR = 3600;
const DAY = 24 * HOUR;
const EXPIRIES: { secs: number | null; label: TranslationKey }[] = [
  { secs: null, label: "agents.expiryNever" },
  { secs: HOUR, label: "agents.expiry1h" },
  { secs: DAY, label: "agents.expiry1d" },
  { secs: 7 * DAY, label: "agents.expiry7d" },
  { secs: 30 * DAY, label: "agents.expiry30d" },
  { secs: 90 * DAY, label: "agents.expiry90d" },
  { secs: 365 * DAY, label: "agents.expiry365d" },
];

function agentStatus(a: AgentInfo) {
  if (a.revoked_at) return <Badge tone="bad">{t("agents.statusRevoked")}</Badge>;
  if (a.expires_at && a.expires_at <= nowSecs()) return <Badge tone="warn">{t("agents.statusExpired")}</Badge>;
  return <Badge tone="ok">{t("agents.statusActive")}</Badge>;
}

export function Agents() {
  const toast = useToast();
  const [agents, setAgents] = useState<AgentInfo[] | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{ name: string; agent: CreatedAgent; projectIds: string[] } | null>(null);
  const [toRevoke, setToRevoke] = useState<AgentInfo | null>(null);

  const load = useCallback(async () => {
    try {
      const [a, p] = await Promise.all([api.agents(), api.projects()]);
      setAgents([...a].reverse());
      setProjects(p);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const projectName = (id: string) => projects.find((p) => p.id === id)?.name ?? t("agents.unknownProject");
  const createButton = <Button onClick={() => setCreating(true)}>{t("agents.create")}</Button>;

  return (
    <>
      <PageHeader title={t("agents.title")} subtitle={t("agents.subtitle")} actions={createButton} />
      <ErrorBanner message={error} />
      {agents && agents.length === 0 && (
        <EmptyState title={t("agents.empty")} hint={t("agents.emptyHint")} action={createButton} />
      )}
      {agents && agents.length > 0 && (
        <Card className="divide-y divide-edge">
          {agents.map((a) => (
            <div key={a.id} className="flex items-center gap-4 px-5 py-4">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <p className="truncate font-medium">{a.name}</p>
                  {agentStatus(a)}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {a.projects.map((p) => (
                    <Badge key={p} tone="muted">
                      {projectName(p)}
                    </Badge>
                  ))}
                </div>
                <p className="mt-1.5 text-xs text-muted">
                  {t("agents.created", { date: formatDate(a.created_at) })} ·{" "}
                  {a.expires_at ? t("agents.expires", { date: formatDate(a.expires_at) }) : t("agents.noExpiry")}
                </p>
              </div>
              {!a.revoked_at && (
                <Button size="sm" variant="danger" onClick={() => setToRevoke(a)}>
                  {t("agents.revoke")}
                </Button>
              )}
            </div>
          ))}
        </Card>
      )}

      {creating && (
        <CreateAgent
          projects={projects}
          onClose={() => setCreating(false)}
          onCreated={(name, agent, projectIds) => {
            setCreating(false);
            setCreated({ name, agent, projectIds });
            load();
          }}
        />
      )}
      {created && (
        <TokenOnce
          name={created.name}
          token={created.agent.token}
          projectIds={created.projectIds}
          onClose={() => setCreated(null)}
        />
      )}
      {toRevoke && (
        <ConfirmDialog
          title={t("agents.revokeTitle", { name: toRevoke.name })}
          body={t("agents.revokeBody")}
          confirmLabel={t("agents.revoke")}
          onClose={() => setToRevoke(null)}
          onConfirm={async () => {
            try {
              await api.revokeAgent(toRevoke.id);
              toast(t("agents.revoked"));
              load();
            } catch (e) {
              toast(errorText(e), "error");
            }
            setToRevoke(null);
          }}
        />
      )}
    </>
  );
}

function CreateAgent({
  projects,
  onClose,
  onCreated,
}: {
  projects: Project[];
  onClose: () => void;
  onCreated: (name: string, agent: CreatedAgent, projectIds: string[]) => void;
}) {
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [expiry, setExpiry] = useState(String(30 * DAY));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function toggle(id: string) {
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError(t("agents.nameRequired"));
    if (selected.length === 0) return setError(t("agents.projectsRequired"));
    setBusy(true);
    try {
      const agent = await api.createAgent(name.trim(), selected, expiry ? Number(expiry) : null);
      onCreated(name.trim(), agent, selected);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <Modal title={t("agents.createTitle")} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label={t("agents.name")}>
          {(id) => (
            <Input
              id={id}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("agents.namePlaceholder")}
              autoFocus
            />
          )}
        </Field>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-sm font-medium">{t("agents.projects")}</legend>
          {projects.length === 0 ? (
            <p className="text-sm text-muted">{t("agents.noProjects")}</p>
          ) : (
            <div className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-lg border border-edge bg-bg p-2">
              {projects.map((p) => (
                <label key={p.id} className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-raised">
                  <input
                    type="checkbox"
                    checked={selected.includes(p.id)}
                    onChange={() => toggle(p.id)}
                    className="h-4 w-4 accent-brand"
                  />
                  {p.name}
                </label>
              ))}
            </div>
          )}
        </fieldset>
        <Field label={t("agents.expiry")}>
          {(id) => (
            <select id={id} value={expiry} onChange={(e) => setExpiry(e.target.value)} className={inputClass}>
              {EXPIRIES.map((x) => (
                <option key={x.label} value={x.secs === null ? "" : String(x.secs)}>
                  {t(x.label)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <ErrorBanner message={error} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" disabled={busy || !name.trim() || selected.length === 0}>
            {t("common.create")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function TokenOnce({
  name,
  token,
  projectIds,
  onClose,
}: {
  name: string;
  token: string;
  projectIds: string[];
  onClose: () => void;
}) {
  const toast = useToast();
  async function copy() {
    try {
      const secs = await api.copyText(token);
      toast(t("secrets.copiedFor", { s: secs }));
    } catch (e) {
      toast(errorText(e), "error");
    }
  }
  return (
    <Modal
      title={t("agents.tokenTitle", { name })}
      onClose={onClose}
      dismissible={false}
      footer={<Button onClick={onClose}>{t("agents.tokenDone")}</Button>}
    >
      <p className="mb-4 text-sm text-muted">{t("agents.tokenIntro")}</p>
      <div className="flex items-start gap-2">
        <code className="flex-1 rounded-lg border border-brand-deep/60 bg-bg px-3 py-2 font-mono text-xs break-all select-text">
          {token}
        </code>
        <Button size="sm" variant="secondary" onClick={copy}>
          {t("common.copy")}
        </Button>
      </div>
      <p className="mt-4 text-xs text-muted">{t("agents.tokenUsage")}</p>
      <code className="mt-1.5 block rounded-lg border border-edge bg-bg px-3 py-2 font-mono text-xs text-muted">
        {t("agents.tokenUsageExample", {
          project: projectIds.length === 1 ? projectIds[0] : t("agents.tokenUsageProject"),
        })}
      </code>
      {projectIds.length > 1 && (
        <ul className="mt-2 space-y-1 font-mono text-[11px] text-muted">
          {projectIds.map((id) => (
            <li key={id} className="select-text">
              {id}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
