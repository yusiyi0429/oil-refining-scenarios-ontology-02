import { CustomChart, type CustomSeriesOption } from 'echarts/charts';
import { GridComponent, TooltipComponent } from 'echarts/components';
import * as echarts from 'echarts/core';
import { SVGRenderer } from 'echarts/renderers';
import { useEffect, useMemo, useRef } from 'react';
import type { Composition as Comp, Species, Stream } from '../contract';
import { currentComposition, fmt, formatValue, labelOf, titleOf, type Index } from '../data';
import { useApp, type Metric, type Target } from '../state';
import { ApproxMark, IdRow, mix, ORIGIN_LABEL, OriginMark, reveal, useTheme, type Theme } from '../ui';
import { IssueCallouts } from './IssueCallouts';

echarts.use([CustomChart, GridComponent, TooltipComponent, SVGRenderer]);

const SERIES: [code: string, label: string][] = [
  ['P', '正构烷烃'],
  ['I', '异构烷烃'],
  ['N', '环烷烃'],
  ['A1', '单环芳烃'],
  ['A2', '双环芳烃'],
  ['T', '噻吩类'],
  ['BT', '苯并噻吩类'],
  ['DBT', '二苯并噻吩类'],
];
const HDS_SUFFIX = '_HDS';
const baseOf = (code: string) => (code.endsWith(HDS_SUFFIX) ? code.slice(0, -HDS_SUFFIX.length) : code);
function seriesLabel(code: string): string {
  const label = SERIES.find(([c]) => c === baseOf(code))?.[1] ?? baseOf(code);
  return code.endsWith(HDS_SUFFIX) ? `${label}产物` : label;
}
function seriesRank(code: string): number {
  const i = SERIES.findIndex(([c]) => c === baseOf(code));
  return (i < 0 ? SERIES.length : i) * 2 + (code.endsWith(HDS_SUFFIX) ? 1 : 0);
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
  members: Member[];
  /** mass fraction of sulfur in the stream, 0-1 */
  totalSulfur: number;
}

/** Lay a composition onto the series × carbon number grid of the lumps; explicit molecules also go to a list. */
function gridOf(ix: Index, comp: Comp): Grid {
  const lumps = ix.scenario.species.filter((s) => s.kind === 'lump' && s.series !== undefined && s.carbon_number !== undefined);
  const cols = [...new Set(lumps.map((s) => s.carbon_number ?? 0))].sort((a, b) => a - b);
  const totalSulfur = comp.entries.reduce((a, e) => a + e.mass_fraction * (ix.species.get(e.species)?.sulfur_mass_fraction ?? 0), 0);
  const members: Member[] = comp.entries.flatMap((e) => {
    const species = ix.species.get(e.species);
    if (!species) return [];
    return [{ species, mass: e.mass_fraction, sulfur: totalSulfur > 0 ? (e.mass_fraction * species.sulfur_mass_fraction) / totalSulfur : 0 }];
  });
  const placed = members.filter((m) => m.species.series !== undefined && m.species.carbon_number !== undefined && cols.includes(m.species.carbon_number));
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
  return { rows, cols, cells: [...byCell.values()], molecules: members.filter((m) => m.species.kind === 'molecule'), members, totalSulfur };
}

const metricOf = (m: Metric) => (x: { mass: number; sulfur: number }) => (m === 'mass' ? x.mass : x.sulfur);
const ROW_H = 32;

