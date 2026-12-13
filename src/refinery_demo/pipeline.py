"""Build the whole scenario: library -> crude v1 -> cut -> HDS -> blend -> measurements -> correction -> v2 reruns."""

from __future__ import annotations

from .calc import RunContext, blend, calc_obs_id, comp_id, correct, cut, hds
from .config import Config
from .crude import synthetic_measurements, crude_composition_v1
from .model import (CalculationRun, Composition, CrudeSample, Meta, ProcessUnit, Scenario,
                    Stream)
from .species import build_library

DISCLAIMERS = (
    "合成数据：原油组成和实测值都由固定种子的脚本生成，低硫调和组分的组成直接写在配置里，不代表任何真实原油、油品或真实化验单。",
    "示意参数：切割点、加氢转化率、调和组分配入量、对照阈值都是示意值，不代表真实装置或方法再现性。",
    "不含反应动力学和严格精馏：切割按正常沸点理想分配，加氢只用示意转化规则，调和按质量混合。",
    "集总的物性取自代表分子，标为近似；查不到的沸点按同系列插值或沿用原料值，标为估算。",
)

STREAM_LABELS = {
    "crude": "原油 C-01",
    "naphtha": "石脑油",
    "diesel": "直馏柴油",
    "atm_residue": "常压渣油",
    "treated_diesel": "精制柴油",
    "hydrogen": "氢气",
    "h2s": "硫化氢",
    "blendstock": "低硫调和组分",
    "blended_diesel": "调和柴油",
}


def build_scenario(cfg: Config, code_version: str, refresh_cache: bool = False) -> Scenario:
    sc = Scenario(meta=Meta(seed=cfg.seed, code_version=code_version, generated_at=cfg.generated_at,
                            namespace=cfg.namespace, agent=cfg.agent, disclaimers=DISCLAIMERS))
    s = cfg.sample
    sc.add(CrudeSample(id=s["id"], label=s["label"], received_on=s["received_on"], lab=s["lab"],
                       analyst=s["analyst"]))
    sc.add(*cfg.method_editions, *cfg.properties, cfg.cut_scheme, *cfg.reaction_rules)

    lib = build_library(refresh_cache)
    sc.add(*lib.species.values(), *lib.boiling_points.values(), *lib.data_sources.values())
    tb = {sid: pv.value for sid, pv in lib.boiling_points.items()}

    def ctx(run_id: str, version: int) -> RunContext:
        return RunContext(version=version, started_at=cfg.run_started_at[run_id], agent=cfg.agent,
                          code_version=code_version)

    def record(result: tuple[list[object], CalculationRun]) -> None:
        objects, run = result
        sc.add(*objects, run)

    # The blendstock comes from outside the crude: one composition, from the config, made by no run.
    unknown = [e.species for e in cfg.blendstock.entries if e.species not in lib.species]
    if unknown:
        raise ValueError(f"blendstock species not in the library: {unknown}")
    blendstock = Composition(id=comp_id("blendstock", 1), stream="blendstock", version=1,
                             entries=cfg.blendstock.entries, basis_mass_kg=cfg.blendstock.basis_mass_kg)
    sc.add(blendstock)

    def run_chain(crude: Composition, version: int) -> None:
        record(cut(crude, cfg.cut_scheme, lib.species, tb, ctx(f"run-cut-v{version}", version)))
        diesel = sc.compositions[comp_id("diesel", version)]
        record(hds(diesel, cfg.reaction_rules, lib.species, lib.product_of, cfg.basis_mass_kg,
                   ctx(f"run-hds-v{version}", version)))
        treated = sc.compositions[comp_id("treated_diesel", version)]
        record(blend((treated, blendstock), lib.species, ctx(f"run-blend-v{version}", version)))

    crude_v1 = crude_composition_v1(cfg, lib)
    sc.add(crude_v1)
    run_chain(crude_v1, 1)

    calc_v1 = {(pv.subject, pv.property): pv.value for pv in sc.properties.values()
               if pv.origin == "calculated" and pv.run == "run-cut-v1"}
    crude_sulfur = 100.0 * sum(e.mass_fraction * lib.species[e.species].sulfur_mass_fraction
                               for e in crude_v1.entries)
    sc.add(*synthetic_measurements(cfg, calc_v1, crude_sulfur))

    record(correct(crude_v1, cfg.cut_scheme, lib.species, tb, sc.properties["obs-diesel-S-meas"],
                   sc.properties[calc_obs_id("diesel", "S", 1)], ctx("run-correct-v2", 2)))
    run_chain(sc.compositions["comp-crude-v2"], 2)

    # Streams carry the state of their current composition version.
    for stream, label in STREAM_LABELS.items():
        comp = sc.current_composition(stream)
        feed = stream == "crude"
        sc.add(Stream(id=stream, label=label, fraction_type=stream, basis_mass_kg=comp.basis_mass_kg,
                      generated_by=None if feed else comp.generated_by, from_sample=s["id"] if feed else None))
    sc.add(ProcessUnit(id="cdu", unit_type="CDU", inlets=("crude",), outlets=("naphtha", "diesel", "atm_residue")),
           ProcessUnit(id="hds", unit_type="HDS", inlets=("diesel", "hydrogen"), outlets=("treated_diesel", "h2s")),
           ProcessUnit(id="blender", unit_type="BLENDER", inlets=("treated_diesel", "blendstock"),
                       outlets=("blended_diesel",)))
    return sc
