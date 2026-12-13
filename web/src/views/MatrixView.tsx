import { CustomChart, type CustomSeriesOption } from 'echarts/charts';
import { GridComponent, TooltipComponent } from 'echarts/components';
import * as echarts from 'echarts/core';
import { SVGRenderer } from 'echarts/renderers';
import { useEffect, useMemo, useRef } from 'react';
import type { Composition, Species } from '../contract';
import { fmt, formatValue, type Index } from '../data';
import { useApp, type Metric } from '../state';
import { mix, ORIGIN_LABEL, OriginMark, useTheme, type Theme } from '../ui';

echarts.use([CustomChart, GridComponent, TooltipComponent, SVGRenderer]);

const SERIES_ORDER = ['P', 'I', 'N', 'A1', 'A2', 'T', 'BT', 'DBT'];
const SERIES_LABEL: Record<string, string> = {
  P: '正构烷烃 P',
  I: '异构烷烃 I',
  N: '环烷 N',
  A1: '单环芳烃 A1',
  A2: '双环芳烃 A2',
  T: '噻吩类 T',
  BT: '苯并噻吩类 BT',
  DBT: '二苯并噻吩类 DBT',
};
function seriesLabel(code: string): string {
  const base = code.replace(/-HDS$/, '');
  return code.endsWith('-HDS') ? `${base} 脱硫产物` : (SERIES_LABEL[code] ?? code);
}
function seriesRank(code: string): number {
  const base = code.replace(/-HDS$/, '');
  const i = SERIES_ORDER.indexOf(base);
  return (i < 0 ? SERIES_ORDER.length : i) * 2 + (code.endsWith('-HDS') ? 1 : 0);
}

interface Member {
  species: Species;
  mass: number;
  /** share of the stream's sulfur, 0-1 */
  sulfur: number;
}

interface Cell {
  row: number;
  col: number;
  members: Member[];
  mass: number;
  sulfur: number;
  approximate: boolean;
}

interface Grid {
  rows: string[];
  cols: number[];
  cells: Cell[];
  molecules: Member[];
  totalSulfur: number;
}

/** Lay a composition onto the series x carbon number grid; molecules off the grid go to a side list. */
export function gridOf(ix: Index, comp: Composition): Grid {
  const lumps = ix.scenario.species.filter((s) => s.kind === 'lump' && s.series !== undefined && s.carbon_number !== undefined);
  const cols = [...new Set(lumps.map((s) => s.carbon_number ?? 0))].sort((a, b) => a - b);
  const lumpSeries = new Set(lumps.map((s) => s.series));
  const totalSulfur = comp.entries.reduce((a, e) => a + e.mass_fraction * (ix.species.get(e.species)?.sulfur_mass_fraction ?? 0), 0);
  const members: Member[] = comp.entries.flatMap((e) => {
    const species = ix.species.get(e.species);
    if (!species) return [];
    const sulfur = totalSulfur > 0 ? (e.mass_fraction * species.sulfur_mass_fraction) / totalSulfur : 0;
    return [{ species, mass: e.mass_fraction, sulfur }];
  });
  const onGrid = (m: Member) =>
    m.species.series !== undefined && m.species.carbon_number !== undefined && lumpSeries.has(m.species.series) && cols.includes(m.species.carbon_number);
  const placed = members.filter(onGrid);
  const rows = [...new Set(placed.map((m) => m.species.series ?? ''))].sort((a, b) => seriesRank(a) - seriesRank(b) || a.localeCompare(b));
  const byCell = new Map<string, Cell>();
  for (const m of placed) {
    const row = rows.indexOf(m.species.series ?? '');
    const col = cols.indexOf(m.species.carbon_number ?? 0);
    const key = `${row}:${col}`;
    const cell = byCell.get(key) ?? { row, col, members: [], mass: 0, sulfur: 0, approximate: false };
    cell.members.push(m);
    cell.mass += m.mass;
    cell.sulfur += m.sulfur;
    cell.approximate ||= m.species.approximate;
    byCell.set(key, cell);
  }
  return {
    rows,
    cols,
    cells: [...byCell.values()],
    molecules: members.filter((m) => m.species.kind === 'molecule'),
    totalSulfur,
  };
}

