import {
    CORE_BY_ID,
    DEFAULT_TANK_LEVEL,
    MAX_MOUNTED_WEAPONS,
    WEAPONS,
    WEAPON_BY_ID,
    angularDistanceDeg,
    buyTalent,
    computeWeaponStats,
    firePoints,
    functionPlaces,
    isFunctionPiece,
    loadoutFP,
    loadoutRecoil,
    normalizeSignedAngleDeg,
    normalizeUnsignedAngleDeg,
    talentEffects,
    talentPointsAtLevel,
    tankModel,
    validateLoadout,
    weaponRarityFP,
    type BarrelStack,
    type CoreId,
    type LoadoutWeapon,
    type Rarity,
    type TankModel,
    type WeaponDef,
    type WeaponId,
} from "../../../shared/src";
import {
    safeWeaponAffinity,
    summarizeLoadoutElements,
    type Affinity,
    type Element,
    type Reaction,
} from "../elements/catalog";
import { clampAimToMount } from "./editorModel";

export type RecommendSource = "owned" | "blueprint";
export type RecommendStyle = "auto" | "elemental" | "physical" | "hybrid";
export type RecommendElementFocus = "any" | "amp" | "quicken" | "bloom" | "crowd";
export type RecommendBudgetMode = "safe" | "overload" | "custom";
export type RecommendPosture = "focus" | "allAround" | "skirmish";
export type RecommendRoleKey = "maxDps" | "synergy" | "balanced";

export interface RecommendInput {
    readonly core: CoreId;
    readonly level: number;
    readonly storyPoints?: number;
    readonly currentTalents: readonly string[];
    readonly source: RecommendSource;
    readonly ownedBarrels: readonly BarrelStack[];
    readonly blueprintRarity: Rarity;
    readonly style: RecommendStyle;
    readonly elementFocus: RecommendElementFocus;
    readonly budgetMode: RecommendBudgetMode;
    readonly customFp: number;
    readonly posture: RecommendPosture;
    readonly staggerDelay: boolean;
}

export interface RecommendedBuild {
    readonly roleKey: RecommendRoleKey;
    readonly core: CoreId;
    readonly weapons: LoadoutWeapon[];
    readonly talents: string[];
    readonly effectiveDps: number;
    readonly rawDps: number;
    readonly usedFp: number;
    readonly fpCap: number;
    readonly fpLimit: number;
    readonly lockedHealthPct: number;
    readonly needsTalentForFp: boolean;
    readonly reactions: readonly Reaction[];
    readonly model: TankModel | null;
    readonly recoilSpeed: number;
    readonly wireInfusedCount: number;
}

interface PoolItem {
    readonly key: string;
    readonly kind: WeaponId;
    readonly rarity: Rarity;
    readonly count: number;
    readonly def: WeaponDef;
    readonly fp: number;
    readonly footprint: number;
    readonly isFunc: boolean;
    readonly affinity: Affinity;
    readonly baseDps: number;
    readonly shotDamage: number;
    readonly appRate: number;
    readonly range: number;
    readonly recoil: number;
}

const LONG_RANGE_CORES: ReadonlySet<CoreId> = new Set(["crisis", "bagliore", "lynx", "pathfinder"]);
const BRAWLER_CORES: ReadonlySet<CoreId> = new Set(["tick", "phantom", "shell", "ammit"]);
const SUMMON_CORES: ReadonlySet<CoreId> = new Set(["mars", "mender", "typhon"]);

export function maxReachableOverloadExtra(level: number, storyPoints = 0): number {
    const pts = talentPointsAtLevel(level, storyPoints);
    if (pts >= 12) return 50;
    if (pts >= 7) return 30;
    if (pts >= 3) return 15;
    return 0;
}

export function computeRecommendFpBounds(core: CoreId, level: number, storyPoints = 0, currentTalents: readonly string[] = []) {
    const baseCap = firePoints(CORE_BY_ID[core], level, [], 0).fpCap;
    const currentLimit = firePoints(CORE_BY_ID[core], level, currentTalents, 0).fpLimit;
    const maxExtra = maxReachableOverloadExtra(level, storyPoints);
    const maxOverloadLimit = Math.floor(baseCap * (100 + maxExtra) / 100);
    return { baseCap, currentLimit, maxOverloadLimit };
}

