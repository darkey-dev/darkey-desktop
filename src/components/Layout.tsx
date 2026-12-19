import type { ReactNode } from "react";
import { t } from "../i18n";
import { cx, Icon, Wordmark } from "./ui";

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
          "flex w-full items-center gap-2.5 px-4 py-2 text-sm transition-colors duration-150",
          active
            ? "bg-raised font-medium text-fg shadow-[inset_2px_0_0_var(--color-brand)]"
            : "text-muted hover:text-fg",
        )}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={cx("h-4 w-4", active ? "text-brand-light" : "text-faint")}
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
      <aside className="flex w-[224px] shrink-0 flex-col border-r border-edge">
        <div className="mt-9 flex h-12 items-center border-y border-edge px-4">
          <Wordmark className="text-[15px]" />
        </div>
        <nav className="flex flex-1 flex-col py-3">
          {item("projects", t("nav.projects"))}
          {item("agents", t("nav.agents"))}
          {item("audit", t("nav.audit"))}
          {item("settings", t("nav.settings"))}
        </nav>
        <button
          type="button"
          onClick={onLock}
          className="flex h-12 w-full items-center gap-2.5 border-t border-edge px-4 text-[13px] text-muted transition-colors duration-150 hover:bg-raised hover:text-fg"
        >
          <Icon name="lock" className="h-4 w-4" />
          {t("nav.lock")}
        </button>
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto">
        <div key={page} className="animate-enter px-10 pb-16">
          {children}
        </div>
      </main>
    </div>
  );
}