const metricOf = (m: Metric) => (x: { mass: number; sulfur: number }) => (m === 'mass' ? x.mass : x.sulfur);

function chartOption(grid: Grid, metric: Metric, selected: string | undefined, theme: Theme, narrow: boolean): echarts.EChartsCoreOption {
  const value = metricOf(metric);
  const max = Math.max(...grid.cells.map(value), 1e-12);
  const shade = (v: number) => mix(theme.surface200, theme.ink, Math.min(1, v / max));
  const lattice = grid.rows.flatMap((_, row) => grid.cols.map((_, col) => [col, row]));
  const series: CustomSeriesOption[] = [
    {
      type: 'custom',
      silent: true,
      data: lattice,
      renderItem: (_params, api) => {
        const [x = 0, y = 0] = api.coord([api.value(0), api.value(1)]);
        const [w = 0, h = 0] = (api.size?.([1, 1]) as number[]) ?? [];
        return { type: 'rect', shape: { x: x - w / 2 + 1.5, y: y - h / 2 + 1.5, width: w - 3, height: h - 3 }, style: { fill: 'none', stroke: theme.line, lineDash: [2, 3] } };
      },
    },
    {
      type: 'custom',
      data: grid.cells.map((c) => [c.col, c.row, value(c)]),
      renderItem: (params, api) => {
        const cell = grid.cells[params.dataIndex];
        if (!cell) return null;
        const [x = 0, y = 0] = api.coord([api.value(0), api.value(1)]);
        const [w = 0, h = 0] = (api.size?.([1, 1]) as number[]) ?? [];
        const v = value(cell);
        const t = Math.min(1, v / max);
        const x0 = x - w / 2 + 1, y0 = y - h / 2 + 1, cw = w - 2, ch = h - 2;
        const on = selected !== undefined && cell.members.some((m) => m.species.id === selected);
        const text = t > 0.55 ? theme.surface100 : theme.ink;
        const children: NonNullable<ReturnType<NonNullable<CustomSeriesOption['renderItem']>>>[] = [
          { type: 'rect', shape: { x: x0, y: y0, width: cw, height: ch }, style: v > 0 ? { fill: shade(v) } : { fill: 'none', stroke: theme.line } },
        ];
        if (cell.approximate && v > 0) {
          const k = Math.min(9, cw / 4);
          children.push({ type: 'polygon', shape: { points: [[x0 + cw - k, y0], [x0 + cw, y0], [x0 + cw, y0 + k]] }, style: { fill: t > 0.55 ? theme.surface100 : theme.muted } });
        }
        if (!narrow && v > 0) {
          children.push({
            type: 'text',
            style: { x, y, text: fmt(v * 100, 2), fill: text, font: `500 11px ${theme.mono}`, align: 'center', verticalAlign: 'middle' },
          });
        }
        if (on) {
          children.push({ type: 'rect', shape: { x: x0 - 1, y: y0 - 1, width: cw + 2, height: ch + 2 }, style: { fill: 'none', stroke: theme.ink, lineWidth: 2 } });
          children.push({ type: 'rect', shape: { x: x0 + 1.5, y: y0 + 1.5, width: cw - 3, height: ch - 3 }, style: { fill: 'none', stroke: theme.surface100, lineWidth: 1 } });
        }
        return { type: 'group', children };
      },
    },
  ];
  return {
    animation: false,
    textStyle: { fontFamily: theme.text },
    grid: { left: narrow ? 92 : 128, right: 12, top: 8, bottom: 28 },
    xAxis: {
      type: 'category',
      data: grid.cols.map((c) => `C${c}`),
      position: 'bottom',
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { show: false },
      axisLabel: { color: theme.muted, fontFamily: theme.mono, fontSize: 11 },
    },
    yAxis: {
      type: 'category',
      inverse: true,
      data: grid.rows.map(seriesLabel),
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { show: false },
      axisLabel: { color: theme.ink, fontSize: narrow ? 11 : 12 },
    },
    tooltip: {
      trigger: 'item',
      backgroundColor: theme.surface100,
      borderColor: theme.line,
      textStyle: { color: theme.ink, fontSize: 12 },
      extraCssText: 'box-shadow:none;border-radius:8px;',
      formatter: (p: unknown) => {
        const { seriesIndex, dataIndex } = p as { seriesIndex: number; dataIndex: number };
        const cell = seriesIndex === 1 ? grid.cells[dataIndex] : undefined;
        if (!cell) return '';
        const lines = cell.members.map((m) => `${m.species.label}${m.species.approximate ? '（近似）' : ''}`);
        return `${lines.join('<br>')}<br>质量分数 ${fmt(cell.mass * 100, 3)}% · 硫 ${fmt(cell.sulfur * 100, 3)}%`;
      },
    },
    series,
  };
}

