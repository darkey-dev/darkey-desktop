import { useCallback, useEffect, useState } from "react";
import { api, ApiError, errorText, onSessionLost, type Project, type ServerConfig, type VaultStatus } from "./api";
import { AccessRequests } from "./components/AccessRequests";
import { Layout, type Page } from "./components/Layout";
import { Button, ToastProvider } from "./components/ui";
import { t } from "./i18n";
import { Agents } from "./pages/Agents";
import { Audit } from "./pages/Audit";
import { Projects } from "./pages/Projects";
import { Secrets } from "./pages/Secrets";
import { Settings } from "./pages/Settings";
import { ServerSetup } from "./screens/ServerSetup";
import { RecoveryPhrase, Setup } from "./screens/Setup";
import { Unlock } from "./screens/Unlock";

export default function App() {
  // undefined while loading; null when no server has been chosen yet.
  const [config, setConfig] = useState<ServerConfig | null | undefined>(undefined);
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [phrase, setPhrase] = useState<string | null>(null);
  const [page, setPage] = useState<Page>("projects");
  const [project, setProject] = useState<Project | null>(null);

  const refresh = useCallback(async () => {
    try {
      const cfg = await api.serverConfig();
      setConfig(cfg);
      setStatus(cfg ? await api.status() : null);
      setLoadError(null);
    } catch (e) {
      if (e instanceof ApiError && e.code === "not_configured") {
        setConfig(null);
        setStatus(null);
        setLoadError(null);
      } else {
        setLoadError(errorText(e));
      }
    }
  }, []);

  async function changeServer() {
    try {
      await api.resetServer();
    } finally {
      setProject(null);
      setPage("projects");
      refresh();
    }
  }

  const where = config?.mode === "remote" ? new URL(config.url).host : null;

  useEffect(() => {
    refresh();
    return onSessionLost(() => {
      refresh();
    });
  }, [refresh]);

  async function lock() {
    try {
      await api.lock();
    } finally {
      setProject(null);
      setPage("projects");
      refresh();
    }
  }

  let content;
  if (loadError) {
    content = (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="text-brand-hover">{loadError}</p>
        <div className="flex gap-2">
          <Button onClick={refresh}>{t("common.retry")}</Button>
          {config && (
            <Button variant="secondary" onClick={changeServer}>
              {t("server.change")}
            </Button>
          )}
        </div>
      </div>
    );
  } else if (config === null) {
    content = <ServerSetup onConnected={refresh} />;
  } else if (!status) {
    content = <div className="flex h-full items-center justify-center text-muted">{t("app.loading")}</div>;
  } else if (phrase) {
    // Shown once right after creation; dropped from memory as soon as the user confirms.
    content = (
      <RecoveryPhrase
        phrase={phrase}
        onDone={() => {
          setPhrase(null);
          refresh();
        }}
      />
    );
  } else if (!status.initialized) {
    content = <Setup onCreated={setPhrase} onChangeServer={changeServer} />;
  } else if (!status.unlocked) {
    content = (
      <Unlock username={status.username} where={where} onUnlocked={refresh} onChangeServer={changeServer} />
    );
  } else {
    content = (
      <Layout
        page={page}
        onNavigate={(p) => {
          setProject(null);
          setPage(p);
        }}
        onLock={lock}
      >
        {page === "projects" &&
          (project ? (
            <Secrets project={project} onBack={() => setProject(null)} />
          ) : (
            <Projects onOpen={setProject} />
          ))}
        {page === "agents" && <Agents />}
        {page === "audit" && <Audit />}
        {page === "settings" && <Settings onChangeServer={changeServer} />}
        <AccessRequests />
      </Layout>
    );
  }

  return <ToastProvider>{content}</ToastProvider>;
}
