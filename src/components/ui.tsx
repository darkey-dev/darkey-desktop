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
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import { api, errorText } from "../api";
import { t } from "../i18n";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

type Variant = "primary" | "secondary" | "ghost" | "danger";

const variants: Record<Variant, string> = {
  primary: "btn-primary text-white",
  // A translucent pill: reads on the night as on the light, where a grey fill goes muddy.
  secondary: "border border-white/12 bg-white/[0.06] text-fg hover:bg-white/[0.11] hover:border-white/18",
  ghost: "text-muted hover:bg-white/[0.06] hover:text-fg",
  danger: "border border-brand/35 text-brand-light hover:bg-brand/15 hover:border-brand/60",
};

const sizes = {
  sm: "h-8 px-3.5 text-[13px]",
  md: "h-10 px-5 text-sm",
  lg: "h-12 px-7 text-[15px]",
};

export function Button({
  variant = "primary",
  size = "md",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: keyof typeof sizes }) {
  return (
    <button
      type="button"
      {...props}
      className={cx(
        "inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap",
        "transition-[background,border-color,box-shadow,color,transform] duration-200 active:scale-[0.97]",
        "disabled:pointer-events-none",
        variant !== "primary" && "disabled:opacity-45",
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

/** Round icon-only button; the label is its tooltip and accessible name. */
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
        "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors duration-200 active:scale-95",
        "disabled:pointer-events-none disabled:opacity-40",
        tone === "danger" && "text-muted hover:bg-brand/15 hover:text-brand-light",
        tone === "lit" && "bg-brand/15 text-brand-light hover:bg-brand/25",
        tone === "default" && "text-muted hover:bg-white/[0.08] hover:text-fg",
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
      <label htmlFor={id} className="pl-1 text-[13px] font-semibold text-fg">
        {label}
      </label>
      {children(id)}
      {error ? (
        <p className="pl-1 text-[13px] text-brand-light">{error}</p>
      ) : hint ? (
        <p className="pl-1 text-xs leading-relaxed text-muted">{hint}</p>
      ) : null}
    </div>
  );
}

const fieldBase =
  "w-full border-2 border-transparent bg-raised text-[14px] text-fg placeholder:text-faint " +
  "transition-[border-color,background] duration-200 hover:bg-selected/70 " +
  "focus:border-brand/55 focus:bg-raised focus:outline-none read-only:text-muted";

export const inputClass = cx(fieldBase, "h-11 rounded-full px-5");

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(inputClass, className)} />;
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cx(fieldBase, "resize-none rounded-[22px] px-5 py-3 leading-relaxed", className)} />;
}

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative">
      <select {...props} className={cx(inputClass, "cursor-pointer appearance-none pr-11", className)}>
        {children}
      </select>
      <Icon name="chevron" className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 rotate-90 text-muted" />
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
        className={cx(inputClass, "pr-13 font-mono tracking-wide", className)}
      />
      <IconButton
        icon={visible ? "eyeOff" : "eye"}
        label={visible ? t("common.hide") : t("common.show")}
        onClick={() => setVisible((v) => !v)}
        className="absolute top-1/2 right-1.5 h-8 w-8 -translate-y-1/2"
      />
    </div>
  );
}