/** Build a validated, point-optimal talent list tailored to the chosen weapons, core, and FP requirement. */
export function recommendTalentsForWeapons(
    core: CoreId,
    level: number,
    storyPoints: number,
    weapons: readonly LoadoutWeapon[]
): string[] {
    const baseCap = firePoints(CORE_BY_ID[core], level, [], 0).fpCap;
    const usedFp = loadoutFP(weapons);
    const funcsUsed = weapons.filter((w) => isFunctionPiece(w.kind)).length;
    const baseFuncCap = functionPlaces(level, []);

    const mandatory: string[] = [];
    if (funcsUsed > baseFuncCap) {
        mandatory.push("expansion");
    }
    if (usedFp > baseCap && baseCap > 0) {
        const pctNeeded = ((usedFp - baseCap) / baseCap) * 100;
        if (pctNeeded > 30) mandatory.push("overload.3");
        else if (pctNeeded > 15) mandatory.push("overload.2");
        else mandatory.push("overload.1");
    }

    let physFp = 0;
    let elemFp = 0;
    let hasSummons = false;
    const hasFrontWire = weapons.some((w) => w.kind === "wiregun" && Math.abs(normalizeSignedAngleDeg(w.aim ?? 0)) <= 18);

    for (const w of weapons) {
        if (isFunctionPiece(w.kind)) continue;
        const fp = Math.max(1, weaponRarityFP(w.kind, w.rarity));
        const def = WEAPON_BY_ID[w.kind];
        if (def?.kind === "drone" || w.kind === "beastcage") hasSummons = true;
        const aff = safeWeaponAffinity(w.kind);
        const wireInfused =
            hasFrontWire &&
            w.kind !== "wiregun" &&
            aff.element === null &&
            def?.mountType === "barrel" &&
            def.kind !== "drone" &&
            Math.abs(normalizeSignedAngleDeg(w.aim ?? 0)) <= 18;
        if (aff.element !== null || wireInfused) elemFp += fp;
        else physFp += fp;
    }

    const isBrawler = BRAWLER_CORES.has(core) || weapons.some((w) => w.kind === "spikes");
    const coreStr = `${core}.active ${core}.passive ${core}.special`;
    const sumStr = hasSummons ? "hive hot" : "hot";
    const split = (s: string) => s.trim().split(/\s+/);

    let priority: string[];
    if (weapons.length > 0 && weapons.every((w) => isFunctionPiece(w.kind)) && weapons.some((w) => w.kind === "spikes")) {
        priority = split(`ramming.1 health.1 movement.1 ramming.2 health.2 movement.2 ramming.3 health.3 cushion movement.3 ${coreStr} ramming.4 health.4 movement.4 armor ramming.5 health.5 stable movement.5 ramming.6 health.6 ramming.7 health.7 thorns lastStand regeneration.1 regeneration.2 regeneration.3 dash evasion vision.1 vision.2`);
    } else if (elemFp > physFp * 1.15) {
        priority = split(`reload.1 reload.2 reload.3 elementalDamage.1 elementalDamage.2 elementalPierce.1 elementalPierce.2 penetration.1 penetration.2 health.1 movement.1 bulletSpeed.1 reload.4 elementalDamage.3 elementalDamage.4 elementalPierce.3 elementalPierce.4 ${coreStr} reload.5 ${sumStr} elementalDamage.5 elementalPierce.5 reload.6 reload.7 elementalDamage.6 elementalDamage.7 elementalPierce.6 elementalPierce.7 penetration.3 penetration.4 bulletSpeed.2 bulletSpeed.3 range health.2 health.3 armor movement.2 movement.3 vision.1 vision.2 vision.3 dash penetration.5 penetration.6 penetration.7 bulletSpeed.4 bulletSpeed.5 eagle health.4 health.5 movement.4 movement.5 regeneration.1 regeneration.2 vision.4 vision.5`);
    } else if (physFp > 0 && elemFp > 0) {
        priority = split(`reload.1 reload.2 reload.3 penetration.1 penetration.2 penetration.3 critical.1 critical.2 critical.3 health.1 movement.1 bulletSpeed.1 bulletSpeed.2 reload.4 penetration.4 penetration.5 drill critical.4 ${coreStr} reload.5 ${sumStr} critical.5 reload.6 reload.7 critical.6 critical.7 elementalDamage.1 elementalDamage.2 elementalDamage.3 bulletSpeed.3 bulletSpeed.4 range health.2 health.3 armor movement.2 movement.3 vision.1 vision.2 vision.3 eagle dash penetration.6 penetration.7 elementalDamage.4 elementalPierce.1 elementalPierce.2 health.4 health.5 movement.4 movement.5 regeneration.1 regeneration.2`);
    } else {
        const midStr = isBrawler ? "health.2 health.3 armor health.4 movement.2 movement.3" : "bulletSpeed.5 eagle vision.1 vision.2 health.2 movement.2";
        priority = split(`reload.1 reload.2 reload.3 penetration.1 penetration.2 penetration.3 critical.1 critical.2 health.1 movement.1 bulletSpeed.1 bulletSpeed.2 reload.4 penetration.4 penetration.5 drill critical.3 critical.4 ${coreStr} reload.5 ${sumStr} critical.5 reload.6 reload.7 critical.6 critical.7 bulletSpeed.3 bulletSpeed.4 range penetration.6 penetration.7 ${midStr} dash health.3 armor movement.3 vision.3 breaker bulletSpeed.6 bulletSpeed.7 health.4 health.5 movement.4 movement.5 regeneration.1 regeneration.2`);
    }

    let owned: string[] = [];
    for (const id of [...mandatory, ...priority]) {
        const next = buyTalent(owned, id, core, level, storyPoints);
        if (next) owned = next;
    }
    return owned;
}

function estimateAppRate(def: WeaponDef, rarity: Rarity, aff: Affinity, refTalents: readonly string[]): { baseDps: number; shotDamage: number; appRate: number; range: number; recoil: number } {
    const st = computeWeaponStats({ kind: def.id, rarity }, refTalents);
    const baseDps = st.damagePerSec || 0;
    const shotDamage = st.shotDamage || 0;
    const range = st.range ?? st.autoTargetRange ?? (def.kind === "drone" ? 1400 : 800);
    const recoil = st.recoil || 0;

    if (!aff.element || aff.units <= 0) {
        return { baseDps, shotDamage, appRate: 0, range, recoil };
    }
    let hitRate = 1;
    if (def.kind === "drone") {
        hitRate = Math.max(0.6, (st.droneCount ?? 2) * 0.95);
    } else if (st.totalFireRatePerSec) {
        hitRate = st.totalFireRatePerSec * Math.min(3, Math.max(1, st.volley));
    }
    let appRate: number;
    if (aff.ticks <= 0) {
        appRate = hitRate * aff.units;
    } else {
        const icdSec = aff.ticks / 25;
        const hitsInWindow = hitRate * icdSec;
        const triggers = 1 + Math.floor(hitsInWindow / Math.max(1, aff.hits));
        appRate = (triggers / icdSec) * aff.units;
    }
    return { baseDps, shotDamage, appRate, range, recoil };
}

function buildCandidatePool(input: RecommendInput, maxFp: number): PoolItem[] {
    const refTalents = recommendTalentsForWeapons(input.core, input.level, input.storyPoints ?? 0, []);
    const items: PoolItem[] = [];

    if (input.source === "owned") {
        for (const stack of input.ownedBarrels) {
            if (stack.count <= 0) continue;
            const def = WEAPON_BY_ID[stack.kind];
            const rDef = def?.rarities[stack.rarity];
            if (!def || !rDef || rDef.fp > maxFp) continue;
            const aff = safeWeaponAffinity(def.id);
            const isFunc = isFunctionPiece(def.id);
            const maxAllowed = isFunc ? (def.id === "crest" || def.id === "spikes" ? 1 : 2) : MAX_MOUNTED_WEAPONS;
            const count = Math.min(stack.count, maxAllowed);
            const est = estimateAppRate(def, stack.rarity, aff, refTalents);
            items.push({
                key: `${def.id}:${stack.rarity}`,
                kind: def.id,
                rarity: stack.rarity,
                count,
                def,
                fp: rDef.fp,
                footprint: rDef.footprint,
                isFunc,
                affinity: aff,
                ...est,
            });
        }
    } else {
        const topR = input.blueprintRarity;
        // Include target rarity plus 1 step lower for low-FP filler pieces when budget leaves a small remainder
        const rarities: Rarity[] = topR > 0 ? [topR, (topR - 1) as Rarity] : [0];
        for (const def of WEAPONS) {
            const aff = safeWeaponAffinity(def.id);
            const isFunc = isFunctionPiece(def.id);
            const maxAllowed = isFunc ? (def.id === "crest" || def.id === "spikes" ? 1 : 2) : MAX_MOUNTED_WEAPONS;
            for (const r of rarities) {
                if (r !== topR && isFunc) continue;
                const rDef = def.rarities[r];
                if (!rDef || rDef.fp > maxFp) continue;
                const est = estimateAppRate(def, r, aff, refTalents);
                items.push({
                    key: `${def.id}:${r}`,
                    kind: def.id,
                    rarity: r,
                    count: maxAllowed,
                    def,
                    fp: rDef.fp,
                    footprint: rDef.footprint,
                    isFunc,
                    affinity: aff,
                    ...est,
                });
            }
        }
    }

    items.sort((a, b) => b.baseDps - a.baseDps || b.rarity - a.rarity || b.fp - a.fp);
    return items;
}

