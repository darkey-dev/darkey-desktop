import type { ReactNode } from "react";
import { t } from "../i18n";
import { Button, cx, Icon, Wordmark } from "./ui";

export type Page = "projects" | "agents" | "audit" | "settings";

const icons: Record<Page, ReactNode> = {
  projects: <path d="M3.5 7.5a2 2 0 0 1 2-2h3.8l2 2h7.2a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />,
  agents: (
    <>
      <rect x="4.5" y="8" width="15" height="11" rx="4" />
      <path d="M12 4v4M9.5 13.5h.01M14.5 13.5h.01" />
    </>
  ),
  audit: <path d="M9 6.5h10M9 12h10M9 17.5h10M5 6.5h.01M5 12h.01M5 17.5h.01" />,
  settings: (
    <>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </>
  ),
};

/** Top strip that moves the window: the title bar is hidden behind the app (macOS overlay). */
export function DragRegion() {
  return <div data-tauri-drag-region className="fixed inset-x-0 top-0 z-30 h-9" />;
}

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
  const item = (p: Page, label: string) => {
    const active = page === p;
    return (
      <button
        key={p}
        type="button"
        onClick={() => onNavigate(p)}
        aria-current={active ? "page" : undefined}
        className={cx(
          "group flex w-full items-center gap-3 rounded-full px-4 py-2.5 text-[14px] transition-all duration-200",
          active ? "bg-selected font-semibold text-fg" : "text-muted hover:bg-white/[0.05] hover:text-fg",
        )}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={cx(
            "h-[18px] w-[18px] transition-colors",
            active ? "text-brand-light drop-shadow-[0_0_6px_rgb(225_29_72_/_0.9)]" : "text-faint group-hover:text-muted",
          )}
          aria-hidden="true"
        >
          {icons[p]}
        </svg>
        {label}
      </button>
    );
  };

  return (
    <div className="flex h-full">
      <DragRegion />
      <aside className="flex w-[232px] shrink-0 flex-col bg-surface/45 px-3 pt-14 pb-4">
        <div className="mb-8 px-4">
          <Wordmark className="text-[28px] leading-none" />
        </div>
        <nav className="flex flex-1 flex-col gap-1">
          {item("projects", t("nav.projects"))}
          {item("agents", t("nav.agents"))}
          {item("audit", t("nav.audit"))}
          {item("settings", t("nav.settings"))}
        </nav>
        <div className="rounded-[24px] border border-edge bg-surface p-3">
          <div className="mb-3 flex items-center gap-2.5 px-2 pt-1 text-[12.5px] font-medium text-muted">
            <span className="h-2 w-2 animate-pulse-dot rounded-full bg-brand-light" />
            {t("nav.unlocked")}
          </div>
          <Button variant="secondary" className="w-full" onClick={onLock}>
            <Icon name="lock" />
            {t("nav.lock")}
          </Button>
        </div>
      </aside>
      <main className="relative min-w-0 flex-1 overflow-hidden">
        <div aria-hidden="true" className="glow glow-ambient animate-breathe" />
        <div className="relative h-full overflow-y-auto">
          <div key={page} className="mx-auto max-w-4xl animate-enter px-10 pt-14 pb-16">
            {children}
          </div>
        </div>
      </main>
    </div>
  );
}
