// Builds the development fixture set (docs/contract.md §2, §4) into web/fixtures/.
// Inputs are the hand-picked tables below; cut, HDS and the measured offsets are computed
// so every number agrees across scenario.json, store.trig and the queries.
// Run: pnpm fixtures:build. Deterministic: no clock, no randomness.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import oxigraph from 'oxigraph';

const OUT = dirname(fileURLToPath(import.meta.url));
const NS = 'https://example.org/refinery-demo/';
const AW = { C: 12.011, H: 1.008, S: 32.06 };
const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;

function parseFormula(f) {
  const counts = { C: 0, H: 0, S: 0 };
  for (const [, el, n] of f.matchAll(/([A-Z][a-z]?)(\d*)/g)) counts[el] += n === '' ? 1 : Number(n);
  return counts;
}
function formulaOf({ C, H, S }) {
  return (C ? `C${C === 1 ? '' : C}` : '') + (H ? `H${H === 1 ? '' : H}` : '') + (S ? `S${S === 1 ? '' : S}` : '');
}
function molarMass(f) {
  const c = parseFormula(f);
  return c.C * AW.C + c.H * AW.H + c.S * AW.S;
}

// ---------------------------------------------------------------- species
const species = [];
const properties = [];

function addSpecies(sp, bp) {
  const molar_mass = round(molarMass(sp.formula), 3);
  const s = parseFormula(sp.formula).S;
  const bpId = `bp-${sp.id}`;
  species.push({
    ...sp,
    molar_mass,
    sulfur_mass_fraction: round((s * AW.S) / molar_mass, 5),
    boiling_point: bpId,
  });
  properties.push({
    id: bpId,
    subject: sp.id,
    property: 'normal_boiling_point',
    value: bp.value,
    unit: 'DEG_C',
    origin: bp.origin,
    procedure: bp.procedure,
  });
}

const CRC = 'chemicals:CRC_INORG_ORG';
const MOLECULES = [
  ['thiophene', '噻吩', 'C4H4S', 'c1ccsc1', 'T', 4, [84.2, 'reference', CRC]],
  ['benzothiophene', '苯并噻吩', 'C8H6S', 'c1ccc2sccc2c1', 'BT', 8, [221.0, 'reference', CRC]],
  ['dbt', '二苯并噻吩', 'C12H8S', 'c1ccc2c(c1)sc1ccccc12', 'DBT', 12, [332.5, 'reference', CRC]],
  ['dmdbt46', '4,6-二甲基二苯并噻吩', 'C14H12S', 'Cc1cccc2c1sc1c(C)cccc12', 'DBT', 14, [364.9, 'reference', 'chemicals:COMMON_CHEMISTRY']],
  ['butane', '正丁烷', 'C4H10', 'CCCC', undefined, undefined, [-0.5, 'reference', CRC]],
  ['ethylbenzene', '乙苯', 'C8H10', 'CCc1ccccc1', undefined, undefined, [136.2, 'reference', CRC]],
  ['biphenyl', '联苯', 'C12H10', 'c1ccc(-c2ccccc2)cc1', undefined, undefined, [255.0, 'reference', CRC]],
  ['dmbp33', "3,3'-二甲基联苯", 'C14H14', 'Cc1cccc(-c2cccc(C)c2)c1', undefined, undefined, [286.0, 'estimated', 'JOBACK']],
  ['h2', '氢气', 'H2', '[H][H]', undefined, undefined, [-252.9, 'reference', CRC]],
  ['h2s', '硫化氢', 'H2S', 'S', undefined, undefined, [-60.3, 'reference', CRC]],
];
for (const [id, label, formula, smiles, series, carbon_number, [value, origin, procedure]] of MOLECULES) {
  addSpecies({ id, kind: 'molecule', label, formula, smiles, series, carbon_number, approximate: false }, { value, origin, procedure });
}

// lump grid: 8 series x carbon number C6..C30 step 4; DBT x C14 is the explicit 4,6-DMDBT
const SERIES = {
  P: { label: '正构烷烃', from: 6, h: (n) => 2 * n + 2, s: 0, rep: (n) => 'C'.repeat(n), bpOffset: 0, share: 0.24 },
  I: { label: '异构烷烃', from: 6, h: (n) => 2 * n + 2, s: 0, rep: (n) => 'CC(C)' + 'C'.repeat(n - 3), bpOffset: -8, share: 0.15 },
  N: { label: '环烷', from: 6, h: (n) => 2 * n, s: 0, rep: (n) => 'C'.repeat(n - 6) + 'C1CCCCC1', bpOffset: 12, share: 0.25 },
  A1: { label: '单环芳烃', from: 6, h: (n) => 2 * n - 6, s: 0, rep: (n) => 'C'.repeat(n - 6) + 'c1ccccc1', bpOffset: 14, share: 0.15 },
  A2: { label: '双环芳烃', from: 10, h: (n) => 2 * n - 12, s: 0, rep: (n) => 'C'.repeat(n - 10) + 'c1ccc2ccccc2c1', bpOffset: 40, share: 0.09 },
  T: { label: '噻吩类', from: 6, h: (n) => 2 * n - 4, s: 1, rep: (n) => 'C'.repeat(n - 4) + 'c1cccs1', bpOffset: 55, share: 0.03 },
  BT: { label: '苯并噻吩类', from: 10, h: (n) => 2 * n - 10, s: 1, rep: (n) => 'C'.repeat(n - 8) + 'c1ccc2sccc2c1', bpOffset: 70, share: 0.04 },
  DBT: { label: '二苯并噻吩类', from: 14, h: (n) => 2 * n - 16, s: 1, rep: (n) => 'C'.repeat(n - 12) + 'c1ccc2c(c1)sc1ccccc12', bpOffset: 100, share: 0.05 },
};
const CARBONS = [6, 10, 14, 18, 22, 26, 30];
const PARAFFIN_BP = { 6: 68.7, 10: 174.1, 14: 253.6, 18: 316.3, 22: 368.6, 26: 412.2, 30: 449.7 };