function overlapsMounted(mounted: readonly { mount: number; footprint: number }[], mount: number, footprint: number): boolean {
    const u = normalizeUnsignedAngleDeg(mount);
    for (const m of mounted) {
        if (angularDistanceDeg(u, m.mount) < (footprint + m.footprint) * 0.5) return true;
    }
    return false;
}

type LayoutMode = "converge" | "penta" | "even" | "quad";

function layoutWeapons(
    barrels: readonly PoolItem[],
    funcs: readonly PoolItem[],
    posture: RecommendPosture,
    mode: LayoutMode,
    staggerDelay: boolean
): LoadoutWeapon[] | null {
    if (barrels.length > MAX_MOUNTED_WEAPONS) return null;
    const placed: LoadoutWeapon[] = [];
    const footprints: { mount: number; footprint: number }[] = [];

    const addMounted = (item: PoolItem, rawMount: number, rawAim?: number): boolean => {
        const mount = normalizeUnsignedAngleDeg(Math.round(rawMount));
        if (item.def.mountType !== "body") {
            if (overlapsMounted(footprints, mount, item.footprint)) return false;
            footprints.push({ mount, footprint: item.footprint });
        }
        const w: LoadoutWeapon = { kind: item.kind, rarity: item.rarity };
        if (item.def.mountType !== "body") {
            w.mount = mount;
            if (item.def.mountType === "barrel") {
                w.aim = rawAim !== undefined ? clampAimToMount(mount, Math.round(rawAim)) : mount;
            }
        }
        placed.push(w);
        return true;
    };

    if (mode === "even" && barrels.length > 0) {
        const n = barrels.length;
        const start = n === 4 && barrels.every((b) => b.kind === "dronebay" || b.kind === "autodrone") ? 45 : 0;
        for (let i = 0; i < n; i++) {
            const ang = start + Math.round((360 * i) / n);
            if (!addMounted(barrels[i], ang, ang)) return null;
        }
    } else if (mode === "quad" && barrels.length === 4) {
        const dirs = [0, 90, 180, 270];
        for (let i = 0; i < 4; i++) {
            if (!addMounted(barrels[i], dirs[i], dirs[i])) return null;
        }
    } else if (mode === "penta" && barrels.length >= 5) {
        // Group identical pairs symmetrically around 0°, with fanned aims 11° apart (-22, -11, 0, +11, +22) for Penta model (-25% scatter)
        const sorted = [...barrels].sort((a, b) => b.baseDps - a.baseDps);
        if (!addMounted(sorted[0], 0, 0)) return null;
        let rightEdge = Math.ceil(sorted[0].footprint * 0.5);
        let leftEdge = rightEdge;
        let stepIdx = 1;
        for (let i = 1; i < sorted.length; i++) {
            const item = sorted[i];
            const goRight = i % 2 === 1;
            const half = Math.ceil(item.footprint * 0.5);
            const fanAim = (goRight ? 1 : -1) * Math.min(44, stepIdx * 11);
            if (goRight) {
                const m = rightEdge + half + 1;
                if (m + leftEdge + half > 358 || !addMounted(item, m, fanAim)) return null;
                rightEdge = m + half;
            } else {
                const m = leftEdge + half + 1;
                if (m + rightEdge + half > 358 || !addMounted(item, 360 - m, fanAim)) return null;
                leftEdge = m + half;
                stepIdx++;
            }
        }
    } else {
        // Symmetric converged front packing: pairs mirror cleanly so lateral recoil cancels to 0
        const counts = new Map<string, PoolItem[]>();
        for (const b of barrels) {
            const list = counts.get(b.key) ?? [];
            list.push(b);
            counts.set(b.key, list);
        }
        let center: PoolItem | null = null;
        const pairs: [PoolItem, PoolItem][] = [];
        const singles: PoolItem[] = [];

        // Wire Gun always prefers 0° center anchor so flank shots cross its expanding wire
        for (const [, group] of counts) {
            if (!center && group[0].kind === "wiregun") {
                center = group.shift()!;
                break;
            }
        }
        const groups = [...counts.values()].filter((g) => g.length > 0).sort((a, b) => b[0].baseDps - a[0].baseDps);
        for (const group of groups) {
            while (group.length >= 2) {
                pairs.push([group.shift()!, group.shift()!]);
            }
            if (group.length === 1) singles.push(group[0]);
        }
        singles.sort((a, b) => b.baseDps - a.baseDps);
        if (!center && singles.length > 0) {
            center = singles.shift()!;
        }

        let rightEdge = 0;
        let leftEdge = 0;
        if (center) {
            if (!addMounted(center, 0, 0)) return null;
            rightEdge = leftEdge = Math.ceil(center.footprint * 0.5);
        }

        const aimFor = (mountDeg: number, item: PoolItem): number => {
            if (posture === "allAround" && (item.def.mountType === "turret" || Math.abs(normalizeSignedAngleDeg(mountDeg)) > 75)) {
                return mountDeg;
            }
            return clampAimToMount(mountDeg, 0);
        };

        for (const [rItem, lItem] of pairs) {
            const half = Math.ceil(rItem.footprint * 0.5);
            const edge = Math.max(rightEdge, leftEdge);
            const ang = edge === 0 ? half + 1 : edge + half + 2;
            if (ang > 179 - half) return null;
            if (!addMounted(rItem, ang, aimFor(ang, rItem))) return null;
            if (!addMounted(lItem, 360 - ang, aimFor(360 - ang, lItem))) return null;
            rightEdge = leftEdge = ang + half;
        }

        for (const s of singles) {
            const half = Math.ceil(s.footprint * 0.5);
            if (rightEdge <= leftEdge) {
                const ang = rightEdge === 0 ? half + 1 : rightEdge + half + 2;
                if (ang + half + leftEdge > 358 || !addMounted(s, ang, aimFor(ang, s))) return null;
                rightEdge = ang + half;
            } else {
                const ang = leftEdge === 0 ? half + 1 : leftEdge + half + 2;
                if (ang + half + rightEdge > 358 || !addMounted(s, 360 - ang, aimFor(360 - ang, s))) return null;
                leftEdge = ang + half;
            }
        }
    }

    // Place functional pieces (thrusters at rear 162°/198° for Booster; shieldplates/interceptors in open arcs; body modules without mount)
    const thrusters = funcs.filter((f) => f.kind === "thruster");
    const otherFuncs = funcs.filter((f) => f.kind !== "thruster");

    if (thrusters.length === 2) {
        const rearCandidates: [number, number][] = [[162, 198], [154, 206], [146, 214], [138, 222]];
        let ok = false;
        for (const [a1, a2] of rearCandidates) {
            if (!overlapsMounted(footprints, a1, thrusters[0].footprint) && !overlapsMounted(footprints, a2, thrusters[1].footprint) &&
                angularDistanceDeg(a1, a2) >= (thrusters[0].footprint + thrusters[1].footprint) * 0.5) {
                addMounted(thrusters[0], a1, a1);
                addMounted(thrusters[1], a2, a2);
                ok = true;
                break;
            }
        }
        if (!ok) {
            for (const th of thrusters) otherFuncs.unshift(th);
        }
    } else {
        otherFuncs.unshift(...thrusters);
    }

    for (const f of otherFuncs) {
        if (f.def.mountType === "body") {
            addMounted(f, 0);
            continue;
        }
        const preferred = f.kind === "thruster"
            ? [180, 162, 198, 145, 215]
            : f.kind === "shieldplate"
            ? [0, 32, 328, 55, 305, 90, 270, 180]
            : [45, 315, 75, 285, 110, 250, 180, 0];
        let mounted = false;
        for (const cand of preferred) {
            if (!overlapsMounted(footprints, cand, f.footprint)) {
                addMounted(f, cand, cand);
                mounted = true;
                break;
            }
        }
        if (!mounted) {
            for (let deg = 0; deg < 360; deg += 5) {
                if (!overlapsMounted(footprints, deg, f.footprint)) {
                    addMounted(f, deg, deg);
                    break;
                }
            }
        }
    }

    // Optional #217 staggered rising-edge first-shot delay across identical continuous-fire front barrels
    if (staggerDelay) {
        const byKind = new Map<WeaponId, number[]>();
        for (let i = 0; i < placed.length; i++) {
            const w = placed[i];
            const def = WEAPON_BY_ID[w.kind];
            if (!def || isFunctionPiece(w.kind) || def.mountType !== "barrel" || def.kind === "drone" || def.draw || def.crucible || def.laser) {
                continue;
            }
            const list = byKind.get(w.kind) ?? [];
            list.push(i);
            byKind.set(w.kind, list);
        }
        for (const [, indices] of byKind) {
            if (indices.length < 2) continue;
            indices.sort((a, b) => normalizeSignedAngleDeg(placed[a].mount ?? 0) - normalizeSignedAngleDeg(placed[b].mount ?? 0));
            for (let k = 1; k < indices.length; k++) {
                const pct = Math.round((100 * k) / indices.length);
                if (pct > 0 && pct <= 100) placed[indices[k]].delay = pct;
            }
        }
    }

    return placed;
}

