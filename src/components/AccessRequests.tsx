import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, ApiError, errorText, onAccessRequests, type AccessRequest } from "../api";
import { formatCountdown, formatDuration, nowSecs } from "../format";
import { t, type TranslationKey } from "../i18n";
import { Button, useToast } from "./ui";

const EXPIRED_LINGER_MS = 4000;

const HOUR = 3600;
const DAY = 24 * HOUR;
/** What the owner can grant: 1 h to 90 days, as the API allows. */
const DURATIONS: { secs: number; label: TranslationKey }[] = [
  { secs: HOUR, label: "access.d1h" },
  { secs: 8 * HOUR, label: "access.d8h" },
  { secs: DAY, label: "access.d24h" },
  { secs: 7 * DAY, label: "access.d7d" },
  { secs: 30 * DAY, label: "access.d30d" },
  { secs: 90 * DAY, label: "access.d90d" },
];

/** The longest option that does not exceed the agent's suggestion, at least 1 h. */
export function snapDuration(suggested: number): number {
  let pick = DURATIONS[0].secs;
  for (const d of DURATIONS) if (d.secs <= suggested) pick = d.secs;
  return pick;
}

/** The picker's own label ("24 h", "7 j"), so that the button says what is selected. */
function durationLabel(secs: number): string {
  const d = DURATIONS.find((x) => x.secs === secs);
  return d ? t(d.label) : formatDuration(secs);
}

/** "« agent » demande l'accès à la clé SECRET" (or "au projet entier PROJECT"), the name set
 * apart in mono. */
function Title({ r }: { r: AccessRequest }) {
  const mark = "\u0000";
  const [before, after = ""] = (
    r.secret_name
      ? t("access.title", { agent: r.agent_name, secret: mark })
      : t("access.titleProject", { agent: r.agent_name, project: mark })
  ).split(mark);
  return (
    <>
      {before}
      <span className="font-mono text-[0.86em] tracking-normal break-all text-brand-light">
        {r.secret_name ?? r.project_name}
      </span>
      {after}
    </>
  );
}

/** Square, mono segmented choice of the duration. Arrow keys move the choice; Enter or Space
 * on an option only selects it, never approves. */
function DurationPicker({
  value,
  onChange,
  disabled,
}: {
  value: number;
  onChange: (secs: number) => void;
  disabled: boolean;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (from: number, delta: number) => {
    const i = (from + delta + DURATIONS.length) % DURATIONS.length;
    onChange(DURATIONS[i].secs);
    refs.current[i]?.focus();
  };
  return (
    <div role="radiogroup" aria-labelledby="access-duration" className="grid grid-cols-6 border border-edge">
      {DURATIONS.map((d, i) => {
        const on = d.secs === value;
        return (
          <button
            key={d.secs}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(d.secs)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "ArrowDown") {
                e.preventDefault();
                move(i, 1);
              } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
                e.preventDefault();
                move(i, -1);
              }
            }}
            className={
              "border-l border-edge py-2.5 font-mono text-[12.5px] tabular-nums transition-colors first:border-l-0 " +
              (on
                ? "bg-raised font-medium text-fg shadow-[inset_0_-2px_0_var(--color-brand)]"
                : "text-muted hover:text-fg")
            }
          >
            {t(d.label)}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The owner's answer to agents asking for one secret, or for a whole project: a blocking popup,
 * one request at a time. The owner picks how long access lasts (the agent only suggests).
 * Approving a key opens that secret alone, never the rest of the project.
 * Rust polls while the vault is unlocked and brings the window to the front on a new request.
 */
export function AccessRequests() {
  const toast = useToast();
  const [queue, setQueue] = useState<AccessRequest[]>([]);
  // Answered (or gone) here: hidden even if a poll that started before the answer still lists them.
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const [now, setNow] = useState(nowSecs);
  const [busy, setBusy] = useState(false);
  // The owner's pick, for the request it was made on; otherwise the snapped suggestion.
  const [choice, setChoice] = useState<{ id: string; secs: number } | null>(null);
  // Whole-project requests: how many keys would open, when the project's list can be read.
  const [keyCount, setKeyCount] = useState<number | null>(null);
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

  const ttl = choice && choice.id === currentId ? choice.secs : snapDuration(current?.ttl_secs ?? HOUR);

  const wholeProjectOf = current && !current.secret_name ? current.project_id : null;
  useEffect(() => {
    setKeyCount(null);
    if (!wholeProjectOf) return;
    let alive = true;
    api
      .secrets(wholeProjectOf)
      .then((list) => alive && setKeyCount(list.length))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [wholeProjectOf]);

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
        const granted = await api.approveAccess(r.id, ttl);
        const d = formatDuration(granted?.granted_ttl_secs ?? ttl);
        toast(
          r.secret_name
            ? t("access.approvedKey", { agent: r.agent_name, secret: r.secret_name, d })
            : t("access.approved", { agent: r.agent_name, project: r.project_name, d }),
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
  const whole = !current.secret_name;

  return createPortal(
    <div className="fixed inset-0 z-[60] flex animate-enter items-center justify-center bg-black/80 p-6">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="access-title"
        aria-describedby="access-reason"
        className={
          "flex max-h-full w-full max-w-xl flex-col border bg-surface shadow-[0_40px_100px_-20px_rgb(0_0_0_/_0.95)] " +
          (whole ? "border-brand" : "border-brand/60")
        }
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
              {whole ? (
                <span className="shrink-0 text-brand-light">{t("access.wholeProject")}</span>
              ) : (
                <span className="shrink-0 text-muted">{t("access.keyOnly")}</span>
              )}
            </div>
            <div className="px-4 py-3 text-muted">{t("access.suggested", { d: formatDuration(current.ttl_secs) })}</div>
            <div className={"border-l border-edge px-4 py-3 tabular-nums " + (expired ? "text-brand-light" : "text-muted")}>
              {expired ? t("access.expired") : t("access.expiresIn", { t: formatCountdown(current.expires_at - now) })}
            </div>
          </div>

          {whole && (
            <div role="note" className="mt-4 flex gap-3 border border-brand/70 bg-brand/[0.08] px-4 py-3">
              <span aria-hidden="true" className="mt-[3px] h-3 w-3 shrink-0 bg-brand" />
              <div>
                <p className="font-mono text-[12px] tracking-[0.08em] text-brand-light uppercase">
                  {keyCount !== null && keyCount > 1
                    ? t("access.wholeProjectAlertCount", { n: keyCount, project: current.project_name })
                    : t("access.wholeProjectAlert", { project: current.project_name })}
                </p>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-fg/85">{t("access.wholeProjectAlertBody")}</p>
              </div>
            </div>
          )}

          {!expired && (
            <>
              <p id="access-duration" className="mt-6 mb-2 font-mono text-[11px] tracking-[0.14em] text-faint uppercase">
                {t("access.durationLabel")}
              </p>
              <DurationPicker value={ttl} onChange={(secs) => setChoice({ id: current.id, secs })} disabled={busy} />
            </>
          )}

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
                {t("access.approve", { d: durationLabel(ttl) })}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
