import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, ApiError, errorText, onAccessRequests, type AccessRequest } from "../api";
import { formatCountdown, formatDuration, nowSecs } from "../format";
import { t } from "../i18n";
import { Button, useToast } from "./ui";

const EXPIRED_LINGER_MS = 4000;

/** "« agent » demande l'accès à la clé SECRET", with the secret name set apart in mono. */
function Title({ r }: { r: AccessRequest }) {
  if (!r.secret_name) return <>{t("access.titleProject", { agent: r.agent_name, project: r.project_name })}</>;
  const mark = "\u0000";
  const [before, after = ""] = t("access.title", { agent: r.agent_name, secret: mark }).split(mark);
  return (
    <>
      {before}
      <span className="font-mono text-[0.86em] tracking-normal break-all text-brand-light">{r.secret_name}</span>
      {after}
    </>
  );
}

/**
 * The owner's answer to agents asking for one secret: a blocking popup, one request at a time.
 * Approving opens that secret alone, for the duration asked, never the rest of the project.
 * Rust polls while the vault is unlocked and brings the window to the front on a new request.
 */
export function AccessRequests() {
  const toast = useToast();
  const [queue, setQueue] = useState<AccessRequest[]>([]);
  // Answered (or gone) here: hidden even if a poll that started before the answer still lists them.
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const [now, setNow] = useState(nowSecs);
  const [busy, setBusy] = useState(false);
  const denyRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let alive = true;
    api
      .accessRequests()
      .then((list) => alive && setQueue(list))
      .catch(() => {});
    const off = onAccessRequests(setQueue);
    return () => {
      alive = false;
      off();
    };
  }, []);

  const visible = queue.filter((r) => !dismissed.has(r.id));
  const current = visible[0] ?? null;
  const currentId = current?.id ?? null;
  const expired = current !== null && now >= current.expires_at;

  useEffect(() => {
    if (!currentId) return;
    setNow(nowSecs());
    const timer = setInterval(() => setNow(nowSecs()), 1000);
    return () => clearInterval(timer);
  }, [currentId]);

  // Refuser has the focus: Enter never approves by accident.
  useEffect(() => {
    if (currentId && !expired) denyRef.current?.focus();
  }, [currentId, expired]);

  const dismiss = (id: string) => setDismissed((d) => new Set(d).add(id));

  useEffect(() => {
    if (!currentId || !expired) return;
    const timer = setTimeout(() => dismiss(currentId), EXPIRED_LINGER_MS);
    return () => clearTimeout(timer);
  }, [currentId, expired]);

  // Everything behind the popup is out of reach (focus, clicks, screen readers).
  const open = current !== null;
  useEffect(() => {
    const root = document.getElementById("root");
    if (!root || !open) return;
    root.inert = true;
    return () => {
      root.inert = false;
    };
  }, [open]);

  if (!current) return null;

  async function decide(r: AccessRequest, approve: boolean) {
    setBusy(true);
    try {
      if (approve) {
        await api.approveAccess(r.id);
        const d = formatDuration(r.ttl_secs);
        toast(
          r.secret_name
            ? t("access.approvedKey", { agent: r.agent_name, secret: r.secret_name, d })
            : t("access.approved", { agent: r.agent_name, d }),
        );
      } else {
        await api.denyAccess(r.id);
        toast(t("access.denied", { agent: r.agent_name }));
      }
      dismiss(r.id);
    } catch (e) {
      if (e instanceof ApiError && (e.code === "conflict" || e.code === "not_found")) {
        toast(t("access.gone"), "error");
        dismiss(r.id);
      } else {
        toast(errorText(e), "error");
      }
    } finally {
      setBusy(false);
    }
  }

  const position = visible.length > 1 ? t("access.queue", { i: 1, n: visible.length }) : null;

  return createPortal(
    <div className="fixed inset-0 z-[60] flex animate-enter items-center justify-center bg-black/80 p-6">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="access-title"
        aria-describedby="access-reason"
        className="flex max-h-full w-full max-w-xl flex-col border border-brand/60 bg-surface shadow-[0_40px_100px_-20px_rgb(0_0_0_/_0.95)]"
      >
        <div className="flex items-center justify-between border-b border-edge px-7 py-3.5 font-mono text-[11px] tracking-[0.14em] uppercase">
          <span className="flex items-center gap-2.5 text-brand-light">
            <span aria-hidden="true" className={expired ? "h-2 w-2 bg-faint" : "h-2 w-2 animate-pulse bg-brand"} />
            {t("access.label")}
          </span>
          {position && <span className="text-muted tabular-nums">{position}</span>}
        </div>

        <div className="min-h-0 overflow-y-auto px-7 pt-6 pb-7">
          <h2 id="access-title" className="text-[26px] leading-[1.15] font-medium tracking-[-0.03em] break-words">
            <Title r={current} />
          </h2>

          <div className="mt-5 grid grid-cols-2 border border-edge font-mono text-[12.5px]">
            <div className="col-span-2 flex items-center justify-between gap-4 border-b border-edge px-4 py-3">
              <span className="min-w-0 truncate">
                <span className="mr-2.5 text-[11px] tracking-[0.14em] text-faint uppercase">{t("access.project")}</span>
                {current.project_name}
              </span>
              {current.secret_name && <span className="shrink-0 text-muted">{t("access.keyOnly")}</span>}
            </div>
            <div className="px-4 py-3">{t("access.duration", { d: formatDuration(current.ttl_secs) })}</div>
            <div className={"border-l border-edge px-4 py-3 tabular-nums " + (expired ? "text-brand-light" : "text-muted")}>
              {expired ? t("access.expired") : t("access.expiresIn", { t: formatCountdown(current.expires_at - now) })}
            </div>
          </div>

          <p className="mt-6 mb-2 font-mono text-[11px] tracking-[0.14em] text-faint uppercase">{t("access.reason")}</p>
          {/* Agent-written: rendered as text by React, never as HTML or markdown. */}
          <blockquote
            id="access-reason"
            className="max-h-48 overflow-y-auto border border-edge bg-bg px-4 py-3 text-[14px] leading-relaxed break-words whitespace-pre-wrap text-fg shadow-[inset_2px_0_0_var(--color-brand)] select-text"
          >
            {current.reason}
          </blockquote>

          <p className="mt-4 text-[12.5px] leading-relaxed text-muted">
            {expired
              ? t("access.expiredBody")
              : current.secret_name
                ? t("access.warning")
                : t("access.warningProject")}
          </p>
        </div>

        <div className="flex gap-3 border-t border-edge px-7 py-5">
          {expired ? (
            <Button size="lg" variant="secondary" className="flex-1" onClick={() => dismiss(current.id)}>
              {visible.length > 1 ? t("access.next") : t("access.close")}
            </Button>
          ) : (
            <>
              <Button
                ref={denyRef}
                size="lg"
                variant="secondary"
                className="h-12 flex-1 text-[15px]"
                disabled={busy}
                onClick={() => decide(current, false)}
              >
                {t("access.deny")}
              </Button>
              <Button
                size="lg"
                className="h-12 flex-1 text-[15px]"
                disabled={busy}
                onClick={() => decide(current, true)}
              >
                {t("access.approve")}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