function bpSource(series, n) {
  if (['P', 'A1', 'N'].includes(series) && n <= 18) return ['reference', CRC];
  if (['T', 'BT', 'DBT'].includes(series) && n >= 22) return ['estimated', 'series_interpolation'];
  return ['estimated', 'JOBACK'];
}

const lumpIds = [];
for (const [code, def] of Object.entries(SERIES)) {
  for (const n of CARBONS) {
    if (n < def.from || (code === 'DBT' && n === 14)) continue;
    const [origin, procedure] = bpSource(code, n);
    const value = round(PARAFFIN_BP[n] + def.bpOffset * Math.sqrt(10 / n), 1);
    const rep = def.rep(n);
    const id = `lump-${code}-C${n}`;
    addSpecies(
      {
        id,
        kind: 'lump',
        label: `${def.label} C${n}`,
        formula: formulaOf({ C: n, H: def.h(n), S: def.s }),
        smiles: rep,
        series: code,
        carbon_number: n,
        representative_smiles: rep,
        approximate: true,
      },
      { value, origin, procedure },
    );
    lumpIds.push(id);
  }
}
const byId = new Map(species.map((s) => [s.id, s]));
const bpOf = (id) => properties.find((p) => p.id === byId.get(id).boiling_point).value;

// ---------------------------------------------------------------- crude C-01, composition v1
const carbonWeight = (n) => Math.exp(-(((n - 24) / 12) ** 2)) + 0.3 + (n <= 10 ? 0.5 : 0);
const crudeV1 = new Map();
for (const id of lumpIds) {
  const sp = byId.get(id);
  const def = SERIES[sp.series];
  const norm = CARBONS.filter((n) => n >= def.from).reduce((a, n) => a + carbonWeight(n), 0);
  crudeV1.set(id, (def.share * carbonWeight(sp.carbon_number)) / norm);
}
crudeV1.set('thiophene', 0.004);
crudeV1.set('benzothiophene', 0.006);
crudeV1.set('dbt', 0.008);
crudeV1.set('dmdbt46', 0.004);

const sulfurOf = (comp) => [...comp].reduce((a, [id, w]) => a + w * byId.get(id).sulfur_mass_fraction, 0);
const normalize = (comp) => {
  const t = [...comp.values()].reduce((a, w) => a + w, 0);
  return new Map([...comp].map(([id, w]) => [id, w / t]));
};
// scale the sulfur species so the crude carries 1.20 wt% S, then normalize
{
  const target = 0.012;
  let k = 1;
  for (let i = 0; i < 60; i++) {
    const trial = normalize(new Map([...crudeV1].map(([id, w]) => [id, byId.get(id).sulfur_mass_fraction > 0 ? w * k : w])));
    k *= target / sulfurOf(trial);
  }
  for (const [id, w] of crudeV1) if (byId.get(id).sulfur_mass_fraction > 0) crudeV1.set(id, w * k);
}
const crude1 = normalize(crudeV1);

// ---------------------------------------------------------------- cut scheme and cut
const cutScheme = {
  id: 'cut-scheme-v1',
  version: 1,
  illustrative: true,
  cuts: [
    { fraction_type: 'naphtha', cut_start: null, cut_end: 180 },
    { fraction_type: 'diesel', cut_start: 180, cut_end: 370 },
    { fraction_type: 'atm_residue', cut_start: 370, cut_end: null },
  ],
};
const STREAM_OF_FRACTION = { naphtha: 'naphtha', diesel: 'diesel', atm_residue: 'atm-residue' };

function cut(crude) {
  const out = {};
  for (const c of cutScheme.cuts) {
    const members = [...crude].filter(([id]) => {
      const bp = bpOf(id);
      return (c.cut_start === null || bp >= c.cut_start) && (c.cut_end === null || bp < c.cut_end);
    });
    const y = members.reduce((a, [, w]) => a + w, 0);
    const comp = new Map(members.map(([id, w]) => [id, w / y]));
    out[STREAM_OF_FRACTION[c.fraction_type]] = { mass: 100 * y, comp, sulfur: sulfurOf(comp) };
  }
  return out;
}
const cut1 = cut(crude1);

// measured values: the lab's numbers, offsets picked by hand; diesel sulfur reads 18% above composition v1
const MEASURED = {
  crudeS: round(100 * sulfurOf(crude1) * 1.01, 2),
  naphthaY: round(cut1.naphtha.mass * 1.018, 1),
  dieselY: round(cut1.diesel.mass * 0.991, 1),
  residueY: round(cut1['atm-residue'].mass * 1.006, 1),
  naphthaS: round(100 * cut1.naphtha.sulfur * 1.04, 3),
  dieselS: round(100 * cut1.diesel.sulfur * 1.18, 2),
  residueS: round(100 * cut1['atm-residue'].sulfur * 0.97, 2),
};

// composition v2: scale the crude's sulfur species that boil in the diesel cut, renormalize
const DIESEL_CUT = cutScheme.cuts[1];
function correct(k) {
  return normalize(
    new Map(
      [...crude1].map(([id, w]) => {
        const bp = bpOf(id);
        const inDiesel = bp >= DIESEL_CUT.cut_start && bp < DIESEL_CUT.cut_end;
        return [id, inDiesel && byId.get(id).sulfur_mass_fraction > 0 ? w * k : w];
      }),
    ),
  );
}
let lo = 1, hi = 2;
for (let i = 0; i < 60; i++) {
  const mid = (lo + hi) / 2;
  if (100 * cut(correct(mid)).diesel.sulfur < MEASURED.dieselS) lo = mid;
  else hi = mid;
}
const CORRECTION_FACTOR = round(lo, 2);
const crude2 = correct(CORRECTION_FACTOR);
const cut2 = cut(crude2);
MEASURED.hdtS = null; // set after HDS v2

