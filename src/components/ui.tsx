import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import { api, errorText } from "../api";
import { t } from "../i18n";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

type Variant = "primary" | "secondary" | "ghost" | "danger";

const variants: Record<Variant, string> = {
  primary:
    "border-brand bg-brand text-brand-fg hover:border-brand-hover hover:bg-brand-hover " +
    "disabled:border-edge disabled:bg-raised disabled:text-faint",
  secondary: "border-edge bg-surface text-fg hover:border-muted disabled:opacity-45",
  ghost: "border-transparent text-muted hover:bg-raised hover:text-fg disabled:opacity-45",
  danger: "border-brand/45 text-brand-light hover:border-brand hover:bg-brand/10 disabled:opacity-45",
};

const sizes = {
  sm: "h-8 px-3 text-[13px]",
  md: "h-10 px-[18px] text-sm",
  lg: "h-11 px-6 text-sm",
};

export function Button({
  variant = "primary",
  size = "md",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: keyof typeof sizes;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      type="button"
      {...props}
      className={cx(
        "inline-flex shrink-0 items-center justify-center gap-2 border font-semibold whitespace-nowrap",
        "transition-[background,border-color,color] duration-150 disabled:pointer-events-none",
        sizes[size],
        variants[variant],
        className,
      )}
    />
  );
}

const icons = {
  computer: (
    <>
      <rect x="3.5" y="4.5" width="17" height="11.5" rx="2.5" />
      <path d="M8.5 20h7M12 16v4" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.4 2.3 3.5 5.2 3.5 8.5s-1.1 6.2-3.5 8.5c-2.4-2.3-3.5-5.2-3.5-8.5s1.1-6.2 3.5-8.5Z" />
    </>
  ),
  copy: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="3" />
      <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M10.6 5.1A9.7 9.7 0 0 1 12 5c6 0 9.5 7 9.5 7a16 16 0 0 1-2.6 3.5M6.4 6.4A16 16 0 0 0 2.5 12S6 19 12 19a9.6 9.6 0 0 0 5.6-1.8" />
      <path d="M3 3l18 18M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    </>
  ),
  pencil: <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4ZM13.5 6.5l4 4" />,
  trash: <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />,
  rotate: (
    <>
      <path d="M20 11a8 8 0 0 0-14.7-4.3L4 8" />
      <path d="M4 4v4h4M4 13a8 8 0 0 0 14.7 4.3L20 16" />
      <path d="M20 20v-4h-4" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  file: (
    <>
      <path d="M14 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5l-5-5Z" />
      <path d="M14 3.5v5h5" />
    </>
  ),
  download: <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />,
  upload: <path d="M12 16V5M7 10l5-5 5 5M5 20h14" />,
  terminal: <path d="M5 7l4.5 5L5 17M12 17h7" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  back: <path d="M15 5l-7 7 7 7" />,
  chevron: <path d="M9 5l7 7-7 7" />,
  key: (
    <>
      <circle cx="8" cy="15" r="4" />
      <path d="M11 12l8-8M16 7l2.5 2.5M14 9l2 2" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="11" width="14" height="10" rx="3" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 12a8 8 0 1 1-2.3-5.7L20 8.6" />
      <path d="M20 4v4.6h-4.6" />
    </>
  ),
};

export type IconName = keyof typeof icons;

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cx("h-4 w-4 shrink-0", className)}
      aria-hidden="true"
    >
      {icons[name]}
    </svg>
  );
}


/** Square icon-only button; the label is its tooltip and accessible name. */
export function IconButton({
  icon,
  label,
  tone = "default",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string; tone?: "default" | "danger" | "lit" }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      {...props}
      className={cx(
        "inline-flex h-8 w-8 shrink-0 items-center justify-center transition-colors duration-150",
        "disabled:pointer-events-none disabled:opacity-40",
        tone === "danger" && "text-muted hover:bg-brand/10 hover:text-brand-light",
        tone === "lit" && "bg-brand/15 text-brand-light hover:bg-brand/25",
        tone === "default" && "text-muted hover:bg-raised hover:text-fg",
        className,
      )}
    >
      <Icon name={icon} />
    </button>
  );
}

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string | null;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-[13px] font-medium text-fg">
        {label}
      </label>
      {children(id)}
      {error ? (
        <p className="text-[12.5px] text-brand-light">{error}</p>
      ) : hint ? (
        <p className="text-[12.5px] leading-relaxed text-muted">{hint}</p>
      ) : null}
    </div>
  );
}

const fieldBase =
  "w-full border border-edge bg-bg text-[14px] text-fg placeholder:text-faint " +
  "transition-[border-color] duration-150 hover:border-faint " +
  "focus:border-brand focus:outline-none read-only:text-muted read-only:hover:border-edge";

