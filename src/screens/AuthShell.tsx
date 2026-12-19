import type { ReactNode } from "react";
import { DragRegion } from "../components/Layout";
import { cx, PixelKey } from "../components/ui";
import { t } from "../i18n";

/**
 * The gate in front of the vault: one bordered frame, the name on the left, the step on the right.
 * `opening` fades it out, the moment the vault opens.
 */
export function AuthShell({ children, opening = false }: { children: ReactNode; opening?: boolean }) {
  return (
    <div className="relative flex min-h-full items-center justify-center px-8 py-12">
      <DragRegion />
      <div
        className={cx(
          "grid w-full max-w-[940px] animate-enter grid-cols-[minmax(0,1fr)_420px] border border-edge transition-opacity duration-200",
          opening && "opacity-0",
        )}
      >
        <div className="flex flex-col justify-between gap-16 p-10">
          <PixelKey className="h-[28px] self-start" />
          <h1 className="text-[44px] leading-[0.98] font-medium tracking-[-0.045em]">
            {t("app.taglineA")}
            <em className="block text-brand-light not-italic">{t("app.taglineB")}</em>
          </h1>
        </div>
        <div className="flex flex-col border-l border-edge bg-surface">{children}</div>
      </div>
    </div>
  );
}

/** The right cell of the gate: a top bar with the name and the step, then the form. */
export function GateCard({
  step,
  title,
  intro,
  children,
}: {
  /** Mono label in the top bar, such as « 01 / Serveur ». */
  step: ReactNode;
  title: string;
  intro?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex-1">
      <div className="flex h-11 items-center justify-between gap-4 border-b border-edge px-5">
        <span className="text-[14px] font-semibold">{t("app.name")}</span>
        <span className="min-w-0 truncate font-mono text-[11px] tracking-[0.14em] text-muted uppercase">{step}</span>
      </div>
      <div className="p-7">
        <h2 className="text-[22px] leading-tight font-medium tracking-[-0.025em]">{title}</h2>
        {intro && <p className="mt-2 text-[13.5px] leading-relaxed text-muted">{intro}</p>}
        <div className="mt-6">{children}</div>
      </div>
    </div>
  );
}