// ---------------------------------------------------------------- HDS
const reactionRules = [
  { id: 'hds-thiophene', version: 1, applies_to: 'T', products: [{ species: 'butane', nu: 1 }, { species: 'h2s', nu: 1 }], h2_nu: 4, conversion: 0.98, illustrative: true },
  { id: 'hds-bt', version: 1, applies_to: 'BT', products: [{ species: 'ethylbenzene', nu: 1 }, { species: 'h2s', nu: 1 }], h2_nu: 3, conversion: 0.95, illustrative: true },
  { id: 'hds-dbt', version: 1, applies_to: 'DBT', products: [{ species: 'biphenyl', nu: 1 }, { species: 'h2s', nu: 1 }], h2_nu: 2, conversion: 0.8, illustrative: true },
  { id: 'hds-46dmdbt', version: 1, applies_to: 'dmdbt46', products: [{ species: 'dmbp33', nu: 1 }, { species: 'h2s', nu: 1 }], h2_nu: 2, conversion: 0.45, illustrative: true },
];
const ruleFor = (sp) => reactionRules.find((r) => r.applies_to === sp.id) ?? reactionRules.find((r) => r.applies_to === sp.series);

// a lump's HDS product is a lump of its own: feed + nu H2 - H2S, boiling point carried over (approximate)
function productLumpFor(feed, rule) {
  const id = `${feed.id}-hds`;
  if (!byId.has(id)) {
    const c = parseFormula(feed.formula);
    const formula = formulaOf({ C: c.C, H: c.H + 2 * rule.h2_nu - 2, S: 0 });
    addSpecies(
      {
        id,
        kind: 'lump',
        label: `${feed.label} 脱硫产物`,
        formula,
        smiles: feed.representative_smiles,
        series: `${feed.series}-HDS`,
        carbon_number: feed.carbon_number,
        representative_smiles: feed.representative_smiles,
        approximate: true,
      },
      { value: bpOf(feed.id), origin: 'estimated', procedure: 'feed_lump_boiling_point' },
    );
    byId.set(id, species.at(-1));
  }
  return id;
}

function hds(diesel) {
  const out = new Map();
  const add = (id, kg) => out.set(id, (out.get(id) ?? 0) + kg);
  let h2 = 0, h2s = 0;
  const MH2 = byId.get('h2').molar_mass, MH2S = byId.get('h2s').molar_mass;
  for (const [id, w] of diesel.comp) {
    const sp = byId.get(id);
    const kg = w * diesel.mass;
    const rule = sp.sulfur_mass_fraction > 0 ? ruleFor(sp) : undefined;
    if (!rule) { add(id, kg); continue; }
    const r = (rule.conversion * kg) / sp.molar_mass; // kmol reacted
    add(id, kg - r * sp.molar_mass);
    const product = sp.kind === 'molecule' ? rule.products[0].species : productLumpFor(sp, rule);
    add(product, r * byId.get(product).molar_mass);
    h2 += rule.h2_nu * r * MH2;
    h2s += r * MH2S;
  }
  const mass = [...out.values()].reduce((a, v) => a + v, 0);
  const comp = new Map([...out].map(([id, kg]) => [id, kg / mass]));
  return { mass, comp, sulfur: sulfurOf(comp), h2, h2s };
}
const hds1 = hds(cut1.diesel);
const hds2 = hds(cut2.diesel);
MEASURED.hdtS = round(100 * hds2.sulfur * 1.06, 3);

// ---------------------------------------------------------------- objects per contract §2
const SAMPLE = 'C-01';
const CODE = 'fixture-035b607';
const runs = [
  { id: 'run-cut-v1', kind: 'cut', used: ['comp-crude-v1', 'cut-scheme-v1'], generated: ['comp-diesel-v1', 'naphtha', 'diesel', 'atm-residue'], started_at: '2026-11-02T09:00:00Z', agent: 'refinery_demo.calc', code_version: CODE },
  { id: 'run-hds-v1', kind: 'hds', used: ['comp-diesel-v1', 'hydrogen', 'hds-thiophene', 'hds-bt', 'hds-dbt', 'hds-46dmdbt'], generated: ['comp-treated-diesel-v1', 'treated-diesel', 'h2s'], started_at: '2026-11-02T09:05:00Z', agent: 'refinery_demo.calc', code_version: CODE },
  { id: 'run-cut-v2', kind: 'cut', used: ['comp-crude-v2', 'cut-scheme-v1'], generated: ['comp-diesel-v2', 'naphtha', 'diesel', 'atm-residue'], started_at: '2026-11-09T09:00:00Z', agent: 'refinery_demo.calc', code_version: CODE },
  { id: 'run-hds-v2', kind: 'hds', used: ['comp-diesel-v2', 'hydrogen', 'hds-thiophene', 'hds-bt', 'hds-dbt', 'hds-46dmdbt'], generated: ['comp-treated-diesel-v2', 'treated-diesel', 'h2s'], started_at: '2026-11-09T09:05:00Z', agent: 'refinery_demo.calc', code_version: CODE },
];