export function Checkbox({ checked, onChange, children }: { checked: boolean; onChange: () => void; children: ReactNode }) {
  return (
    <label className="group flex cursor-pointer items-center gap-3 rounded-full px-3 py-2 text-sm transition-colors hover:bg-white/[0.05]">
      <input type="checkbox" checked={checked} onChange={onChange} className="peer sr-only" />
      <span
        className={cx(
          "flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 transition-colors",
          "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand-light",
          checked ? "border-brand bg-brand" : "border-selected bg-bg group-hover:border-faint",
        )}
      >
        {checked && (
          <svg viewBox="0 0 16 16" className="h-3 w-3" aria-hidden="true">
            <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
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
    <div role="tablist" className="flex rounded-full bg-raised p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          onClick={() => onChange(o.value)}
          className={cx(
            "flex-1 rounded-full px-4 py-2 text-[13px] transition-all duration-200",
            o.value === value ? "bg-selected font-semibold text-fg shadow-sm shadow-black/40" : "text-muted hover:text-fg",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Card({ className, children, lit }: { className?: string; children: ReactNode; lit?: boolean }) {
  return (
    <div className={cx("rounded-[28px] border border-edge bg-surface", lit && "card-lit border-brand/20", className)}>
      {children}
    </div>
  );
}

/** Round initial, like the friends' avatars in Moviess, lit in the vault's red. */
export function Monogram({ name }: { name: string }) {
  const letter = [...name.trim()][0]?.toUpperCase() ?? "?";
  return (
    <span
      aria-hidden="true"
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-selected to-raised font-display text-[18px] font-extrabold text-brand-light ring-1 ring-white/[0.06]"
    >
      {letter}
    </span>
  );
}

/** A row of a list: its own rounded tile, as in Moviess, rather than lines in a table. */
export function Tile({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cx(
        "rounded-[22px] border border-transparent bg-surface transition-colors duration-200 hover:border-edge hover:bg-raised/60",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function SectionLabel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <h2 className={cx("mb-3 pl-1 text-[11px] font-bold tracking-[0.14em] text-faint uppercase", className)}>{children}</h2>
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
    <header className="mb-8 flex items-end justify-between gap-8">
      <div className="min-w-0">
        {before}
        <h1 className="truncate font-display text-[34px] leading-[1.1] font-extrabold tracking-[-0.02em]">{title}</h1>
        {subtitle && <p className="mt-2 max-w-xl text-[14px] leading-relaxed text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 gap-2 pb-1">{actions}</div>}
    </header>
  );
}

export function Badge({ tone, children }: { tone: "ok" | "warn" | "bad" | "muted"; children: ReactNode }) {
  const tones = {
    ok: "bg-ok/12 text-ok",
    warn: "bg-warn/12 text-warn",
    bad: "bg-brand/15 text-brand-light",
    muted: "bg-white/[0.07] text-muted",
  };
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold", tones[tone])}>
      {tone !== "muted" && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <Card lit className="flex flex-col items-center px-8 pt-14 pb-12 text-center">
      <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-full border border-brand/30 bg-brand/10 text-brand-light shadow-[0_0_40px_-6px_rgb(225_29_72_/_0.7)]">
        <Icon name="key" className="h-6 w-6" />
      </div>
      <p className="font-display text-xl font-bold">{title}</p>
      {hint && <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted">{hint}</p>}
      {action && <div className="mt-6">{action}</div>}
    </Card>
  );
}

export function ErrorBanner({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div role="alert" className="mb-4 rounded-[18px] border border-brand/30 bg-brand/10 px-4 py-3 text-[13px] text-brand-light">
      {message}
    </div>
  );
}

/** Monospace value with a copy button: ids, fingerprints, commands. */
export function CopyField({
  text,
  label,
  toastText,
}: {
  text: string;
  label?: string;
  /** Given the seconds before the clipboard is cleared, when it will be. */
  toastText?: (clearsInSecs: number) => string;
}) {
  const toast = useToast();
  return (
    <div className="flex items-center gap-1 rounded-[18px] bg-bg/70 py-1 pr-1 pl-4 ring-1 ring-edge">
      <code className="min-w-0 flex-1 py-1.5 font-mono text-[12px] leading-relaxed break-all text-fg/90 select-text">{text}</code>
      <IconButton
        icon="copy"
        label={label ?? t("common.copy")}
        onClick={async () => {
          try {
            const secs = await api.copyText(text);
            toast(toastText ? toastText(secs) : t("common.copied"));
          } catch (e) {
            toast(errorText(e), "error");
          }
        }}
      />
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
      className="fixed inset-0 z-40 flex animate-enter items-center justify-center bg-black/65 p-6 backdrop-blur-md"
      onMouseDown={(e) => dismissible && e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-lg animate-pop rounded-[32px] border border-white/[0.07] bg-surface p-7 shadow-[0_30px_80px_-20px_rgb(0_0_0_/_0.9)]"
      >
        <h2 id={titleId} className="font-display text-[22px] leading-tight font-bold tracking-[-0.01em]">
          {title}
        </h2>
        {intro && <p className="mt-2 text-sm leading-relaxed text-muted">{intro}</p>}
        {children && <div className="mt-5">{children}</div>}
        {footer && <div className="mt-7 flex justify-end gap-2">{footer}</div>}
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
              "flex max-w-md animate-pop items-center gap-2.5 rounded-full border py-2.5 pr-5 pl-4 text-[13px] font-medium shadow-[0_16px_40px_-12px_rgb(0_0_0_/_0.9)] backdrop-blur-xl",
              x.tone === "ok" ? "border-white/10 bg-raised/90 text-fg" : "border-brand/40 bg-brand-deep/70 text-fg",
            )}
          >
            <span className={cx("h-2 w-2 shrink-0 rounded-full", x.tone === "ok" ? "bg-ok" : "bg-brand-light")} />
            {x.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

/** The « darkey » wordmark: lower case, the « key » lit by the red light. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span aria-label="Darkey" role="img" className={cx("font-display font-extrabold tracking-[-0.035em]", className)}>
      dar<span className="wordmark-lit">key</span>
    </span>
  );
}

export { cx };
