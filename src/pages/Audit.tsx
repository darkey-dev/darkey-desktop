import { useCallback, useEffect, useState } from "react";
import { api, errorText, type AgentInfo, type AuditEntry, type Project } from "../api";
import { Badge, Button, Card, EmptyState, ErrorBanner, Icon, PageHeader } from "../components/ui";
import { formatDate } from "../format";
import { t, tMaybe } from "../i18n";

const PAGE = 100;

export function Audit() {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const [e, p, a] = await Promise.all([api.audit(PAGE), api.projects(), api.agents()]);
      setEntries(e);
      setHasMore(e.length === PAGE);
      setProjects(p);
      setAgents(a);
      setError(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function more() {
    if (!entries?.length) return;
    setBusy(true);
    try {
      const next = await api.audit(PAGE, entries[entries.length - 1].id);
      setEntries([...entries, ...next]);
      setHasMore(next.length === PAGE);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  function actor(a: string) {
    if (a === "owner") return t("audit.owner");
    const id = a.startsWith("agent:") ? a.slice(6) : a;
    return t("audit.agent", { name: agents.find((x) => x.id === id)?.name ?? id.slice(0, 8) });
  }

  function target(e: AuditEntry) {
    const project = e.project_id ? (projects.find((p) => p.id === e.project_id)?.name ?? e.project_id.slice(0, 8)) : null;
    if (!project) return t("common.none");
    return e.secret_name ? (
      <>
        {project} / <span className="font-mono">{e.secret_name}</span>
      </>
    ) : (
      project
    );
  }

  return (
    <>
      <PageHeader
        title={t("audit.title")}
        subtitle={t("audit.subtitle")}
        actions={
          <Button variant="secondary" onClick={load} disabled={busy}>
            <Icon name="refresh" />
            {t("audit.refresh")}
          </Button>
        }
      />
      <ErrorBanner message={error} />
      {entries && entries.length === 0 && <EmptyState title={t("audit.empty")} />}
      {entries && entries.length > 0 && (
        <Card className="overflow-hidden p-2">
          <table className="w-full text-[13px]">
            <thead className="text-left text-[11px] font-bold tracking-[0.12em] text-faint uppercase">
              <tr>
                <th className="px-4 pt-3 pb-3 font-bold">{t("audit.when")}</th>
                <th className="px-3 pt-3 pb-3 font-bold">{t("audit.actor")}</th>
                <th className="px-3 pt-3 pb-3 font-bold">{t("audit.action")}</th>
                <th className="px-3 pt-3 pb-3 font-bold">{t("audit.target")}</th>
                <th className="px-4 pt-3 pb-3 text-right font-bold">{t("audit.result")}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr
                  key={e.id}
                  className={
                    "transition-colors hover:bg-white/[0.035] [&>td:first-child]:rounded-l-2xl [&>td:last-child]:rounded-r-2xl " +
                    (e.allowed ? "" : "bg-brand/[0.06]")
                  }
                >
                  <td className="px-4 py-3 whitespace-nowrap text-muted tabular-nums">{formatDate(e.at)}</td>
                  <td className="px-3 py-3 font-medium">{actor(e.actor)}</td>
                  <td className="px-3 py-3">{tMaybe(`audit.actions.${e.action}`) ?? e.action}</td>
                  <td className="px-3 py-3 text-muted">{target(e)}</td>
                  <td className="px-4 py-3 text-right">
                    {e.allowed ? <Badge tone="ok">{t("audit.allowed")}</Badge> : <Badge tone="bad">{t("audit.denied")}</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {hasMore && (
        <div className="mt-6 flex justify-center">
          <Button variant="secondary" onClick={more} disabled={busy}>
            {t("common.loadMore")}
          </Button>
        </div>
      )}
    </>
  );
}
