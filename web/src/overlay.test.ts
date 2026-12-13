import { describe, expect, it, vi } from 'vitest';
import scenarioText from '../fixtures/scenario.json?raw';
import validationText from '../fixtures/validation.json?raw';
import { parseScenario, parseValidation, type Scenario, type Triple } from './contract';
import { datasetViews } from './data';
import { applyDiff } from './overlay';

const good = parseScenario(JSON.parse(scenarioText));
const validation = parseValidation(JSON.parse(validationText));

/**
 * What differs between two scenarios: the id of every record that changed, and each lineage edge
 * one has and the other lacks (`+` added, `-` removed).
 */
function changed(before: Scenario, after: Scenario): string[] {
  const out: string[] = [];
  for (const key of Object.keys(before) as (keyof Scenario)[]) {
    if (key === 'lineage') {
      const edges = (sc: Scenario) => new Set(sc.lineage.map((e) => `${e.from} ${e.predicate} ${e.to}`));
      const [was, now] = [edges(before), edges(after)];
      for (const e of was) if (!now.has(e)) out.push(`- ${e}`);
      for (const e of now) if (!was.has(e)) out.push(`+ ${e}`);
    } else if (key === 'meta') {
      if (JSON.stringify(before.meta) !== JSON.stringify(after.meta)) out.push('meta');
    } else {
      const byId = (sc: Scenario) => new Map(sc[key].map((r) => [r.id, JSON.stringify(r)]));
      const [was, now] = [byId(before), byId(after)];
      for (const id of new Set([...was.keys(), ...now.keys()])) if (was.get(id) !== now.get(id)) out.push(id);
    }
  }
  return out.sort();
}

const value = (sc: Scenario, id: string) => sc.properties.find((v) => v.id === id);

/** Each bad dataset as its label tells it: the records it changes, and the change read back from the overlay. */
const EXPECTED: Record<string, { changes: string[]; check: (sc: Scenario) => void }> = {
  'bad-R1': {
    changes: ['obs-diesel-S-meas'],
    check: (sc) => expect(value(sc, 'obs-diesel-S-meas')?.unit).toBe('DEG_C'),
  },
  'bad-R2': {
    changes: ['comp-diesel-v2'],
    check: (sc) => {
      const entries = sc.compositions.find((c) => c.id === 'comp-diesel-v2')?.entries ?? [];
      expect(entries).toContainEqual({ species: 'lump-P-C30', mass_fraction: 0.03 });
      expect(entries.reduce((a, e) => a + e.mass_fraction, 0)).toBeCloseTo(1.03, 9);
    },
  },
  'bad-R3': {
    changes: ['hds'],
    check: (sc) => expect(sc.units.find((u) => u.id === 'hds')?.outlets).not.toContain('h2s'),
  },
  'bad-R4': {
    changes: ['cutscheme-v1'],
    check: (sc) => {
      const cut = sc.cut_schemes.find((s) => s.id === 'cutscheme-v1')?.cuts.find((c) => c.fraction_type === 'diesel');
      expect(cut?.cut_start).toBe(170);
    },
  },
  'bad-R5': {
    changes: [
      '+ obs-naphtha-yield-meas usedProcedure gbt-17280-2009',
      '- obs-naphtha-yield-meas usedProcedure gbt-17280-2017',
      'obs-naphtha-yield-meas',
    ],
    check: (sc) => {
      const v = value(sc, 'obs-naphtha-yield-meas');
      expect(v?.origin === 'measured' ? v.procedure : undefined).toBe('gbt-17280-2009');
    },
  },
  'bad-R6': {
    changes: ['obs-diesel-S-meas'],
    check: (sc) => {
      expect(value(good, 'obs-diesel-S-meas')?.value).toBe(1.769);
      expect(value(sc, 'obs-diesel-S-meas')?.value).toBe(1.919);
    },
  },
  'bad-R7': {
    changes: ['- obs-treated_diesel-S-calc-v2 wasInformedBy run-hds-v2', 'obs-treated_diesel-S-calc-v2'],
    check: (sc) => expect(value(sc, 'obs-treated_diesel-S-calc-v2')).not.toHaveProperty('run'),
  },
  'bad-R8': {
    changes: ['- obs-diesel-yield-meas usedProcedure gbt-17280-2017', 'obs-diesel-yield-meas'],
    check: (sc) => expect(value(sc, 'obs-diesel-yield-meas')).not.toHaveProperty('procedure'),
  },
};

describe('bad dataset overlays', () => {
  const bad = validation.datasets.filter((d) => d.id !== 'good');

  it('has an expectation for every bad dataset in the export', () => {
    expect(bad.map((d) => d.id).sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  it.each(bad.map((d) => [d.id, d] as const))('%s changes what its label says, and nothing else', (id, dataset) => {
    const expected = EXPECTED[id];
    if (!expected) throw new Error(`no expectation for ${id}`);
    const { scenario, problems } = applyDiff(good, dataset.diff);
    expect(problems).toEqual([]);
    expect(changed(good, scenario)).toEqual(expected.changes);
    expected.check(scenario);
  });

  it('leaves good data as it is', () => {
    const before = structuredClone(good);
    for (const d of validation.datasets) applyDiff(good, d.diff);
    expect(changed(before, good)).toEqual([]);
    const plain = validation.datasets.find((d) => d.id === 'good');
    expect(plain && changed(good, applyDiff(good, plain.diff).scenario)).toEqual([]);
  });
});

describe('a diff the overlay cannot place', () => {
  const unknown: Triple = ['obs-diesel-S-meas', 'rfd:sulfur_ppm', 1919];

  it('reports a triple with an unknown predicate and changes nothing', () => {
    const { scenario, problems } = applyDiff(good, { removed: [], added: [unknown] });
    expect(problems).toEqual([{ triple: unknown, change: 'added', reason: '没有登记的谓词' }]);
    expect(changed(good, scenario)).toEqual([]);
  });

  it('reaches the dataset view, which the workspace shows, and the console', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const odd = { id: 'odd', label: '未知谓词', results: [], diff: { removed: [], added: [unknown] } };
    const views = datasetViews({ scenario: good, validation: { ...validation, datasets: [...validation.datasets, odd] }, queries: [] });
    expect(views('odd', 2).problems).toEqual([{ triple: unknown, change: 'added', reason: '没有登记的谓词' }]);
    expect(views('good', 2).problems).toEqual([]);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('odd'), expect.anything());
    error.mockRestore();
  });
});
