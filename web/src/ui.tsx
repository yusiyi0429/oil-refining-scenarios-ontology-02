// Small shared pieces: origin markers, the legend, id chips, and the resolved theme colours
// that the canvas/SVG libraries need as plain strings.
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Origin, Severity } from './contract';
import { labelOf } from './data';
import { useApp } from './state';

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
    <svg width={size} height={size} viewBox="0 0 10 10" aria-hidden="true" style={{ flex: 'none' }}>
      <path d={ORIGIN_PATH[origin]} fill="currentColor" />
    </svg>
  );
}

export function SeverityMark({ severity }: { severity: Severity }) {
  return <span className={`status ${severity}`} aria-hidden="true" />;
}

export const SEVERITY_LABEL: Record<Severity, string> = { violation: '违规', warning: '警告', info: '提示' };

export function Legend() {
  return (
    <div className="legend" aria-label="图例">
      <span className="label">来源</span>
      <span className="group">
        {(Object.keys(ORIGIN_LABEL) as Origin[]).map((o) => (
          <span className="item" key={o}>
            <OriginMark origin={o} />
            {ORIGIN_LABEL[o]}
          </span>
        ))}
      </span>
      <span className="sep" />
      <span className="label">校验</span>
      <span className="group">
        <span className="item">
          <SeverityMark severity="violation" />
          违规
        </span>
        <span className="item">
          <SeverityMark severity="warning" />
          警告
        </span>
      </span>
      <span className="sep" />
      <span className="item">
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <rect x="0.5" y="0.5" width="11" height="11" fill="none" stroke="currentColor" />
          <path d="M5 0.5h6.5V7z" fill="currentColor" />
        </svg>
        近似：集总格的物性取自代表分子
      </span>
    </div>
  );
}

/** An object id that jumps the whole page to that object. */
export function IdChip({ id, title, onPick }: { id: string; title?: string; onPick?: () => void }) {
  const { ix, dispatch } = useApp();
  if (!ix.entities.has(id)) {
    return (
      <span className="chip dead" title="这个对象只在这份数据里，场景数据中没有">
        {id}
      </span>
    );
  }
  return (
    <button
      type="button"
      className="chip"
      title={title ?? labelOf(ix, id)}
      onClick={() => {
        dispatch({ type: 'select', id });
        onPick?.();
      }}
    >
      {id}
    </button>
  );
}

// ---------------------------------------------------------------- theme colours for ECharts / Cytoscape

export interface Theme {
  surface100: string;
  surface200: string;
  ink: string;
  muted: string;
  line: string;
  accent: string;
  violation: string;
  warning: string;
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
    violation: v('--c-violation'),
    warning: v('--c-warning'),
    mono: v('--font-mono'),
    text: v('--font-text'),
  };
}

const dark = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : undefined;
function subscribe(cb: () => void) {
  dark?.addEventListener('change', cb);
  return () => dark?.removeEventListener('change', cb);
}

export function useTheme(): Theme {
  const isDark = useSyncExternalStore(subscribe, () => dark?.matches ?? false);
  const [theme, setTheme] = useState(readTheme);
  useEffect(() => setTheme(readTheme()), [isDark]);
  return theme;
}

/** Mix two #rrggbb colours: t = 0 gives a, t = 1 gives b. */
export function mix(a: string, b: string, t: number): string {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `#${x.map((c, i) => Math.round(c + ((y[i] ?? c) - c) * t).toString(16).padStart(2, '0')).join('')}`;
}
