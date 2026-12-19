import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AGENT_PERMISSIONS, api, errorText, loginCommand, type AgentInfo, type AgentPermission, type CreatedAgent, type Grant, type Project } from "../api";
import {
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  CopyField,
  cx,
  EmptyState,
  ErrorBanner,
  Field,
  Icon,
  Input,
  Modal,
  Monogram,
  PageHeader,
  SectionLabel,
  listClass,
  Select,
  Tile,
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

/** Older servers send no grants: every project was then permanent. */
function grantsOf(a: AgentInfo): Grant[] {
  return a.grants?.length ? a.grants : a.projects.map((project_id) => ({ project_id, expires_at: null }));
}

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
  const createButton = (
    <Button onClick={() => setCreating(true)}>
      <Icon name="plus" />
      {t("agents.create")}
    </Button>
  );

  return (
    <>
      <PageHeader title={t("agents.title")} subtitle={t("agents.subtitle")} actions={createButton} />
      <ErrorBanner message={error} />
      {agents && agents.length === 0 && (
        <EmptyState title={t("agents.empty")} hint={t("agents.emptyHint")} action={createButton} />
      )}
      {agents && agents.length > 0 && (
        <>
          <SectionLabel>{t("agents.listLabel")}</SectionLabel>
          <ul className={listClass}>
            {agents.map((a) => {
              const inactive = !!a.revoked_at || (!!a.expires_at && a.expires_at <= nowSecs());
              return (
                <li key={a.id}>
                  <Tile className={cx("flex items-center gap-4 px-4 py-3.5", inactive && "opacity-60 hover:opacity-100")}>
                    <Monogram name={a.name} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2.5">
                        <p className="truncate text-[15px] font-medium">{a.name}</p>
                        {agentStatus(a)}
                      </div>
                      <p className="mt-0.5 text-[12.5px] text-muted">
                        {t("agents.created", { date: formatDate(a.created_at) })} ·{" "}
                        {a.expires_at ? t("agents.expires", { date: formatDate(a.expires_at) }) : t("agents.noExpiry")}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {grantsOf(a).map((g) =>
                          g.expires_at === null ? (
                            <Badge key={g.project_id} tone="muted">
                              {projectName(g.project_id)}
                            </Badge>
                          ) : (
                            <span
                              key={g.project_id}
                              title={t("agents.grantTemporary")}
                              className="inline-flex items-center gap-1.5 border border-warn/45 px-1.5 py-[3px] font-mono text-[11px] leading-none whitespace-nowrap text-warn"
                            >
                              <Icon name="clock" className="h-3 w-3" />
                              {t("agents.grantUntil", { project: projectName(g.project_id), date: formatDate(g.expires_at) })}
                            </span>
                          ),
                        )}
                        {(a.permissions ?? []).map((perm) => (
                          <Badge key={perm} tone="muted">
                            {t(PERMISSION_LABELS[perm].label)}
                          </Badge>
                        ))}
                        {(a.secret_grants ?? []).map((g) => (
                          <span
                            key={`${g.project_id}/${g.secret_name}`}
                            title={t("agents.secretGrantTemporary")}
                            className="inline-flex items-center gap-1.5 border border-warn/45 px-1.5 py-[3px] font-mono text-[11px] leading-none whitespace-nowrap text-warn"
                          >
                            <Icon name="clock" className="h-3 w-3" />
                            {t("agents.secretGrantUntil", {
                              project: projectName(g.project_id),
                              secret: g.secret_name,
                              date: formatDate(g.expires_at),
                            })}
                          </span>
                        ))}
                      </div>
                    </div>
                    {!a.revoked_at && (
                      <Button size="sm" variant="danger" onClick={() => setToRevoke(a)}>
                        {t("agents.revoke")}
                      </Button>
                    )}
                  </Tile>
                </li>
              );
            })}
          </ul>
        </>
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
  const [permissions, setPermissions] = useState<AgentPermission[]>([]);
  const [expiry, setExpiry] = useState(String(30 * DAY));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function toggle(id: string) {
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError(t("agents.nameRequired"));
    setBusy(true);
    try {
      const agent = await api.createAgent(name.trim(), selected, expiry ? Number(expiry) : null, permissions);
      onCreated(name.trim(), agent, selected);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <Modal title={t("agents.createTitle")} intro={t("agents.createIntro")} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-5">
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
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-[13px] font-medium">{t("agents.projects")}</legend>
          <p className="mb-2 text-xs leading-relaxed text-muted">{t("agents.projectsHint")}</p>
          {projects.length === 0 ? (
            <p className="text-sm text-muted">{t("agents.noProjects")}</p>
          ) : (
            <div className="flex max-h-44 flex-col overflow-y-auto border border-edge bg-bg py-1">
              {projects.map((p) => (
                <Checkbox key={p.id} checked={selected.includes(p.id)} onChange={() => toggle(p.id)}>
                  {p.name}
                </Checkbox>
              ))}
            </div>
          )}
        </fieldset>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-[13px] font-medium">{t("agents.permissions")}</legend>
          <div className="flex flex-col border border-edge bg-bg py-1">
            {AGENT_PERMISSIONS.map((perm) => (
              <Checkbox
                key={perm}
                checked={permissions.includes(perm)}
                onChange={() =>
                  setPermissions((ps) => (ps.includes(perm) ? ps.filter((x) => x !== perm) : [...ps, perm]))
                }
              >
                <span className="flex flex-col">
                  <span>{t(PERMISSION_LABELS[perm].label)}</span>
                  <span className="text-xs leading-relaxed text-muted">{t(PERMISSION_LABELS[perm].hint)}</span>
                </span>
              </Checkbox>
            ))}
          </div>
        </fieldset>
        <Field label={t("agents.expiry")}>
          {(id) => (
            <Select id={id} value={expiry} onChange={(e) => setExpiry(e.target.value)}>
              {EXPIRIES.map((x) => (
                <option key={x.label} value={x.secs === null ? "" : String(x.secs)}>
                  {t(x.label)}
                </option>
              ))}
            </Select>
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

const PERMISSION_LABELS: Record<AgentPermission, { label: TranslationKey; hint: TranslationKey }> = {
  "keys.list": { label: "agents.permKeysList", hint: "agents.permKeysListHint" },
};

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
  const [login, setLogin] = useState<string | null>(null);

  useEffect(() => {
    api.serverInfo().then(
      (info) => setLogin(loginCommand(info)),
      () => setLogin(t("agents.tokenLoginFallback")),
    );
  }, []);

  return (
    <Modal
      title={t("agents.tokenTitle", { name })}
      intro={t("agents.tokenIntro")}
      onClose={onClose}
      dismissible={false}
      footer={<Button onClick={onClose}>{t("agents.tokenDone")}</Button>}
    >
      <CopyField text={token} label={t("agents.copyToken")} toastText={(secs) => t("secrets.copiedFor", { s: secs })} />

      <p className="mt-6 mb-2 text-[13px] text-muted">{t("agents.tokenStepLogin")}</p>
      {login && <CopyField prompt text={login} />}
      <p className="mt-2 text-[12px] text-faint">{t("agents.tokenStepLoginHint")}</p>

      <p className="mt-6 mb-2 text-[13px] text-muted">
        {projectIds.length === 0 ? t("agents.tokenStepNoProject") : t("agents.tokenStepRun")}
      </p>
      <CopyField
        prompt
        text={
          projectIds.length === 0
            ? "darkey me"
            : t("agents.tokenUsageExample", {
                project: projectIds.length === 1 ? projectIds[0] : t("agents.tokenUsageProject"),
              })
        }
      />
      {projectIds.length > 1 && (
        <ul className="mt-3 space-y-1 font-mono text-[11.5px] text-faint">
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