export const inputClass = cx(fieldBase, "h-10 px-3.5");

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(inputClass, className)} />;
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cx(fieldBase, "resize-none px-3.5 py-2.5 leading-relaxed", className)} />;
}

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative">
      <select {...props} className={cx(inputClass, "cursor-pointer appearance-none pr-10", className)}>
        {children}
      </select>
      <Icon name="chevron" className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 rotate-90 text-muted" />
    </div>
  );
}

/** Password-style input with a show/hide toggle. Never autocompleted or spellchecked. */
export function SecretInput({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input
        {...props}
        type={visible ? "text" : "password"}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        className={cx(inputClass, "pr-11 font-mono text-[13px]", className)}
      />
      <IconButton
        icon={visible ? "eyeOff" : "eye"}
        label={visible ? t("common.hide") : t("common.show")}
        onClick={() => setVisible((v) => !v)}
        className="absolute top-1 right-1"
      />
    </div>
  );
}

export function Checkbox({ checked, onChange, children }: { checked: boolean; onChange: () => void; children: ReactNode }) {
  return (
    <label className="group flex cursor-pointer items-center gap-3 px-3 py-2 text-sm transition-colors hover:bg-raised">
      <input type="checkbox" checked={checked} onChange={onChange} className="peer sr-only" />
      <span
        className={cx(
          "flex h-4 w-4 shrink-0 items-center justify-center border transition-colors",
          "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand",
          checked ? "border-brand bg-brand" : "border-faint bg-bg group-hover:border-muted",
        )}
      >
        {checked && (
          <svg viewBox="0 0 16 16" className="h-3 w-3" aria-hidden="true">
            <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="var(--color-brand-fg)" strokeWidth="2.4" />
          </svg>
        )}
      </span>
      <span className="min-w-0">{children}</span>
    </label>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div role="tablist" className="flex border border-edge">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          onClick={() => onChange(o.value)}
          className={cx(
            "flex-1 border-l border-edge px-4 py-2.5 text-[13px] transition-colors first:border-l-0",
            o.value === value
              ? "bg-raised font-medium text-fg shadow-[inset_0_-2px_0_var(--color-brand)]"
              : "text-muted hover:text-fg",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx("border border-edge bg-surface", className)}>{children}</div>;
}

/** Square initial cell in front of a named row. */
export function Monogram({ name }: { name: string }) {
  const letter = [...name.trim()][0]?.toUpperCase() ?? "?";
  return (
    <span
      aria-hidden="true"
      className="flex h-9 w-9 shrink-0 items-center justify-center border border-edge bg-bg font-mono text-[13px] font-semibold text-muted"
    >
      {letter}
    </span>
  );
}

/** A bordered table of rows: wrap `Tile`s in it, one per `li`. */
export const listClass = "border border-edge bg-surface divide-y divide-edge";

/** A row of a `listClass` list. */
export function Tile({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx("transition-colors duration-150 hover:bg-raised/60", className)}>{children}</div>;
}

/** Small mono upper-case label: list titles, facts, steps. */
export function SectionLabel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <h2 className={cx("mb-3 font-mono text-[11px] leading-none font-medium tracking-[0.14em] text-faint uppercase", className)}>
      {children}
    </h2>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
  before,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  before?: ReactNode;
}) {
  return (
    <header className="-mx-10 mb-8 flex items-end justify-between gap-8 border-b border-edge px-10 pt-14 pb-7">
      <div className="min-w-0">
        {before}
        <h1 className="truncate text-[34px] leading-[1.05] font-medium tracking-[-0.035em]">{title}</h1>
        {subtitle && <p className="mt-2.5 max-w-xl text-[14px] leading-relaxed text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
    </header>
  );
}

/** A tag, as in Mineral's event log: mono capitals framed in their own color. */
export function Badge({ tone, children }: { tone: "ok" | "warn" | "bad" | "muted"; children: ReactNode }) {
  const tones = {
    ok: "border-current text-ok",
    warn: "border-current text-warn",
    bad: "border-current text-bad",
    // Names, not states: kept as typed.
    muted: "border-edge text-muted text-[11px] font-normal",
  };
  return (
    <span
      className={cx(
        "inline-flex items-center border px-1.5 py-[3px] font-mono leading-none whitespace-nowrap",
        tone !== "muted" && "text-[10px] font-semibold tracking-[0.1em] uppercase",
        tones[tone],
      )}
    >
      {children}
    </span>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <Card className="flex flex-col items-center px-8 pt-12 pb-11 text-center">
      <PixelKey className="mb-6 h-[22px]" />
      <p className="text-[19px] font-medium tracking-[-0.02em]">{title}</p>
      {hint && <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted">{hint}</p>}
      {action && <div className="mt-6">{action}</div>}
    </Card>
  );
}

export function ErrorBanner({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div role="alert" className="mb-4 border border-brand/40 bg-brand/[0.07] px-4 py-3 text-[13px] text-brand-light">
      {message}
    </div>
  );
}

/** Monospace value with a copy button: ids, fingerprints, commands (`prompt` adds the `$`). */
export function CopyField({
  text,
  label,
  toastText,
  prompt,
}: {
  text: string;
  label?: string;
  /** Given the seconds before the clipboard is cleared, when it will be. */
  toastText?: (clearsInSecs: number) => string;
  prompt?: boolean;
}) {
  const toast = useToast();
  return (
    <div className="flex items-center gap-3 border border-edge bg-bg py-1.5 pr-1.5 pl-3.5 font-mono text-[12px]">
      {prompt && (
        <span aria-hidden="true" className="self-start py-1.5 text-faint">
          $
        </span>
      )}
      <code className="min-w-0 flex-1 py-1.5 leading-relaxed break-all text-fg select-text">{text}</code>
      <button
        type="button"
        title={label ?? t("common.copy")}
        aria-label={label ?? t("common.copy")}
        onClick={async () => {
          try {
            const secs = await api.copyText(text);
            toast(toastText ? toastText(secs) : t("common.copied"));
          } catch (e) {
            toast(errorText(e), "error");
          }
        }}
        className="shrink-0 self-start border border-edge bg-surface px-2 py-1.5 text-[11px] leading-none font-medium tracking-[0.08em] text-muted uppercase transition-colors hover:border-muted hover:text-fg"
      >
        {t("common.copy")}
      </button>
    </div>
  );
}

export function Modal({
  title,
  intro,
  onClose,
  children,
  footer,
  dismissible = true,
}: {
  title: string;
  intro?: string;
  onClose: () => void;
  children?: ReactNode;
  footer?: ReactNode;
  dismissible?: boolean;
}) {
  useEffect(() => {
    if (!dismissible) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, dismissible]);
  const titleId = useId();
  // Portaled: pages animate in with a transform, which would trap a fixed overlay inside them.
  return createPortal(
    <div
      className="fixed inset-0 z-40 flex animate-enter items-center justify-center bg-black/70 p-6"
      onMouseDown={(e) => dismissible && e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-lg border border-edge bg-surface shadow-[0_30px_80px_-20px_rgb(0_0_0_/_0.9)]"
      >
        <div className="p-7">
          <h2 id={titleId} className="text-[22px] leading-tight font-medium tracking-[-0.025em]">
            {title}
          </h2>
          {intro && <p className="mt-2 text-sm leading-relaxed text-muted">{intro}</p>}
          {children && <div className="mt-6">{children}</div>}
        </div>
        {footer && <div className="flex justify-end gap-2 border-t border-edge px-7 py-4">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title={title}
      intro={body}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    />
  );
}

type Toast = { id: number; text: string; tone: "ok" | "error" };
const ToastContext = createContext<(text: string, tone?: Toast["tone"]) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(0);
  const push = useCallback((text: string, tone: Toast["tone"] = "ok") => {
    const id = ++next.current;
    setToasts((ts) => [...ts, { id, text, tone }]);
    setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== id)), 4500);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex flex-col items-center gap-2">
        {toasts.map((x) => (
          <div
            key={x.id}
            role="status"
            className={cx(
              "max-w-md animate-enter border bg-surface px-4 py-2.5 text-[13px] shadow-[0_16px_40px_-12px_rgb(0_0_0_/_0.9)]",
              x.tone === "ok"
                ? "border-edge text-fg shadow-[inset_2px_0_0_var(--color-ok)]"
                : "border-brand/50 text-brand-light shadow-[inset_2px_0_0_var(--color-brand)]",
            )}
          >
            {x.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

/*
 * Darkey's mark: a key drawn on a pixel grid, the technique of Mineral's gem, lit from the top
 * left. Each letter is a shade, from h (highlight) to d (shadow).
 */
const KEY = [
  "..hha.............",
  ".haaabb...........",
  "ha...bbbbbbbbbbbbd",
  "ab...bcccccccccccd",
  "ab...cc.....cd..cd",
  ".bbccc......cd..dd",
  "..ccc.............",
];

const KEY_PALETTE: Record<string, string> = {
  h: "#ffd9da",
  a: "#ff8f93",
  b: "#ec4d53",
  c: "#bf252b",
  d: "#7e1015",
};

/** Height-driven: set a height class, the width follows the grid. */
export function PixelKey({ className }: { className?: string }) {
  return (
    <svg
      viewBox={`0 0 ${KEY[0].length} ${KEY.length}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={cx("w-auto shrink-0", className)}
    >
      {KEY.flatMap((row, y) =>
        [...row].flatMap((k, x) =>
          KEY_PALETTE[k] ? [<rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={KEY_PALETTE[k]} />] : [],
        ),
      )}
    </svg>
  );
}

/** The key and the name, as Mineral's gem and name in its top bar. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span aria-label="Darkey" role="img" className={cx("inline-flex items-center gap-2.5 font-semibold", className)}>
      <PixelKey className="h-[0.7em]" />
      <span aria-hidden="true">Darkey</span>
    </span>
  );
}

export { cx };
