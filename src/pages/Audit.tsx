import { useCallback, useEffect, useState } from "react";
import { api, errorText, type AgentInfo, type AuditEntry, type Project } from "../api";
import { Badge, Button, Card, EmptyState, ErrorBanner, PageHeader } from "../components/ui";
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
            {t("audit.refresh")}
          </Button>
        }
      />
      <ErrorBanner message={error} />
      {entries && entries.length === 0 && <EmptyState title={t("audit.empty")} />}
      {entries && entries.length > 0 && (
        <Card className="overflow-hidden">
          <table className="w-full text-sm">
            <thead className="border-b border-edge text-left text-xs tracking-wide text-muted uppercase">
              <tr>
                <th className="px-5 py-3 font-medium">{t("audit.when")}</th>
                <th className="px-3 py-3 font-medium">{t("audit.actor")}</th>
                <th className="px-3 py-3 font-medium">{t("audit.action")}</th>
                <th className="px-3 py-3 font-medium">{t("audit.target")}</th>
                <th className="px-5 py-3 text-right font-medium">{t("audit.result")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {entries.map((e) => (
                <tr key={e.id}>
                  <td className="px-5 py-2.5 whitespace-nowrap text-muted">{formatDate(e.at)}</td>
                  <td className="px-3 py-2.5">{actor(e.actor)}</td>
                  <td className="px-3 py-2.5">{tMaybe(`audit.actions.${e.action}`) ?? e.action}</td>
                  <td className="px-3 py-2.5 text-muted">{target(e)}</td>
                  <td className="px-5 py-2.5 text-right">
                    {e.allowed ? <Badge tone="ok">{t("audit.allowed")}</Badge> : <Badge tone="bad">{t("audit.denied")}</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {hasMore && (
        <div className="mt-4 flex justify-center">
          <Button variant="secondary" onClick={more} disabled={busy}>
            {t("common.loadMore")}
          </Button>
        </div>
      )}
    </>
  );
}
