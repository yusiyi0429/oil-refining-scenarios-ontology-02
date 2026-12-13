// Small shared pieces: origin and severity marks, the popover, the copyable id row,
// and the resolved theme colours that the canvas/SVG libraries need as plain strings.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Origin, Severity } from './contract';
import { useApp } from './state';
import { useScheme } from './theme';

export const ORIGIN_LABEL: Record<Origin, string> = {
  measured: '实测',
  calculated: '计算',
  reference: '查表',
  estimated: '估算',
};

// one shape per origin, drawn in a 10x10 box: square, diamond, triangle, plus
export const ORIGIN_PATH: Record<Origin, string> = {
  measured: 'M1 1h8v8H1z',
  calculated: 'M5 0.4L9.6 5 5 9.6 0.4 5z',
  reference: 'M5 0.8L9.6 9H0.4z',
  estimated: 'M3.6 0.6h2.8v3h3v2.8h-3v3H3.6v-3h-3V3.6h3z',
};

export function OriginMark({ origin, size = 10 }: { origin: Origin; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 10 10" role="img" aria-label={ORIGIN_LABEL[origin]} className="origin-mark">
      <title>{ORIGIN_LABEL[origin]}</title>
      <path d={ORIGIN_PATH[origin]} fill="currentColor" />
    </svg>
  );
}

export const SEVERITY_LABEL: Record<Severity, string> = { violation: '违规', warning: '警告' };

export function SeverityMark({ severity, title }: { severity: Severity; title?: string }) {
  return <span className={`sev-mark ${severity}`} role="img" aria-label={SEVERITY_LABEL[severity]} title={title ?? SEVERITY_LABEL[severity]} />;
}

/** The lump-cell notch, also used in the legend. */
export function ApproxMark() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <rect x="0.5" y="0.5" width="11" height="11" fill="none" stroke="currentColor" />
      <path d="M5 0.5h6.5V7z" fill="currentColor" />
    </svg>
  );
}

/**
 * A button that opens a light-dismiss panel in the top layer (popover API: Esc and outside
 * clicks close it). Placed under its button, aligned to the button's start or end edge.
 */
export function Popover({
  label,
  title,
  className,
  align = 'end',
  children,
}: {
  label: ReactNode;
  title?: string;
  className?: string;
  align?: 'start' | 'end';
  children: ReactNode;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    const place = (e: Event) => {
      const b = button.current;
      if ((e as ToggleEvent).newState !== 'open' || !b) return;
      const r = b.getBoundingClientRect();
      const below = r.bottom + 6 + 320 < innerHeight || r.top < 340;
      el.style.top = below ? `${r.bottom + 6}px` : '';
      el.style.bottom = below ? '' : `${innerHeight - r.top + 6}px`;
      el.style.left = align === 'start' ? `${Math.max(8, r.left)}px` : '';
      el.style.right = align === 'end' ? `${Math.max(8, innerWidth - r.right)}px` : '';
    };
    el.addEventListener('beforetoggle', place);
    return () => el.removeEventListener('beforetoggle', place);
  }, [align]);
  return (
    <>
      <button ref={button} type="button" className={className} popoverTarget={id} title={title}>
        {label}
      </button>
      <div ref={panel} id={id} popover="auto" className="popover">
        {children}
      </div>
    </>
  );
}

/** The ontology identifier of an object: prefixed name shown, full IRI copied. */
export function IdRow({ id }: { id: string }) {
  const { ix } = useApp();
  const iri = ix.scenario.meta.namespace + id;
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1200);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <span className="id-row">
      <code title={iri}>rfd:{id}</code>
      <button
        type="button"
        className="icon-btn sm"
        onClick={() => void navigator.clipboard?.writeText(iri).then(() => setCopied(true))}
        aria-label={`复制 IRI ${iri}`}
        title={copied ? '已复制' : '复制 IRI'}
      >
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          {copied ? (
            <path d="M3 7.5l2.5 2.5L11 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          ) : (
            <path d="M5 2.5h5.5a1 1 0 011 1V9M3.5 5h5a1 1 0 011 1v5a1 1 0 01-1 1h-5a1 1 0 01-1-1V6a1 1 0 011-1z" fill="none" stroke="currentColor" strokeWidth="1.2" />
          )}
        </svg>
      </button>
    </span>
  );
}

let focusNext: string | undefined;

/** After a page switch, keyboard focus goes to the element with this id once it mounts, not back to the top of the page. */
export function focusOnMount(id: string): void {
  focusNext = id;
}

/** Takes the focus `focusOnMount` asked for, when this component mounts the element with that id. */
export function useFocusOnMount(id: string): void {
  useEffect(() => {
    const el = focusNext === id ? document.getElementById(id) : null;
    if (!el) return;
    focusNext = undefined;
    el.focus({ preventScroll: true });
  }, [id]);
}

/** Brings a panel into view after a click elsewhere asked for it (a source link opening the provenance). */
export function reveal(id: string): void {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.getElementById(id)?.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
}

const ARROWS: Record<string, readonly [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/**
 * Arrow keys over things a canvas draws, which Tab cannot reach one by one: from `from`, the nearest
 * point the arrow points at, straight ahead counting more than sideways; the first point when `from`
 * is not among them; undefined for any other key or when nothing lies that way.
 */
export function arrowStep(points: Map<string, { x: number; y: number }>, from: string | undefined, key: string): string | undefined {
  const dir = ARROWS[key];
  if (!dir) return undefined;
  const at = from === undefined ? undefined : points.get(from);
  if (!at) return points.keys().next().value;
  let best: string | undefined;
  let score = Infinity;
  for (const [id, p] of points) {
    const [dx, dy] = [p.x - at.x, p.y - at.y];
    const ahead = dx * dir[0] + dy * dir[1];
    const aside = Math.abs(dx * dir[1]) + Math.abs(dy * dir[0]);
    if (ahead > 0 && ahead + 2 * aside < score) [best, score] = [id, ahead + 2 * aside];
  }
  return best;
}

// ---------------------------------------------------------------- theme colours for ECharts / Cytoscape

export interface Theme {
  surface100: string;
  surface200: string;
  ink: string;
  muted: string;
  line: string;
  accent: string;
  mono: string;
  text: string;
}

function readTheme(): Theme {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    surface100: v('--y-surface-100'),
    surface200: v('--y-surface-200'),
    ink: v('--y-ink'),
    muted: v('--y-muted'),
    line: v('--y-line'),
    accent: v('--y-accent'),
    mono: v('--font-mono'),
    text: v('--font-text'),
  };
}

/** The colours of the light or dark theme; the theme module sets data-theme before React hears of a change. */
export function useTheme(): Theme {
  const scheme = useScheme();
  // the scheme only keys the memo: the values come from the CSS it switched
  return useMemo(readTheme, [scheme]);
}

/** Mix two #rrggbb colours: t = 0 gives a, t = 1 gives b. */
export function mix(a: string, b: string, t: number): string {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `#${x.map((c, i) => Math.round(c + ((y[i] ?? c) - c) * t).toString(16).padStart(2, '0')).join('')}`;
}

export function Spinner() {
  return (
    <div className="loading" role="status">
      <span className="spinner" aria-hidden="true" />
      <span className="sr-only">正在载入</span>
    </div>
  );
}
