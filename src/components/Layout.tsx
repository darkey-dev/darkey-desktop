import type { ReactNode } from "react";
import { t } from "../i18n";
import { Button, cx, Logo } from "./ui";

export type Page = "projects" | "agents" | "audit" | "settings";

const icons: Record<Page, ReactNode> = {
  projects: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  agents: (
    <>
      <rect x="5" y="8" width="14" height="11" rx="3" />
      <path d="M12 4v4M9 13h.01M15 13h.01" />
    </>
  ),
  audit: <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />,
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" />
    </>
  ),
};

export function Layout({
  page,
  onNavigate,
  onLock,
  children,
}: {
  page: Page;
  onNavigate: (p: Page) => void;
  onLock: () => void;
  children: ReactNode;
}) {
  const item = (p: Page, label: string) => (
    <button
      key={p}
      type="button"
      onClick={() => onNavigate(p)}
      aria-current={page === p ? "page" : undefined}
      className={cx(
        "group flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
        page === p ? "bg-brand-deep/30 text-fg" : "text-muted hover:bg-raised hover:text-fg",
      )}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={cx("h-4 w-4", page === p ? "text-brand-hover" : "text-muted group-hover:text-fg")}
        aria-hidden="true"
      >
        {icons[p]}
      </svg>
      {label}
    </button>
  );

  return (
    <div className="flex h-full">
      <aside className="flex w-60 shrink-0 flex-col border-r border-edge bg-surface">
        <div className="flex items-center gap-2.5 px-5 py-5">
          <Logo className="h-8 w-8" />
          <span className="text-lg font-semibold tracking-tight">{t("app.name")}</span>
        </div>
        <nav className="flex flex-1 flex-col gap-1 px-3">
          {item("projects", t("nav.projects"))}
          {item("agents", t("nav.agents"))}
          {item("audit", t("nav.audit"))}
          {item("settings", t("nav.settings"))}
        </nav>
        <div className="border-t border-edge p-3">
          <div className="mb-2 flex items-center gap-2 px-2 text-xs text-muted">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            {t("nav.unlocked")}
          </div>
          <Button variant="secondary" className="w-full" onClick={onLock}>
            {t("nav.lock")}
          </Button>
        </div>
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-5xl px-8 py-8">{children}</div>
      </main>
    </div>
  );
}