const streams = [
  { id: 'crude', label: '原油 C-01', fraction_type: 'crude', basis_mass_kg: 100 },
  { id: 'naphtha', label: '石脑油', fraction_type: 'naphtha', basis_mass_kg: round(cut2.naphtha.mass, 3), generated_by: 'run-cut-v2' },
  { id: 'diesel', label: '直馏柴油', fraction_type: 'diesel', basis_mass_kg: round(cut2.diesel.mass, 3), generated_by: 'run-cut-v2' },
  { id: 'atm-residue', label: '常压渣油', fraction_type: 'atm_residue', basis_mass_kg: round(cut2['atm-residue'].mass, 3), generated_by: 'run-cut-v2' },
  { id: 'hydrogen', label: '氢气', fraction_type: 'hydrogen', basis_mass_kg: round(hds2.h2, 4) },
  { id: 'treated-diesel', label: '精制柴油', fraction_type: 'treated_diesel', basis_mass_kg: round(hds2.mass, 3), generated_by: 'run-hds-v2' },
  { id: 'h2s', label: '硫化氢', fraction_type: 'h2s', basis_mass_kg: round(hds2.h2s, 4), generated_by: 'run-hds-v2' },
];
// rounding must not break the HDS balance: derive the treated diesel mass from the rounded others
streams.find((s) => s.id === 'treated-diesel').basis_mass_kg = round(
  streams.find((s) => s.id === 'diesel').basis_mass_kg + streams.find((s) => s.id === 'hydrogen').basis_mass_kg - streams.find((s) => s.id === 'h2s').basis_mass_kg,
  4,
);

const entries = (comp) =>
  [...comp].filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1]).map(([sp, w]) => ({ species: sp, mass_fraction: round(w, 8) }));
const compositions = [
  { id: 'comp-crude-v1', stream: 'crude', version: 1, is_current: false, entries: entries(crude1) },
  { id: 'comp-crude-v2', stream: 'crude', version: 2, is_current: true, was_revision_of: 'comp-crude-v1', entries: entries(crude2) },
  { id: 'comp-diesel-v1', stream: 'diesel', version: 1, is_current: false, generated_by: 'run-cut-v1', entries: entries(cut1.diesel.comp) },
  { id: 'comp-diesel-v2', stream: 'diesel', version: 2, is_current: true, generated_by: 'run-cut-v2', entries: entries(cut2.diesel.comp) },
  { id: 'comp-treated-diesel-v1', stream: 'treated-diesel', version: 1, is_current: false, generated_by: 'run-hds-v1', entries: entries(hds1.comp) },
  { id: 'comp-treated-diesel-v2', stream: 'treated-diesel', version: 2, is_current: true, generated_by: 'run-hds-v2', entries: entries(hds2.comp) },
];
// mass fractions were rounded to 1e-8: push the residue into the largest entry so each sums to 1 within 1e-9
for (const c of compositions) {
  const sum = c.entries.reduce((a, e) => a + e.mass_fraction, 0);
  c.entries[0].mass_fraction = round(c.entries[0].mass_fraction + (1 - sum), 8);
}

const meas = (id, subject, property, value, procedure, date) =>
  properties.push({ id, subject, property, value, unit: 'PERCENT', origin: 'measured', procedure, lab: 'lab-A', date });
const calc = (id, subject, property, value, run) =>
  properties.push({ id, subject, property, value: round(value, 4), unit: 'PERCENT', origin: 'calculated', run });

meas('obs-crude-S-meas', 'crude', 'sulfur_content', MEASURED.crudeS, 'gbt-17040-2019', '2026-10-28');
meas('obs-crude-S-meas-2008', 'crude', 'sulfur_content', round(MEASURED.crudeS * 1.03, 2), 'gbt-17040-2008', '2019-05-14');
meas('obs-naphtha-Y-meas', 'naphtha', 'yield', MEASURED.naphthaY, 'gbt-17280-2017', '2026-10-29');
meas('obs-diesel-Y-meas', 'diesel', 'yield', MEASURED.dieselY, 'gbt-17280-2017', '2026-10-29');
meas('obs-atm-residue-Y-meas', 'atm-residue', 'yield', MEASURED.residueY, 'gbt-17280-2017', '2026-10-29');
meas('obs-naphtha-S-meas', 'naphtha', 'sulfur_content', MEASURED.naphthaS, 'gbt-17040-2019', '2026-10-30');
meas('obs-diesel-S-meas', 'diesel', 'sulfur_content', MEASURED.dieselS, 'gbt-17040-2019', '2026-10-30');
meas('obs-atm-residue-S-meas', 'atm-residue', 'sulfur_content', MEASURED.residueS, 'gbt-17040-2019', '2026-10-30');
meas('obs-treated-diesel-S-meas', 'treated-diesel', 'sulfur_content', MEASURED.hdtS, 'gbt-17040-2019', '2026-11-12');

for (const [v, c, h] of [[1, cut1, hds1], [2, cut2, hds2]]) {
  for (const sid of ['naphtha', 'diesel', 'atm-residue']) {
    calc(`obs-${sid}-Y-calc-v${v}`, sid, 'yield', c[sid].mass, `run-cut-v${v}`);
    calc(`obs-${sid}-S-calc-v${v}`, sid, 'sulfur_content', 100 * c[sid].sulfur, `run-cut-v${v}`);
  }
  calc(`obs-treated-diesel-Y-calc-v${v}`, 'treated-diesel', 'yield', h.mass, `run-hds-v${v}`);
  calc(`obs-treated-diesel-S-calc-v${v}`, 'treated-diesel', 'sulfur_content', 100 * h.sulfur, `run-hds-v${v}`);
  calc(`obs-hydrogen-Y-calc-v${v}`, 'hydrogen', 'yield', h.h2, `run-hds-v${v}`);
  calc(`obs-h2s-Y-calc-v${v}`, 'h2s', 'yield', h.h2s, `run-hds-v${v}`);
}

const units = [
  { id: 'cdu', unit_type: 'CDU', inlets: ['crude'], outlets: ['naphtha', 'diesel', 'atm-residue'] },
  { id: 'hds', unit_type: 'HDS', inlets: ['diesel', 'hydrogen'], outlets: ['treated-diesel', 'h2s'] },
];

