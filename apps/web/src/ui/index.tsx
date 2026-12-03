import { createPortal } from 'react-dom';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';

/**
 * Betaal UI primitives (docs/design/ux-plan.md §2): every tap reacts at once (.press),
 * waiting buttons spin inside, results come back as toasts, nothing opens off-screen.
 */

export function haptic(ms = 10): void {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* not supported */
  }
}

type Variant = 'primary' | 'secondary' | 'quiet' | 'danger' | 'moon';
const VARIANT: Record<Variant, string> = {
  primary: 'bg-lamp text-sky hover:brightness-105',
  moon: 'bg-moon text-sky hover:brightness-105',
  secondary: 'border-2 border-moon/70 text-moon hover:bg-moon/10',
  quiet: 'text-haze hover:text-moon hover:bg-moon/5',
  danger: 'bg-coral text-sky hover:brightness-105',
};
const SIZE = { sm: 'h-11 px-4 text-base', md: 'h-12 px-5 text-lg', lg: 'h-16 px-6 text-xl', xl: 'h-20 px-6 text-2xl' };

export function Spinner({ className = '' }: { className?: string }) {
  return <span aria-hidden="true" className={`inline-block h-5 w-5 rounded-full border-[3px] border-current border-r-transparent spin ${className}`} />;
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  icon,
  className = '',
  children,
  onClick,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: keyof typeof SIZE; loading?: boolean; icon?: ReactNode }) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      onClick={(e) => {
        haptic();
        onClick?.(e);
      }}
      className={`press relative inline-flex items-center justify-center gap-2 rounded-2xl font-anek font-bold disabled:cursor-not-allowed disabled:opacity-40 ${VARIANT[variant]} ${SIZE[size]} ${className}`}
    >
      {loading ? <Spinner /> : icon}
      <span className={loading ? 'opacity-80' : ''}>{children}</span>
    </button>
  );
}

// ── Toasts ───────────────────────────────────────────────────────────────────