interface ScoredCandidate {
    readonly build: RecommendedBuild;
    readonly score: number;
    readonly survivalScore: number;
    readonly signature: string;
}

function evaluateCandidate(
    input: RecommendInput,
    weapons: LoadoutWeapon[],
    fpCap: number,
    currentLimit: number
): ScoredCandidate | null {
    if (weapons.length === 0) return null;
    const talents = recommendTalentsForWeapons(input.core, input.level, input.storyPoints ?? 0, weapons);
    const val = validateLoadout(
        { core: input.core, name: "Rec", weapons, talents },
        input.level,
        input.storyPoints ?? 0
    );
    if (!val.valid) return null;

    const eff = talentEffects(talents);
    const critLv = eff.lines.critical;
    const elemDmgLv = eff.lines.elementalDamage;
    const elemPierceLv = eff.lines.elementalPierce;
    const hasDrill = Boolean(eff.rules.drill);

    const physTalentMul = (1 + (0.07 * critLv) * (0.16 * critLv)) * (hasDrill ? 1.09 : 1);
    const elemTalentMul = (1 + 0.08 * elemDmgLv) * (1 + 0.042 * elemPierceLv);

    const wireGun = weapons.find((w) => w.kind === "wiregun" && Math.abs(normalizeSignedAngleDeg(w.aim ?? 0)) <= 20);
    const wireAim = wireGun ? normalizeSignedAngleDeg(wireGun.aim ?? 0) : 0;

    let rawDps = 0;
    let physEffective = 0;
    const elemEffective: Record<Element, number> = {
        fire: 0, water: 0, ice: 0, lightning: 0, wind: 0, earth: 0, grass: 0,
    };
    const appRates: Record<Element, number> = {
        fire: 0, water: 0, ice: 0, lightning: 0, wind: 0, earth: 0, grass: 0,
    };
    let wireInfusedCount = 0;
    let utilityScore = 0;
    let wardrums = 0;

    for (const w of weapons) {
        const def = WEAPON_BY_ID[w.kind];
        if (!def) continue;
        const st = computeWeaponStats(w, talents);
        rawDps += st.damagePerSec || 0;

        if (isFunctionPiece(w.kind)) {
            const rScale = 1 + w.rarity * 0.22;
            if (w.kind === "wardrum") { wardrums++; utilityScore += 28 * rScale; }
            else if (w.kind === "crest") utilityScore += 32 * rScale;
            else if (w.kind === "fang") utilityScore += 24 * rScale;
            else if (w.kind === "shieldplate") utilityScore += (BRAWLER_CORES.has(input.core) ? 34 : 22) * rScale;
            else if (w.kind === "thruster") utilityScore += (input.posture === "skirmish" ? 36 : 18) * rScale;
            else if (w.kind === "interceptor") utilityScore += 24 * rScale;
            else if (w.kind === "repairbeam" || w.kind === "nanobots") utilityScore += 22 * rScale;
            else if (w.kind === "magnet") utilityScore += 14 * rScale;
            else if (w.kind === "spikes") utilityScore += (BRAWLER_CORES.has(input.core) ? 40 : 12) * rScale;
            continue;
        }

        let aimFactor = 1;
        if (def.kind === "drone" || def.kind === "lob") {
            aimFactor = 0.94;
        } else if (def.mountType === "turret") {
            const mAng = Math.abs(normalizeSignedAngleDeg(w.mount ?? 0));
            aimFactor = input.posture === "allAround" ? 0.88 : mAng <= 90 ? 0.92 : mAng <= 135 ? 0.58 : 0.34;
        } else {
            const aAng = Math.abs(normalizeSignedAngleDeg(w.aim ?? w.mount ?? 0));
            aimFactor = input.posture === "allAround"
                ? 0.76
                : Math.max(0.22, Math.cos((aAng * Math.PI) / 180) ** 1.65);
        }

        // Range & Core role alignment (keep ultra-short Lance out of sniper cores unless brawler)
        const range = st.range ?? st.autoTargetRange ?? 900;
        let roleMul = 1;
        if (w.kind === "lance") {
            roleMul = BRAWLER_CORES.has(input.core) ? 0.96 : LONG_RANGE_CORES.has(input.core) ? 0.52 : 0.72;
        } else if (LONG_RANGE_CORES.has(input.core) && range >= 1050) {
            roleMul = 1.07;
        } else if (BRAWLER_CORES.has(input.core) && range <= 780) {
            roleMul = 1.06;
        } else if (SUMMON_CORES.has(input.core) && (def.kind === "drone" || def.mountType === "turret")) {
            roleMul = 1.08;
        }

        const aff = safeWeaponAffinity(w.kind);
        const isWireInfused =
            Boolean(wireGun) &&
            w.kind !== "wiregun" &&
            aff.element === null &&
            def.mountType === "barrel" &&
            def.kind !== "drone" &&
            Math.abs(normalizeSignedAngleDeg(w.aim ?? 0) - wireAim) <= 18 &&
            Math.abs(normalizeSignedAngleDeg(w.mount ?? 0)) <= 52;

        const baseHitDps = (st.damagePerSec || 0) * aimFactor * roleMul;
        if (isWireInfused) {
            wireInfusedCount++;
            elemEffective.lightning += baseHitDps * elemTalentMul;
            const hitRate = Math.max(0.5, (st.totalFireRatePerSec ?? 1) * Math.max(1, st.volley));
            const icdSec = 38 / 25;
            appRates.lightning += ((1 + Math.floor((hitRate * icdSec) / 2)) / icdSec);
        } else if (aff.element !== null) {
            elemEffective[aff.element] += baseHitDps * elemTalentMul;
            const est = estimateAppRate(def, w.rarity, aff, talents);
            appRates[aff.element] += est.appRate * aimFactor;
        } else {
            physEffective += baseHitDps * physTalentMul;
        }
    }

    const summaryInputs: { kind: string }[] = weapons.map((w) => ({ kind: w.kind }));
    if (wireInfusedCount > 0) summaryInputs.push({ kind: "wiregun:shot" });
    const elemSummary = summarizeLoadoutElements(summaryInputs);
    const reactions = elemSummary.reactions;

    // Style filter compliance check
    const totalElemBase = Object.values(elemEffective).reduce((a, b) => a + b, 0);
    if (input.style === "physical" && (totalElemBase > 0 || wireInfusedCount > 0)) return null;
    if (input.style === "elemental" && physEffective > totalElemBase * 0.15) return null;
    if (input.style === "hybrid") {
        const hasSuperconductHybrid = reactions.includes("superconduct") && physEffective > 0;
        const hasWireHybrid = wireInfusedCount > 0;
        const hasMixed = physEffective > 0 && totalElemBase > 0;
        if (!hasSuperconductHybrid && !hasWireHybrid && !hasMixed) return null;
    }
    if (input.style === "elemental" && input.elementFocus !== "any") {
        const rSet = new Set(reactions);
        if (input.elementFocus === "amp" && !rSet.has("vaporize") && !rSet.has("melt")) return null;
        if (input.elementFocus === "quicken" && !rSet.has("quicken")) return null;
        if (input.elementFocus === "bloom" && !rSet.has("bloom") && !rSet.has("hyperbloom") && !rSet.has("burgeon")) return null;
        if (input.elementFocus === "crowd" && !rSet.has("swirl") && !rSet.has("charged") && !rSet.has("overload") && !rSet.has("freeze")) return null;
    }

    // Elemental Reaction Combat Multipliers & Additive DPS
    let reactionBonusDps = 0;
    const totalElem = totalElemBase;
    const avgRarity = weapons.reduce((s, w) => s + w.rarity, 0) / Math.max(1, weapons.length);
    const rarityUnitBase = 32 * (3 ** Math.min(7, avgRarity * 0.68));
    const rxScale = 1 + 0.08 * elemDmgLv;

    if (appRates.water > 0 && appRates.fire > 0) {
        const cov = Math.min(1, Math.min(appRates.water, appRates.fire) / Math.max(0.6, Math.max(appRates.water, appRates.fire) * 0.65));
        reactionBonusDps += (elemEffective.water * 0.72 + elemEffective.fire * 0.48) * cov + Math.min(2.8, Math.min(appRates.water, appRates.fire)) * rarityUnitBase * 0.55 * rxScale;
    }
    if (appRates.ice > 0 && appRates.fire > 0) {
        const cov = Math.min(1, Math.min(appRates.ice, appRates.fire) / Math.max(0.6, Math.max(appRates.ice, appRates.fire) * 0.65));
        reactionBonusDps += (elemEffective.fire * 0.72 + elemEffective.ice * 0.45) * cov + Math.min(2.8, Math.min(appRates.ice, appRates.fire)) * rarityUnitBase * 0.55 * rxScale;
    }
    if (appRates.lightning > 0 && appRates.grass > 0) {
        const trig = Math.min(6.5, appRates.lightning + appRates.grass);
        reactionBonusDps += trig * rarityUnitBase * 0.72 * rxScale + (elemEffective.lightning + elemEffective.grass) * 0.24;
    }
    if (appRates.water > 0 && appRates.grass > 0) {
        const coresPerSec = Math.min(4.5, Math.min(appRates.water, appRates.grass) * 1.35);
        if (appRates.lightning > 0) {
            reactionBonusDps += coresPerSec * rarityUnitBase * 1.18 * rxScale;
        } else if (appRates.fire > 0) {
            reactionBonusDps += coresPerSec * rarityUnitBase * 0.96 * rxScale;
        } else {
            reactionBonusDps += coresPerSec * rarityUnitBase * 0.55 * rxScale;
        }
    }
    if (appRates.ice > 0 && appRates.lightning > 0) {
        // Superconduct: +40% physical damage taken for 12s + area Ice pulse
        physEffective *= 1.38;
        reactionBonusDps += Math.min(2.2, Math.min(appRates.ice, appRates.lightning)) * rarityUnitBase * 0.42 * rxScale;
    }
    if (appRates.fire > 0 && appRates.lightning > 0) {
        reactionBonusDps += Math.min(2.5, Math.min(appRates.fire, appRates.lightning)) * rarityUnitBase * 0.62 * rxScale;
    }
    if (appRates.water > 0 && appRates.lightning > 0) {
        reactionBonusDps += Math.min(2.5, Math.min(appRates.water, appRates.lightning)) * rarityUnitBase * 0.54 * rxScale;
    }
    if (appRates.wind > 0 && (appRates.fire + appRates.water + appRates.ice + appRates.lightning > 0)) {
        reactionBonusDps += Math.min(2.8, appRates.wind) * rarityUnitBase * 0.48 * rxScale;
    }
    if (appRates.fire > 0 && appRates.grass > 0) {
        reactionBonusDps += rarityUnitBase * 0.44 * rxScale;
    }

    let effectiveDps = physEffective + totalElem + reactionBonusDps;
    if (wardrums > 0) {
        effectiveDps *= 1 + Math.min(2, wardrums) * 0.14;
    }

    const model = tankModel(weapons);
    if (model) {
        if (model.id === "penta") effectiveDps *= 1.1;
        else if (model.id === "overlord") effectiveDps *= 1.12;
        else if (model.id === "twin") effectiveDps *= 1.07;
        else if (model.id === "triplet") effectiveDps *= 1.06;
        else if (model.id === "booster") effectiveDps *= input.posture === "skirmish" ? 1.12 : 1.05;
        else if (model.id === "octo" || model.id === "quad") effectiveDps *= input.posture === "allAround" ? 1.14 : 1.03;
        else effectiveDps *= 1.05;
    }

    const recoil = loadoutRecoil(weapons, talents);
    const lockedPct = Math.round(val.lockedHealth * 100);
    // Lateral recoil imbalance penalty so symmetric builds win ties cleanly
    const lateralPenalty = Math.abs(recoil.y) > 8 ? 0.94 : 1;
    // Slight survival discount on extreme locked health so overload only wins when the extra barrel truly pays off
    const overloadDiscount = input.budgetMode === "overload" ? 1 - val.lockedHealth * 0.22 : 1 - val.lockedHealth * 0.55;

    const score = (effectiveDps * lateralPenalty + utilityScore * (rarityUnitBase * 0.015)) * overloadDiscount;
    const survivalScore = effectiveDps * (1 - val.lockedHealth * 0.65) + utilityScore * (rarityUnitBase * 0.04);

    const combatKinds = weapons
        .filter((w) => !isFunctionPiece(w.kind))
        .map((w) => w.kind)
        .sort()
        .join("+");
    const signature = `${combatKinds}|${model?.id ?? "-"}|${reactions.slice(0, 3).join(",")}`;

    return {
        build: {
            roleKey: "maxDps",
            core: input.core,
            weapons,
            talents,
            effectiveDps: Math.max(0, Math.round(effectiveDps)),
            rawDps: Math.max(0, Math.round(rawDps)),
            usedFp: val.totalFp,
            fpCap,
            fpLimit: val.fpLimit,
            lockedHealthPct: lockedPct,
            needsTalentForFp: val.totalFp > currentLimit || val.functionsUsed > functionPlaces(input.level, input.currentTalents),
            reactions,
            model,
            recoilSpeed: Math.round(recoil.strength),
            wireInfusedCount,
        },
        score,
        survivalScore,
        signature,
    };
}