const methodEditions = [
  { id: 'gbt-17040-2019', label: 'GB/T 17040-2019', status: 'current', supersedes: 'gbt-17040-2008', source: '全国标准信息公共服务平台' },
  { id: 'gbt-17040-2008', label: 'GB/T 17040-2008', status: 'superseded', source: '全国标准信息公共服务平台' },
  { id: 'gbt-17280-2017', label: 'GB/T 17280-2017', status: 'current', supersedes: 'gbt-17280-2009', source: 'ndls.org.cn' },
  { id: 'gbt-17280-2009', label: 'GB/T 17280-2009', status: 'superseded', supersedes: 'gbt-17280-1998', source: 'chinesestandard.net' },
  { id: 'gbt-17280-1998', label: 'GB/T 17280-1998', status: 'withdrawn', source: 'ndls.org.cn' },
  { id: 'astm-d2892-24', label: 'ASTM D2892-24', status: 'current', source: 'ndls.org.cn' },
];

// lineage: every edge points from the derived thing to what it came from
const lineage = [];
const edge = (from, predicate, to) => lineage.push({ from, predicate, to });
for (const p of properties) {
  if (p.origin === 'calculated') edge(p.id, 'prov:wasInformedBy', p.run);
  if (p.origin === 'measured') edge(p.id, 'sosa:usedProcedure', p.procedure);
}
for (const r of runs) for (const u of r.used) edge(r.id, 'prov:used', u);
for (const c of compositions) {
  if (c.generated_by) edge(c.id, 'prov:wasGeneratedBy', c.generated_by);
  if (c.was_revision_of) edge(c.id, 'prov:wasRevisionOf', c.was_revision_of);
  edge(c.id, 'rfd:of_stream', c.stream);
}
for (const s of streams) if (s.generated_by) edge(s.id, 'prov:wasGeneratedBy', s.generated_by);
edge('crude', 'rfd:from_sample', SAMPLE);

const scenario = {
  meta: {
    synthetic: true,
    seed: 20261213,
    code_version: CODE,
    generated_at: '2026-12-13T00:00:00Z',
    disclaimers: ['合成数据，不代表任何真实原油', '切割点、转化率都是示意参数', '不含反应动力学和严格分离模拟', '理想切割：按正常沸点整份分配'],
  },
  species,
  streams,
  compositions,
  properties,
  runs,
  units,
  cut_schemes: [cutScheme],
  reaction_rules: reactionRules,
  method_editions: methodEditions,
  lineage,
};

// ---------------------------------------------------------------- validation (precomputed, as pySHACL would report it)
const rules = [
  ['R1', '性质和单位对得上', 'Violation'],
  ['R2', '组成的质量分数之和为 1', 'Violation'],
  ['R3', '装置进出质量平衡', 'Violation'],
  ['R4', '切割方案的区间不重叠', 'Violation'],
  ['R5', '实测用的方法版本已被代替', 'Warning'],
  ['R6', '计算值与实测值偏差超过阈值', 'Warning'],
  ['R7', '计算值必须指向计算运行', 'Violation'],
  ['R8', '实测值必须写方法版本', 'Violation'],
].map(([id, title, severity]) => ({ id, title, severity }));
const baseline = { rule: 'R5', severity: 'Warning', focus: 'obs-crude-S-meas-2008', message: '方法版本 gbt-17040-2008 已被 gbt-17040-2019 代替' };
const dieselV2S = properties.find((p) => p.id === 'obs-diesel-S-calc-v2').value;
const badDieselS = round(dieselV2S * 1.2, 2);
const bad = {
  R1: { severity: 'Violation', focus: 'obs-diesel-S-meas', message: 'sulfur_content 的单位是 unit:DEG_C，应为 unit:PERCENT' },
  R2: { severity: 'Violation', focus: 'comp-diesel-v2', message: '质量分数之和为 1.03，应为 1' },
  R3: { severity: 'Violation', focus: 'hds', message: `进 ${round(streams[2].basis_mass_kg + streams[4].basis_mass_kg, 3)} kg，出 ${round(streams[5].basis_mass_kg, 3)} kg，相对误差超过 0.1%` },
  R4: { severity: 'Violation', focus: 'cut-scheme-v1', message: '柴油段 [170, 370) 与石脑油段 [-, 180) 重叠' },
  R5: { severity: 'Warning', focus: 'obs-naphtha-Y-meas-2009', message: '方法版本 gbt-17280-2009 已被 gbt-17280-2017 代替' },
  R6: { severity: 'Warning', focus: 'obs-diesel-S-calc-v2', message: `计算值 ${round(dieselV2S, 2)} 与实测值 ${badDieselS} 偏差 ${round((100 * Math.abs(dieselV2S - badDieselS)) / badDieselS, 1)}%，超过阈值 10%` },
  R7: { severity: 'Violation', focus: 'obs-treated-diesel-S-calc-v2', message: '计算值没有 prov:wasInformedBy 指向计算运行' },
  R8: { severity: 'Violation', focus: 'obs-diesel-S-meas', message: '实测值缺少 sosa:usedProcedure' },
};
const datasets = [
  { id: 'good', label: '好数据', results: [baseline] },
  ...Object.entries(bad).map(([rule, r]) => ({
    id: `bad-${rule}`,
    label: `坏数据 ${rule}`,
    results: rule === 'R5' ? [baseline, { rule, ...r }] : [{ rule, ...r }, baseline],
  })),
];
const validation = {
  rules,
  datasets,
  matrix: Object.fromEntries(datasets.map((d) => [d.id, [...new Set(d.results.map((r) => r.rule))].sort()])),
};

