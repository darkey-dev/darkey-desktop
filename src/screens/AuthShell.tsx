import type { ReactNode } from "react";
import { Logo } from "../components/ui";
import { t } from "../i18n";

export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full items-center justify-center bg-[radial-gradient(circle_at_50%_0%,rgba(225,29,72,0.16),transparent_60%)] p-6">
      <div className="w-full max-w-md">
        <div className="mb-8 flex flex-col items-center gap-3 text-center">
          <Logo className="h-12 w-12" />
          <div>
            <p className="text-xl font-semibold tracking-tight">{t("app.name")}</p>
            <p className="text-sm text-muted">{t("app.tagline")}</p>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}