function Chart({ grid, metric, selected, onPick }: { grid: Grid; metric: Metric; selected: string | undefined; onPick: (id: string) => void }) {
  const theme = useTheme();
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  const pick = useRef({ grid, onPick });
  pick.current = { grid, onPick };

  useEffect(() => {
    if (!box.current) return;
    const c = echarts.init(box.current, null, { renderer: 'svg' });
    chart.current = c;
    c.on('click', (p) => {
      const { grid: g, onPick: f } = pick.current;
      const id = p.seriesIndex === 1 ? g.cells[p.dataIndex]?.members[0]?.species.id : undefined;
      if (id) f(id);
    });
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(box.current);
    return () => {
      ro.disconnect();
      c.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    const c = chart.current;
    if (!c) return;
    const narrow = (box.current?.clientWidth ?? 600) < 420;
    c.setOption(chartOption(grid, metric, selected, theme, narrow), { notMerge: true });
  }, [grid, metric, selected, theme]);

  return <div className="matrix-chart" ref={box} role="img" aria-label="同系物 × 碳数热力图" />;
}

function Detail({ species, grid }: { species: Species | undefined; grid: Grid }) {
  const { ix, dispatch } = useApp();
  if (!species) return <div className="detail hint">点一个格子或一个显式分子，看代表分子、物性和沸点来源。</div>;
  const bp = ix.values.get(species.boiling_point);
  const member = [...grid.cells.flatMap((c) => c.members), ...grid.molecules].find((m) => m.species.id === species.id);
  return (
    <div className="detail">
      <div>
        <h3>
          {species.label} {species.approximate ? <span className="tag">近似</span> : <span className="tag">显式分子</span>}
        </h3>
        <dl className="kv">
          <dt>{species.kind === 'lump' ? '代表分子' : 'SMILES'}</dt>
          <dd className="smiles">{species.representative_smiles ?? species.smiles}</dd>
          <dt>分子式</dt>
          <dd className="mono">{species.formula}</dd>
          <dt>摩尔质量</dt>
          <dd className="num">{fmt(species.molar_mass, 5)} g/mol</dd>
          <dt>硫质量分数</dt>
          <dd className="num">{fmt(species.sulfur_mass_fraction * 100, 3)}%</dd>
          {species.inchikey ? (
            <>
              <dt>InChIKey</dt>
              <dd className="mono">{species.inchikey}</dd>
            </>
          ) : null}
        </dl>
      </div>
      <div>
        <dl className="kv">
          <dt>在本组成</dt>
          <dd className="num">{member ? `质量 ${fmt(member.mass * 100, 3)}% · 硫 ${fmt(member.sulfur * 100, 3)}%` : '不在这一版组成里'}</dd>
          <dt>正常沸点</dt>
          <dd>
            {bp ? (
              <button type="button" className="chip" onClick={() => dispatch({ type: 'select', id: bp.id })} title="看这个值从哪来">
                <OriginMark origin={bp.origin} size={9} />
                {formatValue(bp)} · {ORIGIN_LABEL[bp.origin]}
              </button>
            ) : (
              '—'
            )}
          </dd>
          <dt>沸点来源</dt>
          <dd className="mono">{bp && bp.origin !== 'calculated' ? bp.procedure : '—'}</dd>
          {species.series ? (
            <>
              <dt>同系物</dt>
              <dd>
                {seriesLabel(species.series)} · C{species.carbon_number}
              </dd>
            </>
          ) : null}
        </dl>
        {species.approximate ? <p className="hint" style={{ margin: '8px 0 0' }}>集总格的物性取自代表分子，不等于这一格就是这个分子。</p> : null}
      </div>
    </div>
  );
}

export function MatrixView() {
  const { ix, state, dispatch } = useApp();
  const { matrix } = state;
  const streamsWithComp = ix.scenario.streams.filter((s) => ix.compositionsByStream.has(s.id));
  const versions = ix.compositionsByStream.get(matrix.stream) ?? [];
  const comp = versions.find((c) => c.version === matrix.version) ?? versions.at(-1);
  const grid = useMemo(() => (comp ? gridOf(ix, comp) : undefined), [ix, comp]);
  const selectedSpecies =
    state.selection.kind === 'species'
      ? ix.species.get(state.selection.id)
      : state.selection.kind === 'value'
        ? ix.species.get(ix.values.get(state.selection.id)?.subject ?? '')
        : undefined;
  const value = metricOf(matrix.metric);
  const molecules = grid ? [...grid.molecules].sort((a, b) => value(b) - value(a)) : [];
  const top = Math.max(...molecules.map(value), 1e-12);
  const shown = ix.streams.get(state.stream);
  const lacks = shown && !ix.compositionsByStream.has(shown.id) ? shown.label : undefined;

  return (
    <section className="panel" aria-labelledby="matrix-title">
      <header className="panel-head">
        <span className="label">03</span>
        <h2 id="matrix-title">分子组成矩阵</h2>
        <span className="spacer" />
        <div className="seg" role="group" aria-label="物流">
          {streamsWithComp.map((s) => (
            <button key={s.id} type="button" aria-pressed={s.id === matrix.stream} onClick={() => dispatch({ type: 'matrix', patch: { stream: s.id } })}>
              {s.label}
            </button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="组成版本">
          {versions.map((c) => (
            <button key={c.id} type="button" aria-pressed={c.version === comp?.version} onClick={() => dispatch({ type: 'matrix', patch: { version: c.version } })} title={c.id}>
              v{c.version}
              {c.is_current ? ' 当前' : ''}
            </button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="指标">
          <button type="button" aria-pressed={matrix.metric === 'mass'} onClick={() => dispatch({ type: 'matrix', patch: { metric: 'mass' } })}>
            质量分数
          </button>
          <button type="button" aria-pressed={matrix.metric === 'sulfur'} onClick={() => dispatch({ type: 'matrix', patch: { metric: 'sulfur' } })}>
            硫分布
          </button>
        </div>
      </header>
      {grid && comp ? (
        <div className="panel-body">
          <Chart grid={grid} metric={matrix.metric} selected={selectedSpecies?.id} onPick={(id) => dispatch({ type: 'select', id })} />
          <div className="matrix-key">
            <Ramp max={Math.max(...grid.cells.map(value), 0)} />
            <span className="hint">
              {comp.id} · 总硫 {fmt(grid.totalSulfur * 100, 3)}%{lacks ? ` · ${lacks}没有组成记录` : ''}
            </span>
          </div>
          <div className="matrix-foot">
            <div className="molecules">
              <span className="label">显式分子 · {matrix.metric === 'mass' ? '质量分数' : '占物流硫'}</span>
              <ol>
                {molecules.map((m) => (
                  <li key={m.species.id}>
                    <button type="button" aria-current={selectedSpecies?.id === m.species.id} onClick={() => dispatch({ type: 'select', id: m.species.id })}>
                      <span>{m.species.label}</span>
                      <span className="num muted">{fmt(value(m) * 100, 2)}%</span>
                      <span className="bar">
                        <i style={{ width: `${(value(m) / top) * 100}%` }} />
                      </span>
                    </button>
                  </li>
                ))}
                {molecules.length === 0 ? <li className="hint">这一版没有显式分子。</li> : null}
              </ol>
            </div>
            <Detail species={selectedSpecies} grid={grid} />
          </div>
        </div>
      ) : (
        <p className="detail hint">没有组成数据。</p>
      )}
    </section>
  );
}

function Ramp({ max }: { max: number }) {
  const theme = useTheme();
  return (
    <span className="ramp">
      0<i style={{ background: `linear-gradient(90deg, ${theme.surface200}, ${theme.ink})` }} />
      {fmt(max * 100, 2)}%
      <span className="notch-key">
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <rect x="0.5" y="0.5" width="11" height="11" fill="none" stroke="currentColor" />
          <path d="M5 0.5h6.5V7z" fill="currentColor" />
        </svg>
        近似
      </span>
    </span>
  );
}