type Tone = 'ok' | 'error' | 'info';
interface ToastItem {
  id: number;
  text: string;
  tone: Tone;
  undo?: () => void;
}
interface ToastApi {
  toast: (text: string, opts?: { tone?: Tone; undo?: () => void; ms?: number }) => void;
}
const ToastCtx = createContext<ToastApi>({ toast: () => {} });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const toast = useCallback<ToastApi['toast']>((text, opts = {}) => {
    const id = nextId.current++;
    setItems((cur) => [...cur.slice(-2), { id, text, tone: opts.tone ?? 'ok', undo: opts.undo }]);
    window.setTimeout(() => setItems((cur) => cur.filter((t) => t.id !== id)), opts.ms ?? (opts.undo ? 6000 : 3500));
  }, []);
  const api = useMemo(() => ({ toast }), [toast]);
  return (
    <ToastCtx.Provider value={api}>
      {children}
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 lg:bottom-6">
        {items.map((t) => (
          <div
            key={t.id}
            className={`pop-in pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-2xl px-4 py-3 font-anek text-lg font-semibold shadow-2xl ${
              t.tone === 'error' ? 'bg-coral text-sky' : t.tone === 'info' ? 'bg-card text-moon ring-1 ring-wall' : 'bg-moon text-sky'
            }`}
          >
            <span className="flex-1">{t.text}</span>
            {t.undo && (
              <button
                type="button"
                onClick={() => {
                  t.undo?.();
                  setItems((cur) => cur.filter((x) => x.id !== t.id));
                }}
                className="press h-10 rounded-xl px-3 font-bold underline"
              >
                Undo
              </button>
            )}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast(): ToastApi {
  return useContext(ToastCtx);
}

// ── Sheet (slides over the page, takes focus, Esc closes) ────────────────────

export function Sheet({ open, onClose, title, children, wide = false }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  const titleId = useId();
  // Parents pass a new onClose on every render (the dashboard re-renders every second). Keep it
  // in a ref so the open/close effect runs ONLY when the sheet opens or closes. Re-running it
  // moved focus back to the first button: the sheet jumped to the top and phone keyboards closed.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement;
    const first = ref.current?.querySelector<HTMLElement>('button, [href], input, select, textarea');
    first?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
      if (e.key === 'Tab' && ref.current) {
        const f = [...ref.current.querySelectorAll<HTMLElement>('button:not(:disabled), [href], input, select, textarea')];
        if (f.length === 0) return;
        const a = f[0]!;
        const z = f[f.length - 1]!;
        if (e.shiftKey && document.activeElement === a) {
          e.preventDefault();
          z.focus();
        } else if (!e.shiftKey && document.activeElement === z) {
          e.preventDefault();
          a.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
      (opener.current as HTMLElement | null)?.focus?.({ preventScroll: true });
    };
  }, [open]);
  if (!open) return null;
  // Rendered into <body>: a transformed or animated ancestor can never move or clip the sheet.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <button type="button" aria-label="Close" onClick={onClose} className="fade-in absolute inset-0 bg-deep/75 backdrop-blur-[2px]" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`sheet-up relative max-h-[92vh] w-full overflow-y-auto rounded-t-[28px] bg-card px-5 pb-8 pt-3 font-anek text-moon shadow-2xl sm:rounded-[28px] ${wide ? 'sm:max-w-2xl' : 'sm:max-w-lg'}`}
      >
        <span aria-hidden="true" className="mx-auto mb-3 block h-1.5 w-12 rounded-full bg-wall sm:hidden" />
        <div className="mb-4 flex items-start justify-between gap-3">
          <h2 id={titleId} className="text-2xl font-extrabold leading-tight">
            {title}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-room">
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

// ── Switch, Segmented, Field ─────────────────────────────────────────────────

export function Switch({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <span>
        <span className="block text-lg font-semibold">{label}</span>
        {hint && <span className="block text-sm text-haze">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => {
          haptic();
          onChange(!checked);
        }}
        className={`press relative h-9 w-16 shrink-0 rounded-full transition-colors disabled:opacity-40 ${checked ? 'bg-mint' : 'bg-wall'}`}
      >
        <span className={`absolute top-1 h-7 w-7 rounded-full transition-all ${checked ? 'left-8 bg-sky' : 'left-1 bg-haze'}`} />
      </button>
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label, scroll }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string; scroll?: boolean }) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={scroll ? 'flex w-max min-w-full gap-1 rounded-2xl bg-sky p-1' : 'grid gap-1 rounded-2xl bg-sky p-1'}
      style={scroll ? undefined : { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => {
            haptic();
            onChange(o.value);
          }}
          ref={scroll && value === o.value ? (el) => el?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) : undefined}
          className={`press min-h-12 rounded-xl text-base font-bold leading-tight ${scroll ? 'flex-1 shrink-0 whitespace-nowrap px-4' : 'px-2'} ${value === o.value ? 'bg-lamp text-sky' : 'text-haze'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-base font-semibold text-haze">{label}</span>
      {children}
      {hint && <span className="text-sm text-haze">{hint}</span>}
    </label>
  );
}

export const inputClass = 'focus-ring h-12 w-full rounded-xl border-2 border-wall bg-sky px-3 text-lg text-moon placeholder:text-haze/70';

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-3xl border-2 border-dashed border-wall px-6 py-10 text-center">
      <MiniGhost size={64} />
      <p className="text-xl font-bold">{title}</p>
      {children && <div className="max-w-sm text-haze">{children}</div>}
      {action}
    </div>
  );
}

export function MiniGhost({ size = 40, tone = '#F4F1DE', eyes = '#12133A', mouth = 'smile' }: { size?: number; tone?: string; eyes?: string; mouth?: 'smile' | 'o' }) {
  return (
    <svg width={size} height={size * 1.1} viewBox="0 0 200 220" aria-hidden="true">
      <path d="M100 20c-38 0-60 28-60 66v104c0 6 6 9 11 5l11-10 12 12c3 3 7 3 10 0l10-11 10 11c3 3 7 3 10 0l12-12 11 10c5 4 11 1 11-5V86c0-38-22-66-60-66Z" fill={tone} />
      <ellipse cx="80" cy="84" rx="10" ry="14" fill={eyes} />
      <ellipse cx="120" cy="84" rx="10" ry="14" fill={eyes} />
      {mouth === 'o' ? <ellipse cx="100" cy="125" rx="11" ry="15" fill={eyes} /> : <path d="M86 116q14 12 28 0" stroke={eyes} strokeWidth="7" fill="none" strokeLinecap="round" />}
    </svg>
  );
}

// ── Icons (stroke, labelled by the text next to them) ───────────────────────

const PATHS: Record<string, string> = {
  home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  history: 'M3 12a9 9 0 1 0 3-6.7M3 4v4h4M12 7v5l3 2',
  manage: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4',
  money: 'M12 3v18M17 7H9.5a3 3 0 0 0 0 6h5a3 3 0 0 1 0 6H6',
  chat: 'M4 5h16v11H9l-5 4z',
  settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2',
  close: 'M6 6l12 12M18 6 6 18',
  mic: 'M9 4a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v3',
  machine: 'M5 3h14v18H5zM12 9.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7ZM8 6h.01',
  bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0',
  sound: 'M11 5 6 9H2v6h4l5 4V5ZM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14',
  phone: 'M7 2h10a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1ZM11 18h2',
  laptop: 'M4 5h16v10H4zM2 19h20',
  plus: 'M12 5v14M5 12h14',
  check: 'M5 12l5 5L20 7',
  chevron: 'm9 6 6 6-6 6',
  back: 'm15 6-6 6 6 6',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
  sliders: 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M2 14h4M10 8h4M18 16h4',
  calendar: 'M4 5h16v16H4zM4 10h16M9 3v4M15 3v4',
  wave: 'M2 12h2l2-6 3 12 3-15 3 18 3-12 2 3h2',
  moon: 'M20 14A8 8 0 0 1 10 4a8 8 0 1 0 10 10Z',
  snooze: 'M4 4h6l-6 7h6M14 10h6l-6 8h6',
  download: 'M12 4v12M6 10l6 6 6-6M4 20h16',
  text: 'M4 7V5h16v2M9 19h6M12 5v14',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21a8 8 0 0 1 16 0',
  flash: 'M13 2 4 14h7l-1 8 9-12h-7z',
  vibrate: 'M8 4h8v16H8zM4 8v8M20 8v8',
};

export function Icon({ name, size = 24, className = '' }: { name: keyof typeof PATHS | string; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d={PATHS[name] ?? ''} />
    </svg>
  );
}