function pickFunctionalAddons(
    funcPool: readonly PoolItem[],
    remainingCounts: ReadonlyMap<string, number>,
    fpLeft: number,
    funcCap: number,
    posture: RecommendPosture,
    core: CoreId
): PoolItem[] {
    if (funcCap <= 0 || fpLeft < 0 || funcPool.length === 0) return [];
    const chosen: PoolItem[] = [];
    const counts = new Map(remainingCounts);
    const kindUsed = new Map<WeaponId, number>();
    let budget = fpLeft;

    const take = (item: PoolItem): boolean => {
        if (chosen.length >= funcCap || item.fp > budget) return false;
        const left = counts.get(item.key) ?? 0;
        if (left <= 0) return false;
        const kUsed = kindUsed.get(item.kind) ?? 0;
        const kMax = item.kind === "crest" || item.kind === "spikes" ? 1 : 2;
        if (kUsed >= kMax) return false;
        chosen.push(item);
        counts.set(item.key, left - 1);
        kindUsed.set(item.kind, kUsed + 1);
        budget -= item.fp;
        return true;
    };

    // Skirmish prioritizes 2x Thruster for Booster (+5% speed)
    if (posture === "skirmish" && funcCap >= 2) {
        const thrusters = funcPool.filter((f) => f.kind === "thruster");
        for (const th of thrusters) {
            while ((kindUsed.get("thruster") ?? 0) < 2 && take(th)) { /* take up to 2 */ }
        }
    }

    const rankFunc = (f: PoolItem): number => {
        let base = f.rarity * 10;
        if (f.kind === "wardrum") base += 95;
        else if (f.kind === "crest") base += 88;
        else if (f.kind === "shieldplate") base += BRAWLER_CORES.has(core) ? 92 : 70;
        else if (f.kind === "fang") base += 80;
        else if (f.kind === "thruster") base += posture === "skirmish" ? 96 : 68;
        else if (f.kind === "interceptor") base += 74;
        else if (f.kind === "nanobots" || f.kind === "repairbeam") base += 66;
        else if (f.kind === "magnet") base += 55;
        else if (f.kind === "spikes") base += BRAWLER_CORES.has(core) ? 72 : 35;
        return base;
    };

    const ordered = [...funcPool].sort((a, b) => rankFunc(b) - rankFunc(a));
    for (const item of ordered) {
        if (chosen.length >= funcCap) break;
        while (chosen.length < funcCap && take(item)) { /* fill available function slots */ }
    }
    return chosen;
}

