import type { ReactNode } from "react";
import { DragRegion } from "../components/Layout";
import { cx, Wordmark } from "../components/ui";
import { t } from "../i18n";

/**
 * The gate in front of the vault. The light waits low under the card; `opening` makes it climb
 * and fill the window, the moment the vault opens.
 */
export function AuthShell({ children, opening = false }: { children: ReactNode; opening?: boolean }) {
  return (
    <div className="relative flex min-h-full flex-col items-center justify-center overflow-hidden px-6 py-14">
      <DragRegion />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 animate-rise">
        <div className={cx("glow glow-gate", opening && "is-open")} />
      </div>
      <div
        className={cx(
          "relative w-full max-w-[420px] animate-enter transition-[opacity,transform] duration-500",
          opening && "-translate-y-3 opacity-0",
        )}
      >
        <div className="mb-9 text-center">
          <Wordmark className="text-[52px] leading-none" />
          <p className="mx-auto mt-3 max-w-sm text-[14px] leading-relaxed text-muted">{t("app.tagline")}</p>
        </div>
        {children}
      </div>
    </div>
  );
}

/** The card held over the light: a little translucent so the glow warms its lower edge. */
export function GateCard({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <div className="rounded-[32px] border border-white/[0.08] bg-surface/85 p-7 shadow-[0_30px_80px_-30px_rgb(0_0_0_/_0.9)] backdrop-blur-xl">
      <h1 className="font-display text-[26px] leading-tight font-extrabold tracking-[-0.015em]">{title}</h1>
      {intro && <p className="mt-2 text-[14px] leading-relaxed text-muted">{intro}</p>}
      <div className="mt-6">{children}</div>
    </div>
  );
}