// ---------------------------------------------------------------- queries (text kept as in queries/cqN.rq)
const P = {
  rfd: `PREFIX rfd:  <${NS}>`,
  sosa: 'PREFIX sosa: <http://www.w3.org/ns/sosa/>',
  prov: 'PREFIX prov: <http://www.w3.org/ns/prov#>',
  qudt: 'PREFIX qudt: <http://qudt.org/schema/qudt/>',
};
const queries = [
  {
    id: 'cq1',
    title: 'CQ1 柴油硫含量的出处',
    question: '柴油馏分硫含量是多少？是实测还是计算？计算用了哪版组成、哪版规则？',
    sparql: `${P.rfd}
${P.sosa}
${P.prov}
${P.qudt}
SELECT ?origin ?value ?unit ?procedure ?run ?composition WHERE {
  ?obs sosa:hasFeatureOfInterest rfd:diesel ;
       sosa:observedProperty rfd:sulfur_content ;
       rfd:origin ?origin ;
       sosa:hasSimpleResult ?value ;
       qudt:unit ?unit .
  OPTIONAL { ?obs sosa:usedProcedure ?procedure }
  OPTIONAL { ?obs prov:wasInformedBy ?run .
             ?run prov:used ?composition .
             ?composition a rfd:Composition }
}
ORDER BY ?origin ?run`,
  },
  {
    id: 'cq2',
    title: 'CQ2 柴油里的硫来自哪些组分',
    question: '柴油馏分里哪几个组分贡献了大部分硫？',
    sparql: `${P.rfd}
SELECT ?species ?share WHERE {
  { SELECT (SUM(?w0 * ?s0) AS ?total) WHERE {
      rfd:comp-diesel-v2 rfd:entry ?e0 .
      ?e0 rfd:species ?sp0 ; rfd:mass_fraction ?w0 .
      ?sp0 rfd:sulfur_mass_fraction ?s0 } }
  rfd:comp-diesel-v2 rfd:entry ?e .
  ?e rfd:species ?species ; rfd:mass_fraction ?w .
  ?species rfd:sulfur_mass_fraction ?s .
  FILTER (?s > 0)
  BIND (?w * ?s / ?total AS ?share)
} ORDER BY DESC(?share)`,
  },
  {
    id: 'cq3',
    title: 'CQ3 加氢脱掉的硫来自哪些组分',
    question: '加氢后硫降了多少，降低来自哪些组分的转化？',
    sparql: `${P.rfd}
SELECT ?species ?s_before_kg ?s_after_kg ?removed_kg WHERE {
  rfd:diesel rfd:basis_mass_kg ?md .
  rfd:treated-diesel rfd:basis_mass_kg ?mt .
  rfd:comp-diesel-v2 rfd:entry ?e .
  ?e rfd:species ?species ; rfd:mass_fraction ?w .
  ?species rfd:sulfur_mass_fraction ?s .
  FILTER (?s > 0)
  OPTIONAL { rfd:comp-treated-diesel-v2 rfd:entry ?e2 .
             ?e2 rfd:species ?species ; rfd:mass_fraction ?w2 }
  BIND (?w * ?md * ?s AS ?s_before_kg)
  BIND (COALESCE(?w2, 0) * ?mt * ?s AS ?s_after_kg)
  BIND (?s_before_kg - ?s_after_kg AS ?removed_kg)
} ORDER BY DESC(?removed_kg)`,
  },
  {
    id: 'cq4',
    title: 'CQ4 计算与实测偏差超阈值',
    question: '哪些馏分的计算值和实测值偏差超过阈值？（含已被新版组成校正的）',
    sparql: `${P.rfd}
${P.sosa}
${P.prov}
SELECT ?calc ?stream ?property ?calculated ?measured ?rel_dev ?tolerance ?run WHERE {
  ?calc rfd:origin "calculated" ;
        sosa:hasFeatureOfInterest ?stream ;
        sosa:observedProperty ?property ;
        sosa:hasSimpleResult ?calculated ;
        prov:wasInformedBy ?run .
  ?meas rfd:origin "measured" ;
        sosa:hasFeatureOfInterest ?stream ;
        sosa:observedProperty ?property ;
        sosa:hasSimpleResult ?measured .
  ?property rfd:comparison_tolerance ?tolerance .
  FILTER NOT EXISTS { ?meas sosa:usedProcedure ?old . ?newer rfd:supersedes ?old }
  BIND (ABS(?calculated - ?measured) / ?measured AS ?rel_dev)
  FILTER (?rel_dev > ?tolerance)
} ORDER BY DESC(?rel_dev)`,
  },
  {
    id: 'cq5',
    title: 'CQ5 装置物料平衡',
    question: '哪个装置的物料不平衡？',
    sparql: `${P.rfd}
SELECT ?unit ?in_kg ?out_kg ?rel_imbalance WHERE {
  { SELECT ?unit (SUM(?mi) AS ?in_kg) WHERE {
      ?unit rfd:inlet ?si . ?si rfd:basis_mass_kg ?mi } GROUP BY ?unit }
  { SELECT ?unit (SUM(?mo) AS ?out_kg) WHERE {
      ?unit rfd:outlet ?so . ?so rfd:basis_mass_kg ?mo } GROUP BY ?unit }
  BIND (ABS(?in_kg - ?out_kg) / ?in_kg AS ?rel_imbalance)
} ORDER BY DESC(?rel_imbalance)`,
  },
  {
    id: 'cq6',
    title: 'CQ6 用了已被代替的方法版本',
    question: '哪些实测值用了已被代替的方法版本？现行的是哪一版？',
    sparql: `${P.rfd}
${P.sosa}
SELECT ?obs ?edition ?current WHERE {
  ?obs sosa:usedProcedure ?edition .
  ?current rfd:supersedes+ ?edition .
  FILTER NOT EXISTS { ?newer rfd:supersedes ?current }
}`,
  },
  {
    id: 'cq7',
    title: 'CQ7 精制柴油硫含量追到样品',
    question: '某个产品性质值能追到哪个样品、哪个实验室、哪次计算？',
    sparql: `${P.rfd}
${P.prov}
SELECT DISTINCT ?node WHERE {
  rfd:obs-treated-diesel-S-calc-v2
    (prov:wasInformedBy|prov:used|prov:wasGeneratedBy|prov:wasRevisionOf|rfd:of_stream|rfd:from_sample)+ ?node .
}`,
  },
];