function chartOption(grid: Grid, metric: Metric, selected: string | undefined, theme: Theme): echarts.EChartsCoreOption {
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
        const children: NonNullable<ReturnType<NonNullable<CustomSeriesOption['renderItem']>>>[] = [
          { type: 'rect', shape: { x: x0, y: y0, width: cw, height: ch }, style: v > 0 ? { fill: shade(v) } : { fill: 'none', stroke: theme.line } },
        ];
        if (cell.approximate && v > 0) {
          const k = Math.min(8, cw / 4);
          children.push({ type: 'polygon', shape: { points: [[x0 + cw - k, y0], [x0 + cw, y0], [x0 + cw, y0 + k]] }, style: { fill: t > 0.55 ? theme.surface100 : theme.muted } });
        }
        if (v > 0 && cw > 34) {
          children.push({
            type: 'text',
            style: { x, y, text: fmt(v * 100, 2), fill: t > 0.55 ? theme.surface100 : theme.ink, font: `500 11px ${theme.mono}`, align: 'center', verticalAlign: 'middle' },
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
    grid: { left: 92, right: 4, top: 4, bottom: 24 },
    xAxis: {
      type: 'category',
      data: grid.cols.map((c) => `C${c}`),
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
      axisLabel: { color: theme.ink, fontSize: 12 },
    },
    tooltip: {
      trigger: 'item',
      confine: true,
      backgroundColor: theme.surface100,
      borderColor: theme.line,
      textStyle: { color: theme.ink, fontSize: 12 },
      extraCssText: 'box-shadow:none;border-radius:8px;max-width:260px;white-space:normal;',
      formatter: (p: unknown) => {
        const { seriesIndex, dataIndex } = p as { seriesIndex: number; dataIndex: number };
        const cell = seriesIndex === 1 ? grid.cells[dataIndex] : undefined;
        if (!cell) return '';
        const names = cell.members.map((m) => m.species.label).join('<br>');
        const approx = cell.approximate ? '<br><span style="opacity:.7">近似：物性取自代表分子</span>' : '';
        return `${names}<br>质量 ${fmt(cell.mass * 100, 3)}% · 占硫 ${fmt(cell.sulfur * 100, 3)}%${approx}`;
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
    chart.current?.setOption(chartOption(grid, metric, selected, theme), { notMerge: true });
  }, [grid, metric, selected, theme]);

  return (
    <div
      className="heatmap"
      ref={box}
      style={{ height: grid.rows.length * ROW_H + 30 }}
      role="img"
      aria-label={`同系物 × 碳数，${metric === 'mass' ? '质量分数' : '硫分布'}`}
    />
  );
}

function SpeciesDetail({ species, member }: { species: Species; member: Member | undefined }) {
  const { ix, dispatch } = useApp();
  const bp = ix.values.get(species.boiling_point);
  return (
    <section className="species" aria-label={species.label}>
      <header>
        <h3>{species.label}</h3>
        {species.approximate ? (
          <span className="tag" title="集总：一个同系物 × 碳数格，物性取自代表分子">
            <ApproxMark /> 近似
          </span>
        ) : (
          <span className="tag">分子</span>
        )}
      </header>
      <dl className="kv">
        <dt>本版组成</dt>
        <dd className="num">{member ? `质量 ${fmt(member.mass * 100, 3)}% · 占硫 ${fmt(member.sulfur * 100, 3)}%` : '不在此版本中'}</dd>
        <dt>分子式</dt>
        <dd className="mono">{species.formula}</dd>
        <dt>摩尔质量</dt>
        <dd className="num">{fmt(species.molar_mass, 5)} g/mol</dd>
        <dt>含硫</dt>
        <dd className="num">{fmt(species.sulfur_mass_fraction * 100, 3)} wt%</dd>
        <dt>{species.kind === 'lump' ? '代表分子' : 'SMILES'}</dt>
        <dd className="smiles">{species.representative_smiles ?? species.smiles}</dd>
        {species.cas ? (
          <>
            <dt>CAS</dt>
            <dd className="mono">{species.cas}</dd>
          </>
        ) : null}
        <dt>正常沸点</dt>
        <dd>
          {bp ? (
            <button
              type="button"
              className="link"
              onClick={() => {
                dispatch({ type: 'trace', id: bp.id });
                reveal('prov');
              }}
              title={bp.origin !== 'calculated' && bp.procedure !== undefined ? titleOf(ix, bp.procedure) : undefined}
            >
              <OriginMark origin={bp.origin} size={9} />
              <span className="num">{formatValue(bp)}</span>
              <span className="muted">
                {ORIGIN_LABEL[bp.origin]}
                {bp.origin !== 'calculated' && bp.procedure !== undefined ? ` · ${labelOf(ix, bp.procedure)}` : ''}
              </span>
            </button>
          ) : (
            '—'
          )}
        </dd>
        <dt>标识</dt>
        <dd>
          <IdRow id={species.id} />
        </dd>
      </dl>
    </section>
  );
}

/** The stream the composition panel shows: the selected stream, or a selected unit's feed. */
function shownStream(ix: Index, target: Target): Stream | undefined {
  if (target.kind === 'stream') return ix.streams.get(target.id);
  if (target.kind === 'unit') {
    const unit = ix.scenario.units.find((u) => u.id === target.id);
    return unit?.inlets.map((s) => ix.streams.get(s)).find((s) => s !== undefined && ix.compositionsByStream.has(s.id));
  }
  return undefined;
}

export function CompositionPanel() {
  const { ix, state, dispatch } = useApp();
  const stream = shownStream(ix, state.target);
  const comp = stream ? currentComposition(ix, stream.id) : undefined;
  const grid = useMemo(() => (comp ? gridOf(ix, comp) : undefined), [ix, comp]);
  const { metric } = state.comp;
  const value = metricOf(metric);
  const head = (
    <header className="panel-head">
      <h2 id="comp-title">分子组成</h2>
      {stream && comp ? (
        <span className="muted context">
          {stream.label} · 组成 v{comp.version}
        </span>
      ) : null}
      <div className="seg" role="group" aria-label="指标">
        {(['sulfur', 'mass'] as const).map((m) => (
          <button key={m} type="button" aria-pressed={metric === m} onClick={() => dispatch({ type: 'comp', patch: { metric: m } })}>
            {m === 'sulfur' ? '硫分布' : '质量分数'}
          </button>
        ))}
      </div>
    </header>
  );
  if (!comp || !grid) {
    return (
      <>
        {head}
        <p className="empty">暂无组成数据</p>
      </>
    );
  }

  const molecules = [...grid.molecules].filter((m) => value(m) > 0).sort((a, b) => value(b) - value(a));
  const top = Math.max(...molecules.map(value), 1e-12);
  // the picked species while this composition holds it, else the composition's top contributor
  const picked = grid.members.find((m) => m.species.id === state.comp.species);
  const shown = picked ?? [...grid.members].sort((a, b) => value(b) - value(a))[0];
  const pickSpecies = (id: string) => dispatch({ type: 'comp', patch: { species: id } });
  const sum = comp.entries.reduce((a, e) => a + e.mass_fraction, 0);
  const closed = Math.abs(sum - 1) <= 1e-6;

  return (
    <>
      {head}
      <div className="panel-body">
        <IssueCallouts ids={[comp.id]} />
        <Chart grid={grid} metric={metric} selected={shown?.species.id} onPick={pickSpecies} />
        <div className="heat-key">
          <Ramp max={Math.max(...grid.cells.map(value), 0)} />
          <span className="muted">
            <span className={`num${closed ? '' : ' missing'}`} title="R2：质量分数之和为 1">
              合计 {fmt(sum * 100, 3)}%
            </span>
            {' · '}总硫 <span className="num">{fmt(grid.totalSulfur * 100)}&nbsp;wt%</span>
          </span>
        </div>
        <div className="comp-detail">
          {molecules.length > 0 ? (
            <section className="molecules" aria-labelledby="molecules-title">
              <h3 id="molecules-title">显式分子</h3>
              <ol>
                {molecules.map((m) => (
                  <li key={m.species.id}>
                    <button type="button" aria-current={shown?.species.id === m.species.id} onClick={() => pickSpecies(m.species.id)}>
                      <span>{m.species.label}</span>
                      <span className="num muted">{fmt(value(m) * 100, 2)}%</span>
                      <span className="bar">
                        <i style={{ width: `${(value(m) / top) * 100}%` }} />
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
          {shown ? <SpeciesDetail species={shown.species} member={shown} /> : null}
        </div>
      </div>
    </>
  );
}

function Ramp({ max }: { max: number }) {
  const theme = useTheme();
  return (
    <span className="ramp">
      0<i style={{ background: `linear-gradient(90deg, ${theme.surface200}, ${theme.ink})` }} />
      {fmt(max * 100, 2)}%
    </span>
  );
}