/** Generate Top 3 differentiated, 100%-valid loadout recommendations in < 2 ms. */
export function recommendLoadouts(input: RecommendInput): RecommendedBuild[] {
    const storyPoints = input.storyPoints ?? 0;
    const { baseCap, currentLimit, maxOverloadLimit } = computeRecommendFpBounds(
        input.core,
        input.level,
        storyPoints,
        input.currentTalents
    );

    const maxFp =
        input.budgetMode === "safe"
            ? baseCap
            : input.budgetMode === "overload"
            ? maxOverloadLimit
            : Math.max(1, Math.min(maxOverloadLimit, Math.round(input.customFp || baseCap)));

    const pool = buildCandidatePool(input, maxFp);
    const combatPool = pool.filter((p) => !p.isFunc && (
        input.style === "physical"
            ? p.affinity.element === null
            : input.style === "elemental"
            ? p.affinity.element !== null
            : true
    ));
    const funcPool = pool.filter((p) => p.isFunc);
    const baseCounts = new Map<string, number>(pool.map((p) => [p.key, p.count]));

    // Max function slots reachable with Expansion Slot if talent points allow (>= 14 pts)
    const maxFuncSlots =
        talentPointsAtLevel(input.level, storyPoints) >= 14
            ? functionPlaces(input.level, ["overload.1", "overload.2", "expansion"])
            : functionPlaces(input.level, input.currentTalents);
    const stdFuncSlots = functionPlaces(input.level, []);

    const evaluated: ScoredCandidate[] = [];
    const seenLayouts = new Set<string>();

    const tryCommit = (barrels: readonly PoolItem[], mode: LayoutMode = "converge", allowExpansion = false) => {
        if (barrels.length === 0 && funcPool.every((f) => f.kind !== "spikes")) return;
        const usedFp = barrels.reduce((s, b) => s + b.fp, 0);
        if (usedFp > maxFp) return;

        const rem = new Map(baseCounts);
        for (const b of barrels) {
            const left = (rem.get(b.key) ?? 0) - 1;
            if (left < 0) return;
            rem.set(b.key, left);
        }

        const fCap = allowExpansion ? maxFuncSlots : stdFuncSlots;
        const funcs = pickFunctionalAddons(funcPool, rem, maxFp - usedFp, fCap, input.posture, input.core);
        const laidOut = layoutWeapons(barrels, funcs, input.posture, mode, input.staggerDelay);
        if (!laidOut) return;

        const layoutKey = laidOut
            .map((w) => `${w.kind}:${w.rarity}@${w.mount ?? "b"}:${w.aim ?? "a"}:${w.delay ?? 0}`)
            .join("|");
        if (seenLayouts.has(layoutKey)) return;
        seenLayouts.add(layoutKey);

        const scored = evaluateCandidate(input, laidOut, baseCap, currentLimit);
        if (scored) evaluated.push(scored);
    };

    // Helper: greedily fill leftover FP around a seed barrel list with best matching pairs/singles
    const fillAroundSeed = (
        seed: readonly PoolItem[],
        allowedFilter: (item: PoolItem) => boolean,
        mode: LayoutMode = "converge"
    ) => {
        const current = [...seed];
        const rem = new Map(baseCounts);
        let fp = 0;
        let footprintSum = 0;
        for (const s of current) {
            const left = (rem.get(s.key) ?? 0) - 1;
            if (left < 0) return;
            rem.set(s.key, left);
            fp += s.fp;
            footprintSum += s.footprint + 2;
        }
        if (fp > maxFp) return;

        // First try committing the pure seed (important for exact 2-gun Twin, 3-gun Triplet, 4-gun Overlord!)
        tryCommit(current, mode);

        const candidates = combatPool.filter(allowedFilter);
        // Pass 1: add symmetric pairs where affordable
        for (const item of candidates) {
            while (
                current.length + 2 <= MAX_MOUNTED_WEAPONS &&
                (rem.get(item.key) ?? 0) >= 2 &&
                fp + item.fp * 2 <= maxFp &&
                footprintSum + (item.footprint + 2) * 2 <= 330
            ) {
                current.push(item, item);
                rem.set(item.key, (rem.get(item.key) ?? 0) - 2);
                fp += item.fp * 2;
                footprintSum += (item.footprint + 2) * 2;
            }
        }
        // Pass 2: add best single center/flank filler if budget remains
        for (const item of candidates) {
            if (
                current.length + 1 <= MAX_MOUNTED_WEAPONS &&
                (rem.get(item.key) ?? 0) >= 1 &&
                fp + item.fp <= maxFp &&
                footprintSum + item.footprint + 2 <= 336
            ) {
                current.push(item);
                rem.set(item.key, (rem.get(item.key) ?? 0) - 1);
                fp += item.fp;
                footprintSum += item.footprint + 2;
            }
        }
        tryCommit(current, mode);
    };

    // 1. Model & Homogeneous Specialists (Twin, Triplet, Penta, Overlord, Octo, Quad)
    for (const item of combatPool.slice(0, 18)) {
        for (let cnt = 1; cnt <= Math.min(item.count, MAX_MOUNTED_WEAPONS); cnt++) {
            if (item.fp * cnt > maxFp) break;
            const group = Array<PoolItem>(cnt).fill(item);
            if (cnt === 5 || cnt === 6 || cnt === 7) {
                tryCommit(group, "penta");
            }
            if (cnt === 4 && (item.kind === "dronebay" || item.kind === "autodrone")) {
                tryCommit(group, "even");
            }
            if (cnt === 4 && input.posture === "allAround") {
                tryCommit(group, "quad");
            }
            if (cnt === 8) {
                tryCommit(group, "even");
            }
            tryCommit(group, input.posture === "allAround" && cnt >= 4 ? "even" : "converge");
            // Also try filling remaining FP with complementary guns
            if (cnt <= 4 && item.fp * cnt < maxFp - 1) {
                fillAroundSeed(group, (c) => c.key !== item.key);
            }
        }
    }

    // 2. Elemental Reaction Pair & Trio Templates (Amp, Quicken, Hyperbloom/Burgeon, Swirl/Charged)
    if (input.style !== "physical") {
        const byEl = new Map<Element, PoolItem[]>();
        for (const p of combatPool) {
            if (!p.affinity.element) continue;
            const arr = byEl.get(p.affinity.element) ?? [];
            if (arr.length < 6) arr.push(p);
            byEl.set(p.affinity.element, arr);
        }
        const reactionPairs: [Element, Element][] = [
            ["water", "fire"],
            ["ice", "fire"],
            ["lightning", "grass"],
            ["water", "grass"],
            ["fire", "lightning"],
            ["water", "lightning"],
            ["wind", "lightning"],
            ["wind", "fire"],
            ["ice", "lightning"],
            ["water", "ice"],
        ];
        for (const [e1, e2] of reactionPairs) {
            const list1 = byEl.get(e1) ?? [];
            const list2 = byEl.get(e2) ?? [];
            for (const a of list1.slice(0, 3)) {
                for (const b of list2.slice(0, 3)) {
                    if (a.fp + b.fp > maxFp) continue;
                    // 1 primer + symmetric pair of triggers, or symmetric pair of both
                    fillAroundSeed([a, b], (c) => c.affinity.element === e1 || c.affinity.element === e2);
                    if (b.count >= 2 && a.fp + b.fp * 2 <= maxFp) {
                        fillAroundSeed([a, b, b], (c) => c.affinity.element === e1 || c.affinity.element === e2);
                    }
                    if (a.count >= 2 && a.fp * 2 + b.fp <= maxFp) {
                        fillAroundSeed([b, a, a], (c) => c.affinity.element === e1 || c.affinity.element === e2);
                    }
                }
            }
        }
        // Trios: Hyperbloom (water + grass + lightning) & Burgeon (water + grass + fire)
        const waters = (byEl.get("water") ?? []).slice(0, 2);
        const grasses = (byEl.get("grass") ?? []).slice(0, 2);
        const triggers = [...(byEl.get("lightning") ?? []).slice(0, 2), ...(byEl.get("fire") ?? []).slice(0, 2)];
        for (const w of waters) {
            for (const g of grasses) {
                for (const tr of triggers) {
                    if (w.fp + g.fp + tr.fp <= maxFp) {
                        fillAroundSeed([w, g, tr], (c) =>
                            c.affinity.element === "water" || c.affinity.element === "grass" || c.affinity.element === tr.affinity.element
                        );
                    }
                }
            }
        }
    }

    // 3. Hybrid Specialists: Superconduct (Ice + Lightning + Physical DPS) & Wire Gun Electrification (Wire Gun + Physical)
    if (input.style === "auto" || input.style === "hybrid") {
        const ices = combatPool.filter((p) => p.affinity.element === "ice").sort((a, b) => a.fp - b.fp || b.appRate - a.appRate).slice(0, 3);
        const lightnings = combatPool.filter((p) => p.affinity.element === "lightning").sort((a, b) => a.fp - b.fp || b.appRate - a.appRate).slice(0, 3);
        const physMain = combatPool.filter((p) => p.affinity.element === null).slice(0, 6);

        for (const ic of ices) {
            for (const lt of lightnings) {
                if (ic.fp + lt.fp >= maxFp) continue;
                for (const ph of physMain.slice(0, 3)) {
                    if (ic.fp + lt.fp + ph.fp <= maxFp) {
                        fillAroundSeed([ic, lt, ph], (c) => c.affinity.element === null);
                    }
                }
            }
        }

        const wireGuns = combatPool.filter((p) => p.kind === "wiregun").slice(0, 2);
        const physShots = physMain.filter((p) => p.def.mountType === "barrel" && p.def.kind !== "drone");
        const grasses = combatPool.filter((p) => p.affinity.element === "grass").sort((a, b) => a.fp - b.fp).slice(0, 2);
        for (const wg of wireGuns) {
            for (const ps of physShots.slice(0, 4)) {
                if (wg.fp + ps.fp <= maxFp) {
                    fillAroundSeed([wg, ps], (c) => c.affinity.element === null && c.def.mountType === "barrel" && c.def.kind !== "drone");
                    for (const gr of grasses) {
                        if (wg.fp + gr.fp + ps.fp <= maxFp) {
                            fillAroundSeed([wg, gr, ps], (c) => c.affinity.element === null && c.def.mountType === "barrel");
                        }
                    }
                }
            }
        }
    }

    // 4. General Beam-Search Knapsack for irregular Owned Inventories (e.g. mixed singletons of high-rarity drops)
    interface BeamNode {
        readonly items: PoolItem[];
        readonly fp: number;
        readonly footprintSum: number;
        readonly approx: number;
    }
    let beam: BeamNode[] = [{ items: [], fp: 0, footprintSum: 0, approx: 0 }];
    const topItems = combatPool.slice(0, 14);
    for (const item of topItems) {
        const nextBeam = [...beam];
        for (const node of beam) {
            // Try adding 1 or 2 copies of `item`
            for (const stepCount of [2, 1]) {
                if (stepCount > item.count) continue;
                if (node.items.length + stepCount > MAX_MOUNTED_WEAPONS) continue;
                const nextFp = node.fp + item.fp * stepCount;
                const nextFoot = node.footprintSum + (item.footprint + 2) * stepCount;
                if (nextFp > maxFp || nextFoot > 334) continue;
                const already = node.items.filter((x) => x.key === item.key).length;
                if (already + stepCount > item.count) continue;
                const added = stepCount === 2 ? [item, item] : [item];
                nextBeam.push({
                    items: [...node.items, ...added],
                    fp: nextFp,
                    footprintSum: nextFoot,
                    approx: node.approx + item.baseDps * stepCount * (stepCount === 2 ? 1.04 : 1),
                });
            }
        }
        nextBeam.sort((a, b) => b.approx - a.approx);
        beam = nextBeam.slice(0, 22);
    }
    for (const node of beam) {
        if (node.items.length > 0) {
            tryCommit(node.items, input.posture === "allAround" && node.items.length >= 4 ? "even" : "converge");
            if (maxFuncSlots > stdFuncSlots) {
                tryCommit(node.items, "converge", true);
            }
        }
    }

    if (evaluated.length === 0) return [];

    // Rank and pick Top 3 differentiated builds: #1 Max Output, #2 Distinct Synergy/Model, #3 Balanced Survival/Utility
    evaluated.sort((a, b) => b.score - a.score);
    const chosen: ScoredCandidate[] = [evaluated[0]];

    const isDistinctFrom = (cand: ScoredCandidate, list: readonly ScoredCandidate[]): boolean => {
        for (const prev of list) {
            if (cand.signature === prev.signature) return false;
            const kindsA = new Set(cand.build.weapons.filter((w) => !isFunctionPiece(w.kind)).map((w) => w.kind));
            const kindsB = new Set(prev.build.weapons.filter((w) => !isFunctionPiece(w.kind)).map((w) => w.kind));
            let inter = 0;
            for (const k of kindsA) if (kindsB.has(k)) inter++;
            const union = new Set([...kindsA, ...kindsB]).size;
            if (union > 0 && inter / union >= 0.8 && cand.build.model?.id === prev.build.model?.id) return false;
        }
        return true;
    };

    // #2: Best distinct synergy / reaction / model build
    const synergySorted = [...evaluated].sort((a, b) => {
        const synA = (a.build.reactions.length > 0 ? 1.12 : 1) * (a.build.model ? 1.1 : 1) * (a.build.wireInfusedCount > 0 ? 1.1 : 1);
        const synB = (b.build.reactions.length > 0 ? 1.12 : 1) * (b.build.model ? 1.1 : 1) * (b.build.wireInfusedCount > 0 ? 1.1 : 1);
        return b.score * synB - a.score * synA;
    });
    for (const cand of synergySorted) {
        if (isDistinctFrom(cand, chosen)) {
            chosen.push(cand);
            break;
        }
    }

    // #3: Best balanced survival / zero-lock / utility build distinct from #1 and #2
    const survivalSorted = [...evaluated].sort((a, b) => b.survivalScore - a.survivalScore);
    for (const cand of survivalSorted) {
        if (isDistinctFrom(cand, chosen)) {
            chosen.push(cand);
            break;
        }
    }

    // Fallback if player owns very few barrels (e.g. only 1-2 barrels total in early game)
    for (const cand of evaluated) {
        if (chosen.length >= 3) break;
        if (!chosen.includes(cand)) chosen.push(cand);
    }

    const roles: readonly RecommendRoleKey[] = ["maxDps", "synergy", "balanced"];
    return chosen.slice(0, 3).map((c, idx) => ({
        ...c.build,
        roleKey: roles[idx] ?? "balanced",
    }));
}