// ---------------------------------------------------------------- TriG per contract §3
const iri = (id) => `<${NS}${id}>`;
const lit = (v) => {
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'number') return Number.isInteger(v) ? `"${v}"^^xsd:double` : v.toExponential();
  return JSON.stringify(v);
};
const dbl = (v) => (Number.isInteger(v) ? `"${v}"^^xsd:double` : v.toExponential());
const graphs = { instances: [], vocab: [], schema: [], dataset: [] };
const t = (g, s, ...po) => graphs[g].push(`  ${s}\n    ${po.join(' ;\n    ')} .`);

for (const sp of species) {
  t('instances', iri(sp.id),
    `a ${sp.kind === 'lump' ? 'rfd:MolecularLump' : 'rfd:DefinedMolecule'}`,
    `rdfs:label ${JSON.stringify(sp.label)}@zh`,
    `rfd:formula ${lit(sp.formula)}`,
    `rfd:molar_mass ${dbl(sp.molar_mass)}`,
    `rfd:sulfur_mass_fraction ${dbl(sp.sulfur_mass_fraction)}`,
    `rfd:smiles ${lit(sp.smiles)}`,
    `rfd:approximate ${sp.approximate}`,
    `rfd:boiling_point ${iri(sp.boiling_point)}`,
    ...(sp.series ? [`rfd:series ${iri(`series/${sp.series}`)}`, `rfd:carbon_number ${sp.carbon_number}`] : []),
    ...(sp.representative_smiles ? [`rfd:representative_smiles ${lit(sp.representative_smiles)}`] : []));
}
t('instances', iri(SAMPLE), 'a rfd:CrudeSample', 'rdfs:label "合成原油样品 C-01"@zh', 'rfd:lab "lab-A"', 'rfd:received_on "2026-10-27"^^xsd:date');
for (const s of streams) {
  t('instances', iri(s.id), 'a rfd:Stream', `rdfs:label ${JSON.stringify(s.label)}@zh`, `rfd:fraction_type ${lit(s.fraction_type)}`, `rfd:basis_mass_kg ${dbl(s.basis_mass_kg)}`,
    ...(s.generated_by ? [`prov:wasGeneratedBy ${iri(s.generated_by)}`] : []),
    ...(s.fraction_type === 'crude' ? [`rfd:from_sample ${iri(SAMPLE)}`] : []));
}
for (const c of compositions) {
  t('instances', iri(c.id), 'a rfd:Composition', `rfd:of_stream ${iri(c.stream)}`, `rfd:version ${c.version}`, `rfd:is_current ${c.is_current}`,
    ...(c.was_revision_of ? [`prov:wasRevisionOf ${iri(c.was_revision_of)}`] : []),
    ...(c.generated_by ? [`prov:wasGeneratedBy ${iri(c.generated_by)}`] : []),
    `rfd:entry ${c.entries.map((_, i) => iri(`${c.id}-e${i + 1}`)).join(', ')}`);
  c.entries.forEach((e, i) => t('instances', iri(`${c.id}-e${i + 1}`), `rfd:species ${iri(e.species)}`, `rfd:mass_fraction ${dbl(e.mass_fraction)}`));
}
for (const p of properties) {
  t('instances', iri(p.id), 'a sosa:Observation', `sosa:hasFeatureOfInterest ${iri(p.subject)}`, `sosa:observedProperty ${iri(p.property)}`,
    `sosa:hasSimpleResult ${dbl(p.value)}`, `qudt:unit unit:${p.unit}`, `rfd:origin ${lit(p.origin)}`,
    ...(p.procedure ? [`sosa:usedProcedure ${iri(p.procedure.replace(':', '/'))}`] : []),
    ...(p.run ? [`prov:wasInformedBy ${iri(p.run)}`] : []),
    ...(p.lab ? [`rfd:lab ${lit(p.lab)}`] : []),
    ...(p.date ? [`rfd:date "${p.date}"^^xsd:date`] : []));
}
for (const r of runs) {
  t('instances', iri(r.id), 'a prov:Activity, rfd:CalculationRun', `rfd:kind ${lit(r.kind)}`, `prov:used ${r.used.map(iri).join(', ')}`,
    `prov:startedAtTime "${r.started_at}"^^xsd:dateTime`, `prov:wasAssociatedWith ${iri(`agent/${r.agent}`)}`, `rfd:code_version ${lit(r.code_version)}`);
}
for (const u of units) {
  t('instances', iri(u.id), 'a rfd:ProcessUnit', `rfd:unit_type ${lit(u.unit_type)}`, `rfd:inlet ${u.inlets.map(iri).join(', ')}`, `rfd:outlet ${u.outlets.map(iri).join(', ')}`);
}
t('instances', iri(cutScheme.id), 'a rfd:CutScheme', `rfd:version ${cutScheme.version}`, 'rfd:illustrative true', `rfd:cut ${cutScheme.cuts.map((_, i) => iri(`${cutScheme.id}-c${i + 1}`)).join(', ')}`);
cutScheme.cuts.forEach((c, i) => t('instances', iri(`${cutScheme.id}-c${i + 1}`), `rfd:fraction_type ${lit(c.fraction_type)}`,
  ...(c.cut_start === null ? [] : [`rfd:cut_start ${dbl(c.cut_start)}`]), ...(c.cut_end === null ? [] : [`rfd:cut_end ${dbl(c.cut_end)}`])));
