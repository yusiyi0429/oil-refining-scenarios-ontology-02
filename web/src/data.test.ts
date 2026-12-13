import { describe, expect, it } from 'vitest';
import scenarioText from '../fixtures/scenario.json?raw';
import validationText from '../fixtures/validation.json?raw';
import { parseScenario, parseValidation } from './contract';
import { compare, datasetViews, deviations, hdsFates, REFRACTORY, sulfurOf, unbroken, type Index } from './data';

const scenario = parseScenario(JSON.parse(scenarioText));
const views = datasetViews({ scenario, validation: parseValidation(JSON.parse(validationText)), queries: [] });
const ix = (dataset: string, version: number): Index => views(dataset, version).ix;
const dieselSulfur = (i: Index) => compare(i, 'diesel', 'sulfur_content');

describe('calculated against measured', () => {
  it('v1 diesel sulfur misses its measurement by more than the tolerance', () => {
    const c = dieselSulfur(ix('good', 1));
    const [calc, meas] = [c?.calculated?.value.value ?? NaN, c?.measured?.value.value ?? NaN];
    expect(c?.calculated?.deviation).toBeCloseTo(calc - meas, 12);
    expect(Math.abs(c?.calculated?.deviation ?? 0)).toBeGreaterThan(c?.tolerance ?? Infinity);
    expect(c?.calculated?.over).toBe(true);
    expect(deviations(ix('good', 1)).map((d) => `${d.stream.id} ${d.comparison.property}`)).toContain('diesel sulfur_content');
  });

  it('v2, computed from the corrected crude, lands within it', () => {
    const c = dieselSulfur(ix('good', 2));
    expect(Math.abs(c?.calculated?.deviation ?? Infinity)).toBeLessThanOrEqual(c?.tolerance ?? 0);
    expect(c?.calculated?.over).toBe(false);
    expect(deviations(ix('good', 2))).toEqual([]);
  });

  it('bad-R6 puts the measurement three tolerances above the current calculation', () => {
    const c = dieselSulfur(ix('bad-R6', 2));
    expect(c?.measured?.value.value).toBe(1.919);
    expect(c?.calculated?.deviation).toBeCloseTo(-3 * (c?.tolerance ?? NaN), 9);
    expect(c?.calculated?.over).toBe(true);
    expect(deviations(ix('bad-R6', 2))[0]?.stream.id).toBe('diesel');
  });

  it('bad-R1 compares nothing across units', () => {
    const c = dieselSulfur(ix('bad-R1', 2));
    expect(c?.calculated?.unitMismatch).toBe(true);
    expect(c?.calculated).not.toHaveProperty('deviation');
    expect(deviations(ix('bad-R1', 1))).toEqual([]);
  });

  it('a calculation with no measurement has nothing to deviate from', () => {
    for (const version of [1, 2]) {
      const c = compare(ix('good', version), 'blended_diesel', 'sulfur_content');
      expect(c?.measured).toBeUndefined();
      expect([c?.calculated, ...(c?.history ?? [])].every((r) => r?.deviation === undefined)).toBe(true);
    }
  });
});

describe('HDS sulfur attribution', () => {
  it.each([1, 2])('v%i: each species converts at its rule, and only 4,6-DMDBT is refractory', (version) => {
    const i = ix('good', version);
    const h = hdsFates(i);
    if (!h) throw new Error('no HDS run');
    const rules = i.scenario.reaction_rules.filter((r) => h.run.used.includes(r.id));
    for (const f of h.fates) {
      const rule = rules.find((r) => r.reactant === f.species.id) ?? rules.find((r) => r.applies_to === f.species.series);
      expect(rule, f.species.id).toBeDefined();
      expect(f.conversion, f.species.id).toBeCloseTo(rule?.conversion ?? NaN, 6);
      expect(f.refractory, f.species.id).toBe(f.conversion < REFRACTORY);
    }
    expect(h.fates.filter((f) => f.refractory).map((f) => f.species.id)).toEqual(['dmdbt46']);
  });

  it.each([1, 2])('v%i: removed and left add up to the sulfur fed', (version) => {
    const h = hdsFates(ix('good', version));
    expect(h?.fates.reduce((a, f) => a + f.removed + f.left, 0)).toBeCloseTo(h?.fed ?? NaN, 9);
  });
});

describe('blend sulfur', () => {
  it.each([1, 2])('v%i: the blend is its inlets added by mass, and matches the calculated value', (version) => {
    const i = ix('good', version);
    const run = i.runs.get(i.streams.get('blended_diesel')?.generated_by ?? '');
    const comps = (ids: string[]) => ids.flatMap((id) => i.compositions.get(id) ?? []);
    const [inlets, [product]] = [comps(run?.used ?? []), comps(run?.generated ?? [])];
    if (!product || inlets.length !== 2) throw new Error('no blend');
    const mass = inlets.reduce((a, c) => a + c.basis_mass_kg, 0);
    const mixed = inlets.reduce((a, c) => a + sulfurOf(i, c) * c.basis_mass_kg, 0) / mass;
    expect(product.basis_mass_kg).toBeCloseTo(mass, 6);
    expect(sulfurOf(i, product)).toBeCloseTo(mixed, 6);
    expect(sulfurOf(i, product)).toBeCloseTo(compare(i, 'blended_diesel', 'sulfur_content')?.calculated?.value.value ?? NaN, 6);
  });
});

describe('display text', () => {
  const labels = [...scenario.species, ...scenario.streams, ...scenario.method_editions, ...scenario.samples].map((x) => x.label);

  it('reads the same with its joins taken out, and joining twice changes nothing', () => {
    for (const label of labels) {
      expect(unbroken(label).replace(/\u2060/g, '').replace(/\u00a0/g, ' ')).toBe(label);
      expect(unbroken(unbroken(label))).toBe(unbroken(label));
    }
  });

  it('leaves no break after a hyphen inside a name, nor between a code and its number', () => {
    for (const label of labels) expect(unbroken(label)).not.toMatch(/\S-(?!\u2060)\S|\b[A-Z][A-Za-z/]* [A-Z]?\d[\d.]*-/);
    expect(unbroken('4,6-二甲基二苯并噻吩（4,6-DMDBT）')).toBe('4,6-\u2060二甲基二苯并噻吩（4,6-\u2060DMDBT）');
    expect(unbroken('GB/T 17040-2019 原油 C-01')).toBe('GB/T\u00a017040-\u20602019 原油 C-\u206001');
  });
});