for (const r of reactionRules) {
  const target = byId.has(r.applies_to) ? iri(r.applies_to) : iri(`series/${r.applies_to}`);
  t('instances', iri(r.id), 'a rfd:ReactionRule', `rfd:version ${r.version}`, `rfd:applies_to ${target}`, `rfd:h2_nu ${dbl(r.h2_nu)}`,
    `rfd:conversion ${dbl(r.conversion)}`, 'rfd:illustrative true', `rfd:product ${r.products.map((_, i) => iri(`${r.id}-p${i + 1}`)).join(', ')}`);
  r.products.forEach((p, i) => t('instances', iri(`${r.id}-p${i + 1}`), `rfd:species ${iri(p.species)}`, `rfd:nu ${dbl(p.nu)}`));
}
for (const m of methodEditions) {
  t('instances', iri(m.id), 'a rfd:MethodEdition', `rdfs:label ${lit(m.label)}`, `rfd:status ${lit(m.status)}`, `rfd:source ${lit(m.source)}`,
    ...(m.supersedes ? [`rfd:supersedes ${iri(m.supersedes)}`] : []));
}
t('instances', iri('sulfur_content'), 'a sosa:ObservableProperty', 'rdfs:label "硫含量"@zh', 'rfd:comparison_tolerance 1.0e-1');
t('instances', iri('yield'), 'a sosa:ObservableProperty', 'rdfs:label "收率"@zh', 'rfd:comparison_tolerance 5.0e-2');
t('instances', iri('normal_boiling_point'), 'a sosa:ObservableProperty', 'rdfs:label "正常沸点"@zh');

t('vocab', iri('scheme/homologous-series'), 'a skos:ConceptScheme', 'skos:prefLabel "同系物"@zh');
for (const [code, def] of Object.entries(SERIES)) {
  t('vocab', iri(`series/${code}`), 'a skos:Concept', `skos:prefLabel ${JSON.stringify(def.label)}@zh`, `skos:notation ${lit(code)}`, `skos:inScheme ${iri('scheme/homologous-series')}`);
}
for (const [cls, parent] of [['DefinedMolecule', 'Species'], ['MolecularLump', 'Species'], ['Species', null], ['Stream', null], ['Composition', null], ['ProcessUnit', null], ['CalculationRun', 'prov:Activity'], ['CutScheme', null], ['ReactionRule', null], ['MethodEdition', null], ['CrudeSample', null]]) {
  t('schema', `rfd:${cls}`, 'a owl:Class', ...(parent ? [`rdfs:subClassOf ${parent.includes(':') ? parent : `rfd:${parent}`}`] : []));
}
t('dataset', iri('dataset/C-01'), 'a dcat:Dataset', 'dct:title "合成原油 C-01 演示数据集"@zh', 'dct:description "合成数据，不代表任何真实原油。切割点、转化率均为示意参数。"@zh', 'rfd:synthetic true');

const trig = [
  `@prefix rfd:  <${NS}> .`,
  '@prefix prov: <http://www.w3.org/ns/prov#> .',
  '@prefix sosa: <http://www.w3.org/ns/sosa/> .',
  '@prefix qudt: <http://qudt.org/schema/qudt/> .',
  '@prefix unit: <http://qudt.org/vocab/unit/> .',
  '@prefix skos: <http://www.w3.org/2004/02/skos/core#> .',
  '@prefix dcat: <http://www.w3.org/ns/dcat#> .',
  '@prefix dct:  <http://purl.org/dc/terms/> .',
  '@prefix owl:  <http://www.w3.org/2002/07/owl#> .',
  '@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .',
  '@prefix xsd:  <http://www.w3.org/2001/XMLSchema#> .',
  '',
  ...Object.entries(graphs).flatMap(([g, lines]) => [`<${NS}graph/${g}> {`, ...lines, '}', '']),
].join('\n');

// ---------------------------------------------------------------- self-check: every query answers on the fixture store
const store = new oxigraph.Store();
store.load(trig, { format: 'application/trig' });
for (const q of queries) {
  const rows = store.query(q.sparql, { use_default_graph_as_union: true });
  if (!Array.isArray(rows) || rows.length === 0) throw new Error(`${q.id} returned no rows`);
  console.log(`${q.id}: ${rows.length} rows`);
}
const pct = (x) => round(100 * x, 3);
console.log(`crude S v1 ${pct(sulfurOf(crude1))}%  diesel S v1 ${pct(cut1.diesel.sulfur)}% v2 ${pct(cut2.diesel.sulfur)}% measured ${MEASURED.dieselS}%  k=${CORRECTION_FACTOR}`);
console.log(`yields v2: naphtha ${round(cut2.naphtha.mass, 2)} diesel ${round(cut2.diesel.mass, 2)} residue ${round(cut2['atm-residue'].mass, 2)}  treated S v2 ${pct(hds2.sulfur)}%  H2 ${round(hds2.h2, 3)} kg  H2S ${round(hds2.h2s, 3)} kg`);
console.log(`${species.length} species, ${properties.length} property values, ${lineage.length} lineage edges, ${store.size} quads`);

const json = (v) => JSON.stringify(v, null, 2) + '\n';
writeFileSync(join(OUT, 'scenario.json'), json(scenario));
writeFileSync(join(OUT, 'validation.json'), json(validation));
writeFileSync(join(OUT, 'queries.json'), json(queries));
writeFileSync(join(OUT, 'store.trig'), trig);
