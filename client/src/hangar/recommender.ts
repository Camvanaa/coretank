import {
    CORES,
    CORE_BY_ID,
    DEFAULT_TANK_LEVEL,
    MAX_MOUNTED_WEAPONS,
    WEAPONS,
    WEAPON_BY_ID,
    angularDistanceDeg,
    atRarity,
    buyTalent,
    computeTankStats,
    computeWeaponStats,
    elementalPierceAt,
    expedition,
    firePoints,
    fullHits,
    functionPlaces,
    highestBarrel,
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
    type CoreUnit,
    type LoadoutWeapon,
    type Rarity,
    type TankModel,
    type WeaponDef,
    type WeaponId,
} from "../../../shared/src";
import {
    elementResistanceMultiplier,
    mobBaseElementResistance,
} from "../../../shared/src/catalog/affinities";
import {
    EXPEDITION,
    mobDefensePoints,
    mobHardness,
    mobRadius,
    type Species,
} from "../../../shared/src/catalog/expedition";
import {
    safeWeaponAffinity,
    summarizeLoadoutElements,
    type Affinity,
    type Element,
    type Reaction,
} from "../elements/catalog";
import { clampAimToMount } from "./editorModel";

export type RecommendSource = "owned" | "blueprint";
export type RecommendStyle = "auto" | "elemental" | "physical" | "hybrid" | "summon";
export type RecommendElementFocus = "any" | "amp" | "quicken" | "bloom" | "crowd";
export type RecommendBudgetMode = "safe" | "overload" | "custom";
export type RecommendPosture = "focus" | "allAround" | "skirmish";
export type RecommendRoleKey = "maxDps" | "synergy" | "balanced";
export type RecommendTargetRarity = "match" | Rarity;
export type RecommendMinRange = 0 | 400 | 750;
export type RecommendCombatStacks = "steady" | "stacks";
export type RecommendRecoilMode = "auto" | "p120" | "move" | "p450" | "custom";

export const RECOMMEND_BOSS_TARGETS =
    "forgeheart,herald,icebreaker,antqueen,pharaoh,champion,fallenOverlord,fallenBooster,defender,summoner,guardian".split(",") as readonly Species[];

export interface RecommendInput {
    readonly core: CoreId;
    readonly unitId?: string | null;
    readonly ownedUnits?: readonly CoreUnit[];
    readonly bestC?: boolean;
    readonly cSkill?: boolean;
    readonly level: number;
    readonly storyPoints?: number;
    readonly curTal: readonly string[];
    readonly source: RecommendSource;
    readonly std?: boolean;
    readonly owned: readonly BarrelStack[];
    readonly bpR: Rarity;
    readonly tSp: Species;
    readonly tR: RecommendTargetRarity;
    readonly tCnt: 1 | 3;
    readonly stacks: RecommendCombatStacks;
    readonly style: RecommendStyle;
    readonly elFoc: RecommendElementFocus;
    readonly bud: RecommendBudgetMode;
    readonly customFp: number;
    readonly recMode: RecommendRecoilMode;
    readonly maxRec: number;
    readonly posture: RecommendPosture;
    readonly minRange: RecommendMinRange;
    readonly stag: boolean;
    readonly must: ReadonlyMap<WeaponId, number>;
    readonly ban: ReadonlySet<WeaponId>;
}

export interface RecommendedBuild {
    readonly roleKey: RecommendRoleKey;
    readonly core: CoreId;
    readonly unitId: string | null;
    readonly weapons: LoadoutWeapon[];
    readonly talents: string[];
    readonly edps: number;
    readonly usedFp: number;
    readonly fpCap: number;
    readonly lockPct: number;
    readonly rec: number;
    readonly topSpd: number;
    readonly needsTalent: boolean;
    readonly reactions: readonly Reaction[];
    readonly model: TankModel | null;
    readonly wireCnt: number;
    readonly sunderPct: number;
    readonly acidPct: number;
    readonly phero: boolean;
    readonly tRarity: Rarity;
    readonly tDp: number;
    readonly tRes: number;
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
    readonly appRate: number;
    readonly rec: number;
}

const BRAWLER_CORES: ReadonlySet<CoreId> = new Set(["tick", "phantom", "shell", "ammit"]);
const BUCKET_CAP_PER_SEC = 2 / (13 / 25); // 13 ticks / 2 hits = 3.84615/s
const EXPEDITION_RX_BASE = 24;

export function maxReachableOverloadExtra(level: number, storyPoints = 0): number {
    const pts = talentPointsAtLevel(level, storyPoints);
    return pts >= 12 ? 50 : pts >= 7 ? 30 : pts >= 3 ? 15 : 0;
}

export function computeRecommendFpBounds(core: CoreId, level: number, storyPoints = 0, curTal: readonly string[] = []) {
    const baseCap = firePoints(CORE_BY_ID[core], level, [], 0).fpCap;
    const curLim = firePoints(CORE_BY_ID[core], level, curTal, 0).fpLimit;
    const maxExtra = maxReachableOverloadExtra(level, storyPoints);
    const maxOv = Math.floor((baseCap * (100 + maxExtra)) / 100);
    return { baseCap, curLim, maxOv };
}

function isSummonWeapon(kind: WeaponId, def: WeaponDef): boolean {
    return def.kind === "drone" || kind === "beastcage" || kind === "broodcannon";
}

const AOE_PACK_KEYS =
    "lob,field,capacitor,torpedo,mine,crucible,cinder,slag,sonic,wind,acid,sundial,scarab,tide,briar,fulmin,rime,flare,flame,frostshard,voltpulse,pyrocore,hydrojet,galereaver".split(",");
const NON_TOUCH_KEYS =
    "pin,rail,wire,capacitor,torpedo,anchor,mine,drill,disc,breaker,crucible,split,slab,slag,cinder,heat,recast,tide,briar,fulmin,rime,flare,acid,leaf,pheromone,brood,sundial,bandage,scarab,hourglass,frostshard,voltpulse,pyrocore,hydrojet,quakeround,briarneedle,galereaver,arc,beam,laser,flame,lob,returns,field,strip,blades,net,draw,beast,sonic,wind,fog".split(",");

function isDirectTouchBullet(def: WeaponDef): boolean {
    if (def.kind === "drone") return false;
    const rec = def as unknown as Record<string, unknown>;
    for (const k of NON_TOUCH_KEYS) if (rec[k]) return false;
    return true;
}

interface CachedTalentPack {
    readonly talents: string[];
    readonly eff: ReturnType<typeof talentEffects>;
    readonly wStats: Map<string, ReturnType<typeof computeWeaponStats>>;
    readonly topSpds: Map<string, number>;
}
const TALENT_CACHE = new Map<string, CachedTalentPack>();

function getTalentPack(
    core: CoreId,
    level: number,
    storyPoints: number,
    weapons: readonly LoadoutWeapon[],
    tR: Rarity = 6
): CachedTalentPack {
    const baseCap = firePoints(CORE_BY_ID[core], level, [], 0).fpCap;
    const usedFp = loadoutFP(weapons);
    const funcsUsed = weapons.filter((w) => isFunctionPiece(w.kind)).length;
    const needExp = funcsUsed > functionPlaces(level, []);
    const hasDrums = weapons.some((w) => w.kind === "wardrum");
    const isOver = usedFp > baseCap && baseCap > 0;
    const pct = isOver ? ((usedFp - baseCap) / baseCap) * 100 : 0;
    const ovTier = !isOver ? 0 : pct > 30 ? 3 : pct > 15 ? 2 : 1;

    let physFp = 0;
    let elemFp = 0;
    let hasSummons = false;
    let hasSpikes = false;
    const hasFrontWire = weapons.some((w) => w.kind === "wiregun" && Math.abs(normalizeSignedAngleDeg(w.aim ?? 0)) <= 18);

    for (const w of weapons) {
        if (w.kind === "etched") continue;
        if (w.kind === "spikes") hasSpikes = true;
        if (isFunctionPiece(w.kind)) continue;
        const fp = Math.max(1, weaponRarityFP(w.kind, w.rarity));
        const def = WEAPON_BY_ID[w.kind];
        if (def && isSummonWeapon(w.kind, def)) hasSummons = true;
        const aff = safeWeaponAffinity(w.kind);
        const wireInfused =
            hasFrontWire && w.kind !== "wiregun" && aff.element === null &&
            def?.mountType === "barrel" && def.kind !== "drone" &&
            Math.abs(normalizeSignedAngleDeg(w.aim ?? 0)) <= 18;
        if (aff.element !== null || wireInfused) elemFp += fp;
        else physFp += fp;
    }

    const allSpikes = weapons.length > 0 && weapons.every((w) => isFunctionPiece(w.kind)) && hasSpikes;
    const isBrawler = BRAWLER_CORES.has(core) || hasSpikes;
    const highRes = mobBaseElementResistance(tR) >= 0.35;
    const branch = allSpikes
        ? "R"
        : elemFp > physFp * 0.9
        ? physFp > 4 ? "E1" : "E0"
        : physFp > 0 && elemFp > 0
        ? "H"
        : isBrawler ? "PB" : "P";
    const cacheKey = `${core}|${level}|${storyPoints}|${needExp ? 1 : 0}|${ovTier}|${hasDrums ? 1 : 0}|${hasSummons ? 1 : 0}|${highRes ? 1 : 0}|${branch}`;
    const hit = TALENT_CACHE.get(cacheKey);
    if (hit) return hit;

    const mandatory: string[] = [];
    if (needExp) mandatory.push("expansion");
    const pts = talentPointsAtLevel(level, storyPoints);
    if (ovTier > 0) {
        mandatory.push(`overload.${ovTier}`);
        if (hasDrums && pts >= 55) mandatory.push("edgerunner", "bodycount");
    } else if (hasDrums && pts >= 65) {
        mandatory.push("overload.3", "edgerunner", "bodycount");
    }

    const coreStr = `${core}.active ${core}.passive ${core}.special`;
    const sumStr = hasSummons ? "hive hot" : "hot";
    const exp = (s: string) =>
        s.trim().split(/\s+/).flatMap((tok) => {
            const [k, rng] = tok.split(":");
            if (!rng) return [k];
            const [a, b] = rng.split("-").map(Number);
            const out: string[] = [];
            for (let i = a; i <= b; i++) out.push(`${k}.${i}`);
            return out;
        });
    const elemLead = highRes
        ? "elementalPierce:1-2 elementalDamage:1-2 elementalPierce:3-4 elementalDamage:3-4"
        : "elementalDamage:1-3 elementalPierce.1 elementalDamage.4 elementalPierce:2-4";
    const elemTail = highRes
        ? "elementalPierce:5-7 elementalDamage:5-7"
        : "elementalDamage:5-7 elementalPierce:5-7";

    let spec: string;
    if (allSpikes) {
        spec = `ramming.1 health.1 movement.1 ramming.2 health.2 movement.2 ramming.3 health.3 cushion movement.3 ${coreStr} ramming.4 health.4 movement.4 armor ramming.5 health.5 stable movement.5 ramming:6-7 health:6-7 thorns lastStand regeneration:1-3 dash evasion vision:1-2`;
    } else if (branch === "E1" || branch === "E0") {
        spec = `reload:1-3 ${elemLead} penetration:1-2 health.1 movement.1 bulletSpeed.1 reload.4 ${coreStr} reload.5 ${sumStr} reload:6-7 ${elemTail} ${branch === "E1" ? "critical:1-4" : ""} penetration:3-4 bulletSpeed:2-3 range health:2-3 armor movement:2-3 vision:1-3 dash penetration:5-7 bulletSpeed:4-5 eagle health:4-5 movement:4-5 regeneration:1-2`;
    } else if (branch === "H") {
        spec = `reload:1-3 penetration:1-3 critical:1-3 health.1 movement.1 bulletSpeed:1-2 reload.4 penetration:4-5 drill critical.4 ${coreStr} reload.5 ${sumStr} critical.5 reload:6-7 critical:6-7 ${elemLead} bulletSpeed:3-4 range health:2-3 armor movement:2-3 vision:1-3 eagle dash penetration:6-7 ${elemTail} health:4-5 movement:4-5 regeneration:1-2`;
    } else {
        const mid = isBrawler ? "health:2-3 armor health.4 movement:2-3" : "bulletSpeed.5 eagle vision:1-2 health.2 movement.2";
        spec = `reload:1-3 penetration:1-3 critical:1-2 health.1 movement.1 bulletSpeed:1-2 reload.4 penetration:4-5 drill critical:3-4 ${coreStr} reload.5 ${sumStr} critical.5 reload:6-7 critical:6-7 bulletSpeed:3-4 range penetration:6-7 ${mid} dash health.3 armor movement.3 vision.3 breaker bulletSpeed:6-7 health:4-5 movement:4-5 regeneration:1-2`;
    }

    let owned: string[] = [];
    for (const id of [...mandatory, ...exp(spec)]) {
        const next = buyTalent(owned, id, core, level, storyPoints);
        if (next) owned = next;
    }
    if (TALENT_CACHE.size > 512) TALENT_CACHE.clear();
    const pack: CachedTalentPack = { talents: owned, eff: talentEffects(owned), wStats: new Map(), topSpds: new Map() };
    TALENT_CACHE.set(cacheKey, pack);
    return pack;
}

function buildCandidatePool(input: RecommendInput, core: CoreId, level: number, maxFp: number): PoolItem[] {
    const initTargetR: Rarity = input.tR === "match" ? input.bpR : input.tR;
    const tPack = getTalentPack(core, level, input.storyPoints ?? 0, [], initTargetR);
    const items: PoolItem[] = [];

    const pushItem = (def: WeaponDef, rarity: Rarity, capCount: number) => {
        if (def.id === "etched" || input.ban.has(def.id)) return;
        const rDef = def.rarities[rarity];
        if (!rDef || rDef.fp > maxFp) return;
        const isFunc = isFunctionPiece(def.id);
        const wKey = `${def.id}:${rarity}`;
        let st = tPack.wStats.get(wKey);
        if (!st) {
            st = computeWeaponStats({ kind: def.id, rarity }, tPack.talents);
            tPack.wStats.set(wKey, st);
        }
        if (!isFunc && input.minRange > 0 && !input.must.has(def.id)) {
            const rng = def.id === "factory" ? 650 : (st.range ?? st.autoTargetRange ?? (def.kind === "drone" ? 1400 : 800));
            if (rng < input.minRange) return;
        }
        const aff = safeWeaponAffinity(def.id);
        let appRate = 0;
        if (aff.element && aff.units > 0) {
            const hitRate = def.kind === "drone"
                ? Math.max(0.6, (st.droneCount ?? 2) * 0.95)
                : (st.totalFireRatePerSec ?? 1) * Math.min(3, Math.max(1, st.volley));
            appRate = aff.ticks <= 0
                ? hitRate * aff.units
                : ((1 + Math.floor((hitRate * (aff.ticks / 25)) / Math.max(1, aff.hits))) / (aff.ticks / 25)) * aff.units;
        }
        const maxAllowed = isFunc ? (def.id === "crest" || def.id === "spikes" ? 1 : 2) : MAX_MOUNTED_WEAPONS;
        const rec = isFunc
            ? 0
            : Math.round(loadoutRecoil([{ kind: def.id, rarity, mount: 0, aim: 0 }], tPack.talents).strength);
        items.push({
            key: wKey,
            kind: def.id,
            rarity,
            count: Math.min(capCount, maxAllowed),
            def,
            fp: rDef.fp,
            footprint: rDef.footprint,
            isFunc,
            affinity: aff,
            baseDps: st.damagePerSec || 0,
            appRate,
            rec,
        });
    };

    if (input.source === "owned") {
        for (const stack of input.owned) {
            if (stack.count > 0 && WEAPON_BY_ID[stack.kind]) {
                pushItem(WEAPON_BY_ID[stack.kind], stack.rarity, stack.count);
            }
        }
    } else {
        const topR = input.bpR;
        const rarities: Rarity[] = topR > 0 ? [topR, (topR - 1) as Rarity] : [0];
        for (const def of WEAPONS) {
            if (input.std && def.exclusive && def.exclusive !== "colosseum" && !input.must.has(def.id)) continue;
            for (const r of rarities) {
                if (r !== topR && isFunctionPiece(def.id)) continue;
                pushItem(def, r, MAX_MOUNTED_WEAPONS);
            }
        }
    }

    items.sort((a, b) => b.rarity - a.rarity || b.baseDps - a.baseDps || b.fp - a.fp);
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
    stag: boolean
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
        for (let i = 0; i < 4; i++) if (!addMounted(barrels[i], dirs[i], dirs[i])) return null;
    } else if (mode === "penta" && barrels.length >= 5) {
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
        // Put omni-aimed drones/turrets/lobs toward outer flanks so direct front barrels claim 0° ± 45°!
        const frontScore = (b: PoolItem) =>
            b.kind === "wiregun" ? 1e12 : (b.def.kind === "drone" || b.def.kind === "lob" || b.def.mountType === "turret" ? -1e6 + b.baseDps : b.baseDps);
        const counts = new Map<string, PoolItem[]>();
        for (const b of barrels) {
            const list = counts.get(b.key) ?? [];
            list.push(b);
            counts.set(b.key, list);
        }
        let center: PoolItem | null = null;
        const pairs: [PoolItem, PoolItem][] = [];
        const singles: PoolItem[] = [];

        for (const [, group] of counts) {
            if (!center && group[0].kind === "wiregun") {
                center = group.shift()!;
                break;
            }
        }
        const groups = [...counts.values()].filter((g) => g.length > 0).sort((a, b) => frontScore(b[0]) - frontScore(a[0]));
        for (const group of groups) {
            while (group.length >= 2) pairs.push([group.shift()!, group.shift()!]);
            if (group.length === 1) singles.push(group[0]);
        }
        singles.sort((a, b) => frontScore(b) - frontScore(a));
        if (!center && singles.length > 0 && frontScore(singles[0]) >= 0) {
            center = singles.shift()!;
        }

        let rightEdge = 0;
        let leftEdge = 0;
        if (center) {
            if (!addMounted(center, 0, 0)) return null;
            rightEdge = leftEdge = Math.ceil(center.footprint * 0.5);
        }

        const aimFor = (mountDeg: number, item: PoolItem): number =>
            posture === "allAround" && (item.def.mountType === "turret" || Math.abs(normalizeSignedAngleDeg(mountDeg)) > 75)
                ? mountDeg
                : clampAimToMount(mountDeg, 0);

        const orderedPairs = [...pairs].sort((a, b) => frontScore(b[0]) - frontScore(a[0]));
        const placeSingle = (s: PoolItem): boolean => {
            const half = Math.ceil(s.footprint * 0.5);
            const goRight = rightEdge <= leftEdge;
            const base = goRight ? rightEdge : leftEdge;
            const ang = base === 0 ? half + 1 : base + half + 1;
            const other = goRight ? leftEdge : rightEdge;
            const m = goRight ? ang : 360 - ang;
            if (ang + half + other > 358 || !addMounted(s, m, aimFor(m, s))) return false;
            if (goRight) rightEdge = ang + half;
            else leftEdge = ang + half;
            return true;
        };
        let singleIdx = 0;
        while (singleIdx < singles.length && frontScore(singles[singleIdx]) > 0 && orderedPairs.length === 0) {
            if (!placeSingle(singles[singleIdx++])) return null;
        }
        for (const [rItem, lItem] of orderedPairs) {
            const half = Math.ceil(rItem.footprint * 0.5);
            const edge = Math.max(rightEdge, leftEdge);
            const ang = edge === 0 ? half + 1 : edge + half + 1;
            if (ang > 179 - half) return null;
            if (!addMounted(rItem, ang, aimFor(ang, rItem))) return null;
            if (!addMounted(lItem, 360 - ang, aimFor(360 - ang, lItem))) return null;
            rightEdge = leftEdge = ang + half;
        }
        for (; singleIdx < singles.length; singleIdx++) {
            if (!placeSingle(singles[singleIdx])) return null;
        }
    }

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
        if (!ok) otherFuncs.unshift(...thrusters);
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
            : [55, 305, 75, 285, 105, 255, 180, 0];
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

    if (stag) {
        const byKind = new Map<WeaponId, number[]>();
        for (let i = 0; i < placed.length; i++) {
            const w = placed[i];
            const def = WEAPON_BY_ID[w.kind];
            if (!def || w.kind === "etched" || isFunctionPiece(w.kind) || def.mountType !== "barrel" || def.kind === "drone" || def.draw || def.crucible || def.laser) continue;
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

/** Exact Server-Matched PvE Dummy / Mob / Boss Damage Settlement Evaluator. */
function evaluateCandidate(
    input: RecommendInput,
    core: CoreId,
    unitId: string | null,
    level: number,
    storyPoints: number,
    curTal: readonly string[],
    weapons: LoadoutWeapon[],
    fpCap: number,
    curLim: number
): ScoredCandidate | null {
    if (weapons.length === 0) return null;

    // Enforce must-include barrel counts strictly
    if (input.must.size > 0) {
        for (const [reqKind, reqCnt] of input.must) {
            if (reqCnt <= 0) continue;
            const actual = weapons.filter((w) => w.kind === reqKind).length;
            if (actual < reqCnt) return null;
        }
    }

    const tRarity: Rarity = input.tR === "match" ? highestBarrel(weapons) : input.tR;
    const tPack = getTalentPack(core, level, storyPoints, weapons, tRarity);
    const talents = tPack.talents;
    const eff = tPack.eff;
    const totalFp = loadoutFP(weapons);
    const fpInfo = firePoints(CORE_BY_ID[core], level, talents, totalFp);
    if (totalFp > fpInfo.fpLimit) return null;
    const functionsUsed = weapons.filter((w) => isFunctionPiece(w.kind)).length;
    if (functionsUsed > functionPlaces(level, talents)) return null;
    const val = { totalFp, fpLimit: fpInfo.fpLimit, lockedHealth: fpInfo.lockedHealth, functionsUsed };

    const tSpecies = input.tSp;
    const spDef = EXPEDITION.species[tSpecies];
    const isBoss = Object.prototype.hasOwnProperty.call(EXPEDITION.bosses, tSpecies);
    const isBossOrSuper = isBoss || tRarity === 7;
    const traits = spDef.traits as readonly string[];
    const immunePoison = traits.includes("immunePoison");
    const immuneFreeze = isBossOrSuper || traits.includes("immuneFreeze");
    const tRadius = mobRadius(tSpecies, tRarity);
    const baseDP = mobDefensePoints(tRarity);
    const baseHard = mobHardness(tSpecies, tRarity);
    const targetWear = Math.max(0.0001, spDef.damage * EXPEDITION.damage[tRarity]);

    const critLv = eff.lines.critical;
    const elemDmgLv = eff.lines.elementalDamage;
    const pierce = elementalPierceAt(eff.lines.elementalPierce);
    const physCritMul = 1 + (0.07 * critLv) * (0.16 * critLv);
    const elemDmgMul = 1 + 0.08 * elemDmgLv;

    // Multiplier support barrels & functional modules
    let dpShred = 0;
    let hardShred = 0;
    let acidVuln = 0;
    let hasPheromone = false;
    let hasBandage = false;
    let bestHourglass: { shot: number; period: number } | null = null;
    let duelMul = 1;
    let drumPctSum = 0;

    for (const w of weapons) {
        if (w.kind === "sunder") {
            const br = atRarity(WEAPON_BY_ID.sunder, w.rarity).breaker!;
            const res = isBossOrSuper ? br.resist : 1;
            dpShred = Math.max(dpShred, Math.min(0.95, br.stacks * br.dp * res));
            hardShred = Math.max(hardShred, Math.min(0.95, br.stacks * br.hardness * res));
        } else if (w.kind === "acidsprayer") {
            acidVuln = Math.max(acidVuln, atRarity(WEAPON_BY_ID.acidsprayer, w.rarity).acid!.vuln);
        } else if (w.kind === "pheromone") {
            hasPheromone = true;
        } else if (w.kind === "bandage") {
            hasBandage = true;
        } else if (w.kind === "crest") {
            duelMul = Math.max(duelMul, 1 + (WEAPON_BY_ID.crest.rarities[w.rarity].duelPercent ?? 0) / 100);
        } else if (w.kind === "wardrum") {
            drumPctSum += WEAPON_BY_ID.wardrum.rarities[w.rarity].drumPercent ?? 0;
        }
    }

    const effDP = baseDP * (1 - dpShred);
    const dpMul = 100 / (100 + effDP);
    const drillMul = eff.rules.drill ? 1 - eff.rules.drill.hardness / 100 : 1;
    const effHard = baseHard * (1 - hardShred) * drillMul;

    let coreAtkBoost = 0;
    let coreVuln = 0;
    let marsTurretShare = 0;
    if (input.cSkill) {
        if (core === "crisis") coreAtkBoost += 0.35;
        else if (core === "typhon") coreAtkBoost += 0.22;
        else if (core === "pathfinder") coreVuln += 0.144;
        else if (core === "phantom") coreAtkBoost += 0.085;
        else if (core === "lynx") coreAtkBoost += 0.15;
        else if (core === "mars") marsTurretShare = 0.11;
    }

    const wireGun = weapons.find((w) => w.kind === "wiregun" && Math.abs(normalizeSignedAngleDeg(w.aim ?? 0)) <= 20);
    const wireAim = wireGun ? normalizeSignedAngleDeg(wireGun.aim ?? 0) : 0;
    const checkWireInfused = (w: LoadoutWeapon, def: WeaponDef | undefined, aff: Affinity): boolean =>
        Boolean(
            wireGun && w.kind !== "wiregun" && !isFunctionPiece(w.kind) && aff.element === null &&
            def?.mountType === "barrel" && def.kind !== "drone" &&
            Math.abs(normalizeSignedAngleDeg(w.aim ?? 0) - wireAim) <= 18 &&
            Math.abs(normalizeSignedAngleDeg(w.mount ?? 0)) <= 52
        );

    const summaryInputs: { kind: string }[] = [];
    let wireInfusedCount = 0;
    for (const w of weapons) {
        summaryInputs.push({ kind: w.kind });
        if (checkWireInfused(w, WEAPON_BY_ID[w.kind], safeWeaponAffinity(w.kind))) wireInfusedCount++;
    }
    if (wireInfusedCount > 0) summaryInputs.push({ kind: "wiregun:shot" });
    const elemSummary = summarizeLoadoutElements(summaryInputs);
    const reactions = elemSummary.reactions;
    const hasSuperconduct = reactions.includes("superconduct");

    let physSettled = 0;
    let summonDirectTotal = 0;
    const zeroEl = (): Record<Element, number> => ({ fire: 0, water: 0, ice: 0, lightning: 0, wind: 0, earth: 0, grass: 0 });
    const elemSettled = zeroEl();
    const appRates = zeroEl();
    const rxBaseWeighted = zeroEl();
    const elemGroups: Record<Element, Set<string>> = {
        fire: new Set(), water: new Set(), ice: new Set(), lightning: new Set(), wind: new Set(), earth: new Set(), grass: new Set(),
    };
    let utilityScore = 0;
    let combatCount = 0;
    let summonCount = 0;

    for (const w of weapons) {
        if (w.kind === "etched") continue;
        const def = WEAPON_BY_ID[w.kind];
        if (!def) continue;
        const wKey = `${w.kind}:${w.rarity}`;
        let st = tPack.wStats.get(wKey);
        if (!st) {
            st = computeWeaponStats({ kind: w.kind, rarity: w.rarity }, talents);
            tPack.wStats.set(wKey, st);
        }

        if (isFunctionPiece(w.kind)) {
            const rScale = 1 + w.rarity * 0.22;
            if (w.kind === "shieldplate") utilityScore += (BRAWLER_CORES.has(core) ? 34 : 20) * rScale;
            else if (w.kind === "thruster") utilityScore += (input.posture === "skirmish" ? 38 : 16) * rScale;
            else if (w.kind === "interceptor") utilityScore += 22 * rScale;
            else if (w.kind === "repairbeam" || w.kind === "nanobots") utilityScore += 20 * rScale;
            else if (w.kind === "fang") utilityScore += 22 * rScale;
            else if (w.kind === "magnet") utilityScore += 12 * rScale;
            else if (w.kind === "spikes") utilityScore += (BRAWLER_CORES.has(core) ? 36 : 10) * rScale;
            continue;
        }

        combatCount++;
        const isSummon = isSummonWeapon(w.kind, def);
        if (isSummon) summonCount++;

        let aimFactor = 1;
        if (def.kind === "drone" || def.kind === "lob" || def.acid || def.sundial || def.brood) {
            aimFactor = 0.95;
        } else if (def.mountType === "turret") {
            const mAng = Math.abs(normalizeSignedAngleDeg(w.mount ?? 0));
            aimFactor = input.posture === "allAround" ? 0.88 : mAng <= 90 ? 0.94 : mAng <= 135 ? 0.58 : 0.32;
        } else {
            const aAng = Math.abs(normalizeSignedAngleDeg(w.aim ?? w.mount ?? 0));
            aimFactor =
                input.posture === "allAround"
                    ? 0.78
                    : aAng > 78
                    ? input.tCnt > 1 ? 0.16 : 0
                    : Math.max(0.24, Math.cos((aAng * Math.PI) / 180) ** 1.65);
        }

        const aff = safeWeaponAffinity(w.kind);
        const isWireInfused = checkWireInfused(w, def, aff);
        const dmgEl: Element | null = isWireInfused ? "lightning" : aff.element;

        // Target-matched hits & multi-target pack factor
        let targetHits = Math.max(1, st.hits || 1);
        let packMul = 1;
        if (def.mobHit?.targets) {
            targetHits = 1;
            if (input.tCnt > 1 && st.penetration) {
                packMul = Math.min(input.tCnt, def.mobHit.targets, fullHits(st.penetration / targetWear));
            }
        } else if (st.penetration !== null && st.hits > 0 && def.id !== "factory") {
            const touchBullet = isDirectTouchBullet(def);
            const wear = touchBullet ? targetWear : Math.max(5, targetWear);
            const penHits = def.disc ? Math.min(2, fullHits(st.penetration / wear)) : fullHits(st.penetration / wear);
            if (touchBullet && st.bulletSpeedPerTick) {
                const bodyCap = Math.max(1, Math.ceil((2.15 * tRadius) / Math.max(4, st.bulletSpeedPerTick)));
                targetHits = Math.min(penHits, bodyCap);
                if (input.tCnt > 1) {
                    packMul = Math.min(input.tCnt, Math.max(1, penHits / Math.max(1, targetHits)));
                }
            } else {
                targetHits = penHits;
                const dRec = def as unknown as Record<string, unknown>;
                if (input.tCnt > 1 && AOE_PACK_KEYS.some((k) => Boolean(dRec[k]))) {
                    packMul = 2.15;
                }
            }
        }

        const vulnMul = 1 + acidVuln + coreVuln + (isSummon && hasPheromone ? 0.3 : 0);
        const atkMul = 1 + coreAtkBoost;

        if (w.kind === "hourglass" && st.totalFireRatePerSec) {
            const resHg = elementResistanceMultiplier(tRarity, isBoss ? tSpecies : null, "wind", pierce);
            bestHourglass = {
                shot: st.shotDamage * atkMul * vulnMul * elemDmgMul * resHg * dpMul * duelMul,
                period: Math.max(2.5, 1 / st.totalFireRatePerSec),
            };
        }

        if (dmgEl === null) {
            // Exact physical settlement: (perHit * boosts * Superconduct * Crit * Duel - effHardness) * dpMul
            let weaponDps = 0;
            if (def.id === "factory" && st.gun && def.gun) {
                const gunScale = def.rarities[w.rarity].drone?.gunScale ?? 1;
                const bulletRaw = 28 * def.gun.dmg * gunScale * expedition.damage[w.rarity];
                const gunPen = (st.gun.shotDamage / Math.max(1e-6, bulletRaw)) * (EXPEDITION.species.square.damage * EXPEDITION.damage[w.rarity]);
                const mHits = Math.min(fullHits(gunPen / targetWear), Math.max(1, Math.ceil((2.1 * tRadius) / 25)));
                const preHard = bulletRaw * atkMul * vulnMul * (hasSuperconduct ? 1.4 : 1) * physCritMul * duelMul;
                const afterHard = Math.max(0, preHard - effHard);
                weaponDps = afterHard * dpMul * mHits * st.gun.fireRatePerSec * (st.droneCount ?? 1) * aimFactor;
            } else {
                const perTouchRaw = (st.shotDamage || 0) / Math.max(1, st.hits || 1);
                const preHard = perTouchRaw * atkMul * vulnMul * (hasSuperconduct ? 1.4 : 1) * physCritMul * duelMul;
                const afterHard = Math.max(0, preHard - effHard);
                const rate = def.wind
                    ? 25 / Math.max(st.reloadTicks ?? 25, def.wind.ticks)
                    : (st.totalFireRatePerSec ?? (def.kind === "drone" ? (st.droneCount ?? 1) * 0.85 : 0));
                weaponDps = afterHard * dpMul * targetHits * Math.max(1, st.volley) * Math.max(1, st.passes) * rate * aimFactor * packMul;
            }
            physSettled += weaponDps;
            if (isSummon) summonDirectTotal += weaponDps;
        } else {
            // Exact elemental settlement: bypasses hardness, applies piecewise resistance + Pierce
            const resMul = elementResistanceMultiplier(tRarity, isBoss ? tSpecies : null, dmgEl, pierce);
            const perTouchRaw = (st.shotDamage || 0) / Math.max(1, st.hits || 1);
            const origDot = (def.rarities[w.rarity].special?.poisonDamageRatio ?? 0) + (def.flame?.burn ?? 0);
            const effDot = immunePoison ? 0 : origDot;
            const rate = def.wind
                ? 25 / Math.max(st.reloadTicks ?? 25, def.wind.ticks)
                : (st.totalFireRatePerSec ?? (def.kind === "drone" ? (st.droneCount ?? 1) * 0.95 : 0));
            const baseCycle = (st.shotDamage || 0) * Math.max(1, st.volley) * Math.max(1, st.passes) * Math.max(1e-6, st.totalFireRatePerSec ?? rate);
            const shapeFactor = st.damagePerSec > 0 && baseCycle > 0 ? Math.max(0.25, st.damagePerSec / baseCycle - origDot) : 1;
            const weaponDps =
                perTouchRaw * targetHits * (shapeFactor + effDot) *
                atkMul * vulnMul * elemDmgMul * resMul * dpMul * duelMul *
                Math.max(1, st.volley) * Math.max(1, st.passes) * rate * aimFactor * packMul;
            elemSettled[dmgEl] += weaponDps;
            if (isSummon) summonDirectTotal += weaponDps;

            const effAff = isWireInfused ? safeWeaponAffinity("wiregun:shot") : aff;
            const hitRate = def.kind === "drone"
                ? Math.max(0.6, (st.droneCount ?? 2) * 0.95)
                : (st.totalFireRatePerSec ?? 1) * Math.min(3, Math.max(1, st.volley));
            const baseApp = !effAff.element || effAff.units <= 0
                ? 0
                : effAff.ticks <= 0
                ? hitRate * effAff.units
                : ((1 + Math.floor((hitRate * (effAff.ticks / 25)) / Math.max(1, effAff.hits))) / (effAff.ticks / 25)) * effAff.units;
            const rApp = baseApp * aimFactor;
            if (rApp > 0) {
                appRates[dmgEl] += rApp;
                rxBaseWeighted[dmgEl] += rApp * (EXPEDITION_RX_BASE * EXPEDITION.damage[w.rarity]);
                elemGroups[dmgEl].add(effAff.group || w.kind);
            }
        }
    }

    // Style filter compliance
    const totalElemDirect = Object.values(elemSettled).reduce((a, b) => a + b, 0);
    if (input.style === "physical" && (totalElemDirect > 0 || wireInfusedCount > 0)) return null;
    if (input.style === "elemental" && physSettled > totalElemDirect * 0.15) return null;
    if (input.style === "summon" && summonCount === 0) return null;
    if (input.style === "hybrid") {
        const ok = (hasSuperconduct && physSettled > 0) || wireInfusedCount > 0 || (physSettled > 0 && totalElemDirect > 0);
        if (!ok) return null;
    }
    if (input.style === "elemental" && input.elFoc !== "any") {
        const rSet = new Set(reactions);
        if (input.elFoc === "amp" && !rSet.has("vaporize") && !rSet.has("melt")) return null;
        if (input.elFoc === "quicken" && !rSet.has("quicken")) return null;
        if (input.elFoc === "bloom" && !rSet.has("bloom") && !rSet.has("hyperbloom") && !rSet.has("burgeon")) return null;
        if (input.elFoc === "crowd" && !rSet.has("swirl") && !rSet.has("charged") && !rSet.has("overload") && !rSet.has("freeze")) return null;
    }

    // Bandage multi-target direct share & Hourglass post-hardness direct replay
    let directTotal = physSettled + totalElemDirect;
    if (hasBandage && input.tCnt > 1) {
        directTotal *= 1.306;
    }
    if (bestHourglass && directTotal > 0) {
        const replayPerCycle = Math.min(directTotal * 2.5 * 0.35, 1.4 * bestHourglass.shot);
        directTotal += replayPerCycle / bestHourglass.period;
    }
    if (marsTurretShare > 0) {
        directTotal *= 1 + marsTurretShare;
    }

    // Exact Server Reaction Settlement (EXPEDITION_RX_BASE = 24 * damage[r], piecewise resistance, per-group vs tank buckets)
    const meanBase = (el: Element) =>
        appRates[el] > 0 ? rxBaseWeighted[el] / appRates[el] : EXPEDITION_RX_BASE * EXPEDITION.damage[tRarity];
    const settledRxUnit = (trigEl: Element, dmgElement: Element | null, rx: Reaction) =>
        meanBase(trigEl) * elemDmgMul * (1 + acidVuln + coreVuln) * dpMul * duelMul *
        elementResistanceMultiplier(tRarity, isBoss ? tSpecies : null, dmgElement, pierce, rx);

    let reactionDps = 0;
    const packAoE = input.tCnt > 1 ? 2.1 : 1;

    if (appRates.water > 0 && appRates.fire > 0) {
        const paired = Math.min(appRates.water, appRates.fire);
        const cov = Math.min(1, paired / Math.max(0.5, Math.max(appRates.water, appRates.fire) * 0.65));
        const trigEl: Element = appRates.water <= appRates.fire ? "water" : "fire";
        reactionDps +=
            (elemSettled.water * 0.78 + elemSettled.fire * 0.46) * cov +
            Math.min(BUCKET_CAP_PER_SEC, paired) * 3.0 * settledRxUnit(trigEl, trigEl, "vaporize");
    }
    if (appRates.ice > 0 && appRates.fire > 0) {
        const paired = Math.min(appRates.ice, appRates.fire);
        const cov = Math.min(1, paired / Math.max(0.5, Math.max(appRates.ice, appRates.fire) * 0.65));
        const trigEl: Element = appRates.fire <= appRates.ice ? "fire" : "ice";
        reactionDps +=
            (elemSettled.fire * 0.78 + elemSettled.ice * 0.44) * cov +
            Math.min(BUCKET_CAP_PER_SEC, paired) * 3.0 * settledRxUnit(trigEl, trigEl, "melt");
    }
    if (appRates.fire > 0 && appRates.lightning > 0) {
        const buckets = Math.max(1, elemGroups.fire.size + elemGroups.lightning.size - 1);
        const procs = Math.min(BUCKET_CAP_PER_SEC * buckets, Math.min(appRates.fire, appRates.lightning) * 1.15);
        const trigEl: Element = appRates.fire <= appRates.lightning ? "fire" : "lightning";
        reactionDps += procs * 4.0 * settledRxUnit(trigEl, "fire", "overload") * packAoE;
    }
    if (appRates.ice > 0 && appRates.lightning > 0) {
        const buckets = Math.max(1, elemGroups.ice.size + elemGroups.lightning.size - 1);
        const procs = Math.min(BUCKET_CAP_PER_SEC * buckets, Math.min(appRates.ice, appRates.lightning) * 1.1);
        const trigEl: Element = appRates.ice <= appRates.lightning ? "ice" : "lightning";
        reactionDps += procs * 3.0 * settledRxUnit(trigEl, "ice", "superconduct") * packAoE;
    }
    if (appRates.water > 0 && appRates.lightning > 0) {
        const procs = Math.min(BUCKET_CAP_PER_SEC, Math.min(2.3, Math.min(appRates.water, appRates.lightning) * 1.2));
        reactionDps += procs * 3.0 * settledRxUnit("lightning", "lightning", "charged") * (input.tCnt > 1 ? 2.35 : 1);
    }
    if (appRates.lightning > 0 && appRates.grass > 0) {
        reactionDps +=
            Math.min(BUCKET_CAP_PER_SEC, appRates.lightning) * 1.15 * settledRxUnit("lightning", "lightning", "aggravate") +
            Math.min(BUCKET_CAP_PER_SEC, appRates.grass) * 1.25 * settledRxUnit("grass", "grass", "spread");
    }
    if (appRates.water > 0 && appRates.grass > 0) {
        const coreGen = Math.min(appRates.water, appRates.grass * 2) * 0.85;
        if (appRates.lightning > 0) {
            // beta.80: Player Hyperbloom vs mobs/dummies has no 0.5s/2-hit cap!
            reactionDps += Math.min(8, coreGen) * 3.0 * settledRxUnit("lightning", "grass", "hyperbloom");
        } else if (appRates.fire > 0) {
            reactionDps += Math.min(BUCKET_CAP_PER_SEC, coreGen) * 3.0 * settledRxUnit("fire", "grass", "burgeon") * packAoE;
        } else {
            reactionDps += Math.min(BUCKET_CAP_PER_SEC, coreGen) * 2.0 * settledRxUnit("water", "grass", "bloom") * (input.tCnt > 1 ? 1.8 : 1);
        }
    }
    if (appRates.wind > 0) {
        const phecOrder: Element[] = ["fire", "water", "lightning", "ice"];
        const bestPhec = phecOrder.filter((e) => appRates[e] > 0).sort((a, b) => appRates[b] - appRates[a])[0];
        if (bestPhec) {
            const buckets = Math.max(1, elemGroups.wind.size);
            const procs = Math.min(BUCKET_CAP_PER_SEC * buckets, Math.min(appRates.wind, appRates[bestPhec]));
            reactionDps += procs * 1.5 * settledRxUnit("wind", bestPhec, "swirl") * (input.tCnt > 1 ? 2.4 : 1);
        }
    }
    if (!immunePoison && appRates.fire > 0 && appRates.grass > 0) {
        reactionDps += 1.0 * settledRxUnit("fire", "fire", "burn") * (input.tCnt > 1 ? 1.65 : 1);
    }
    if (!immuneFreeze && appRates.water > 0 && appRates.ice > 0 && elemSummary.hasBlunt) {
        reactionDps += Math.min(1.0, Math.min(appRates.water, appRates.ice) * 0.45) * 3.0 * settledRxUnit("ice", null, "shatter");
    }

    let effectiveDps = directTotal + reactionDps;

    // War Drum + Edgerunner + Hot Hands reload tempo scaling (via Kill Stacks or Body Count cumulative damage)
    const maxWeaponR = highestBarrel(weapons);
    const bcThreshold = 3000 * EXPEDITION.damage[maxWeaponR];
    const stackCoverage =
        input.stacks === "stacks"
            ? 1
            : eff.rules.bodycount
            ? Math.min(1, effectiveDps / Math.max(1, bcThreshold * 0.42))
            : 0;
    if (stackCoverage > 0) {
        const drumMul = 1 + ((5 * drumPctSum) / 100) * stackCoverage;
        const frenzyHotMul =
            1 +
            ((val.totalFp > fpCap && eff.rules.edgerunner ? 0.2 : 0) + (eff.rules.hot ? 0.15 : 0)) * stackCoverage;
        const rawTempo = drumMul * frenzyHotMul;
        // Direct DPS scales nearly 1:1 with reload rate; capped single-bucket reactions scale partially
        const directShare = effectiveDps > 0 ? directTotal / effectiveDps : 0.7;
        effectiveDps *= 1 + (rawTempo - 1) * (0.45 + 0.5 * directShare);
    }

    const model = tankModel(weapons);
    if (model) {
        if (model.id === "penta") effectiveDps *= 1.08;
        else if (model.id === "overlord") effectiveDps *= 1.1;
        else if (model.id === "twin") effectiveDps *= 1.05;
        else if (model.id === "triplet") effectiveDps *= 1.05;
        else if (model.id === "booster") effectiveDps *= input.posture === "skirmish" ? 1.1 : 1.04;
        else if (model.id === "octo" || model.id === "quad") effectiveDps *= input.posture === "allAround" ? 1.12 : 1.02;
        else effectiveDps *= 1.04;
    }

    const recoil = loadoutRecoil(weapons, talents);
    const rec = Math.round(recoil.strength);
    const spdKey = `${core}:${level}:${model?.id ?? "-"}`;
    let topSpd = tPack.topSpds.get(spdKey);
    if (topSpd === undefined) {
        topSpd = Math.round(computeTankStats(core, weapons, talents, level, expedition).maxSpeedPerSec);
        tPack.topSpds.set(spdKey, topSpd);
    }
    const recCap =
        input.recMode === "move"
            ? topSpd
            : input.recMode === "p120"
            ? 120
            : input.recMode === "p450"
            ? 450
            : input.recMode === "custom"
            ? Math.max(0, Math.round(input.maxRec))
            : Infinity;
    if (rec > recCap) return null;

    const lockedPct = Math.round(val.lockedHealth * 100);
    const lateralPenalty = (Math.abs(recoil.y) > 8 ? 0.95 : 1) * (input.recMode === "auto" && rec > topSpd * 1.65 ? 0.98 : 1);
    const overloadDiscount = input.bud === "overload" ? 1 - val.lockedHealth * 0.08 : 1 - val.lockedHealth * 0.5;
    const summonBonus = input.style === "summon" && combatCount > 0 ? 0.75 + 0.45 * (summonCount / combatCount) : 1;
    const utilDpsBonus = utilityScore * EXPEDITION.damage[tRarity] * 0.12;

    const score = (effectiveDps * lateralPenalty * summonBonus + utilDpsBonus) * overloadDiscount;
    const recSurvMul = rec <= topSpd ? 1.03 : 0.94;
    const survivalScore =
        effectiveDps * (1 - val.lockedHealth * 0.55) * recSurvMul + utilityScore * EXPEDITION.damage[tRarity] * 1.1;

    const combatKinds = weapons.filter((w) => !isFunctionPiece(w.kind)).map((w) => w.kind).sort().join("+");
    const signature = `${core}|${combatKinds}|${model?.id ?? "-"}|${reactions.slice(0, 3).join(",")}`;

    return {
        build: {
            roleKey: "maxDps",
            core,
            unitId,
            weapons,
            talents: [...talents],
            edps: Math.max(0, Math.round(effectiveDps)),
            usedFp: val.totalFp,
            fpCap,
            lockPct: lockedPct,
            rec,
            topSpd,
            needsTalent: val.totalFp > curLim || val.functionsUsed > functionPlaces(level, curTal),
            reactions,
            model,
            wireCnt: wireInfusedCount,
            sunderPct: Math.round(dpShred * 100),
            acidPct: Math.round(acidVuln * 100),
            phero: hasPheromone && summonDirectTotal > 0,
            tRarity,
            tDp: Math.round(baseDP),
            tRes: Math.round(mobBaseElementResistance(tRarity) * 100),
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
    core: CoreId,
    useDrums: boolean,
    mustFuncs: readonly PoolItem[],
    forceThrusters = false
): PoolItem[] {
    const chosen: PoolItem[] = [...mustFuncs];
    if (chosen.length >= funcCap || fpLeft < 0 || funcPool.length === 0) return chosen.slice(0, funcCap);
    const counts = new Map(remainingCounts);
    const kindUsed = new Map<WeaponId, number>();
    for (const mf of chosen) kindUsed.set(mf.kind, (kindUsed.get(mf.kind) ?? 0) + 1);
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

    if ((forceThrusters || posture === "skirmish") && funcCap - chosen.length >= 1) {
        for (const th of funcPool.filter((f) => f.kind === "thruster")) {
            while ((kindUsed.get("thruster") ?? 0) < 2 && take(th)) { /* up to 2 */ }
        }
    }

    const rankFunc = (f: PoolItem): number => {
        let base = f.rarity * 12;
        if (f.kind === "crest") base += 105;
        else if (f.kind === "wardrum") base += useDrums ? 102 : 64;
        else if (f.kind === "shieldplate") base += BRAWLER_CORES.has(core) ? 90 : 72;
        else if (f.kind === "fang") base += 82;
        else if (f.kind === "thruster") base += posture === "skirmish" ? 98 : 68;
        else if (f.kind === "interceptor") base += 76;
        else if (f.kind === "nanobots" || f.kind === "repairbeam") base += 66;
        else if (f.kind === "magnet") base += 54;
        else if (f.kind === "spikes") base += BRAWLER_CORES.has(core) ? 70 : 30;
        return base;
    };

    const ordered = [...funcPool].sort((a, b) => rankFunc(b) - rankFunc(a));
    for (const item of ordered) {
        if (chosen.length >= funcCap) break;
        while (chosen.length < funcCap && take(item)) { /* fill */ }
    }
    return chosen;
}

function solveForSingleCore(
    input: RecommendInput,
    core: CoreId,
    unitId: string | null,
    level: number,
    storyPoints: number,
    curTal: readonly string[]
): ScoredCandidate[] {
    const { baseCap, curLim, maxOv } = computeRecommendFpBounds(core, level, storyPoints, curTal);
    const maxFp =
        input.bud === "safe"
            ? baseCap
            : input.bud === "overload"
            ? maxOv
            : Math.max(1, Math.min(maxOv, Math.round(input.customFp || baseCap)));

    const pool = buildCandidatePool(input, core, level, maxFp);
    const baseCounts = new Map<string, number>(pool.map((p) => [p.key, p.count]));

    // Resolve mandatory must-include weapons first
    const mandatoryBarrels: PoolItem[] = [];
    const mandatoryFuncs: PoolItem[] = [];
    for (const [reqKind, reqCnt] of input.must) {
        if (reqCnt <= 0) continue;
        let needed = reqCnt;
        const matches = pool.filter((p) => p.kind === reqKind);
        for (const m of matches) {
            const avail = Math.min(needed, baseCounts.get(m.key) ?? 0);
            for (let i = 0; i < avail; i++) {
                if (m.isFunc) mandatoryFuncs.push(m);
                else mandatoryBarrels.push(m);
            }
            baseCounts.set(m.key, (baseCounts.get(m.key) ?? 0) - avail);
            needed -= avail;
            if (needed <= 0) break;
        }
        if (needed > 0) return [];
    }
    const mandatoryFp = [...mandatoryBarrels, ...mandatoryFuncs].reduce((s, p) => s + p.fp, 0);
    if (mandatoryFp > maxFp || mandatoryBarrels.length > MAX_MOUNTED_WEAPONS) return [];

    const combatPool = pool.filter((p) => !p.isFunc && (baseCounts.get(p.key) ?? 0) > 0 && (
        input.style === "physical"
            ? p.affinity.element === null
            : input.style === "elemental"
            ? p.affinity.element !== null
            : true
    ));
    const funcPool = pool.filter((p) => p.isFunc);

    const pts = talentPointsAtLevel(level, storyPoints);
    const maxFuncSlots = pts >= 14 ? functionPlaces(level, ["overload.1", "overload.2", "expansion"]) : functionPlaces(level, curTal);
    const stdFuncSlots = functionPlaces(level, []);
    if (mandatoryFuncs.length > maxFuncSlots) return [];

    const useDrums = input.stacks === "stacks" || pts >= 55;
    const evaluated: ScoredCandidate[] = [];
    const seenLayouts = new Set<string>();

    const tryCommit = (extraBarrels: readonly PoolItem[], mode: LayoutMode = "converge", allowExpansion = false) => {
        const barrels = [...mandatoryBarrels, ...extraBarrels];
        if (barrels.length > MAX_MOUNTED_WEAPONS) return;
        if (barrels.length === 0 && mandatoryFuncs.every((f) => f.kind !== "spikes") && funcPool.every((f) => f.kind !== "spikes")) return;

        const rem = new Map(baseCounts);
        for (const b of extraBarrels) {
            const left = (rem.get(b.key) ?? 0) - 1;
            if (left < 0) return;
            rem.set(b.key, left);
        }
        const usedFp = barrels.reduce((s, b) => s + b.fp, 0) + mandatoryFuncs.reduce((s, f) => s + f.fp, 0);
        if (usedFp > maxFp) return;

        const fCap = Math.max(mandatoryFuncs.length, allowExpansion ? maxFuncSlots : stdFuncSlots);
        const commitWithFuncs = (funcs: readonly PoolItem[], m: LayoutMode) => {
            const laidOut = layoutWeapons(barrels, funcs, input.posture, m, input.stag);
            if (!laidOut) return;
            const layoutKey = laidOut.map((w) => `${w.kind}:${w.rarity}@${w.mount ?? "b"}:${w.aim ?? "a"}:${w.delay ?? 0}`).join("|");
            if (seenLayouts.has(layoutKey)) return;
            seenLayouts.add(layoutKey);
            const scored = evaluateCandidate(input, core, unitId, level, storyPoints, curTal, laidOut, baseCap, curLim);
            if (scored) evaluated.push(scored);
        };

        const stdFuncs = pickFunctionalAddons(funcPool, rem, maxFp - usedFp, fCap, input.posture, core, useDrums, mandatoryFuncs, false);
        commitWithFuncs(stdFuncs, mode);
        if (input.recMode !== "auto") {
            if (funcPool.some((f) => f.kind === "thruster")) {
                const thFuncs = pickFunctionalAddons(funcPool, rem, maxFp - usedFp, fCap, input.posture, core, useDrums, mandatoryFuncs, true);
                commitWithFuncs(thFuncs, mode);
            }
            if (mode === "converge" && barrels.length >= 2 && (input.recMode === "p120" || (input.recMode === "custom" && input.maxRec <= 240))) {
                commitWithFuncs(stdFuncs, "even");
            }
        }
    };

    const fillAroundSeed = (seed: readonly PoolItem[], allowedFilter: (item: PoolItem) => boolean, mode: LayoutMode = "converge") => {
        const current = [...seed];
        const rem = new Map(baseCounts);
        let fp = mandatoryFp;
        let footprintSum = mandatoryBarrels.reduce((s, b) => s + b.footprint + 2, 0);
        for (const s of current) {
            const left = (rem.get(s.key) ?? 0) - 1;
            if (left < 0) return;
            rem.set(s.key, left);
            fp += s.fp;
            footprintSum += s.footprint + 2;
        }
        if (fp > maxFp || mandatoryBarrels.length + current.length > MAX_MOUNTED_WEAPONS) return;

        const candidates = combatPool.filter(allowedFilter);
        for (const item of candidates) {
            while (
                mandatoryBarrels.length + current.length + 2 <= MAX_MOUNTED_WEAPONS &&
                (rem.get(item.key) ?? 0) >= 2 &&
                fp + item.fp * 2 <= maxFp &&
                footprintSum + (item.footprint + 2) * 2 <= 332
            ) {
                current.push(item, item);
                rem.set(item.key, (rem.get(item.key) ?? 0) - 2);
                fp += item.fp * 2;
                footprintSum += (item.footprint + 2) * 2;
            }
        }
        for (const item of candidates) {
            if (
                mandatoryBarrels.length + current.length + 1 <= MAX_MOUNTED_WEAPONS &&
                (rem.get(item.key) ?? 0) >= 1 &&
                fp + item.fp <= maxFp &&
                footprintSum + item.footprint + 2 <= 338
            ) {
                current.push(item);
                rem.set(item.key, (rem.get(item.key) ?? 0) - 1);
                fp += item.fp;
                footprintSum += item.footprint + 2;
            }
        }
        tryCommit(current, mode, maxFuncSlots > stdFuncSlots);
        if (maxFuncSlots > stdFuncSlots && input.bud === "safe") {
            tryCommit(current, mode, false);
        }
    };

    if (mandatoryBarrels.length > 0) {
        fillAroundSeed([], () => true);
    }

    // 1. Multiplier-Support Seeding (Acid Sprayer +18~32% vuln, Sunder -DP/hardness, Pheromone +30% summon, Hourglass, Bandage)
    const bestOf = (k: WeaponId) => combatPool.find((p) => p.kind === k);
    const acid = bestOf("acidsprayer");
    const sunder = bestOf("sunder");
    const phero = bestOf("pheromone");
    const hourglass = bestOf("hourglass");
    const bandage = input.tCnt > 1 ? bestOf("bandage") : undefined;
    const cheapIce = bestOf("fogcannon") ?? bestOf("frost") ?? bestOf("snowcannon") ?? bestOf("rimewheel");
    const cheapLight = bestOf("arccoil") ?? bestOf("lightningrod") ?? bestOf("autodrone") ?? bestOf("dronebay");

    const supportSeeds: PoolItem[][] = [];
    if (acid) supportSeeds.push([acid]);
    if (sunder) supportSeeds.push([sunder]);
    if (acid && sunder) supportSeeds.push([acid, sunder]);
    if (acid && cheapIce && cheapLight && input.style !== "physical") supportSeeds.push([acid, cheapIce, cheapLight]);
    if (sunder && cheapIce && cheapLight && input.style !== "physical") supportSeeds.push([sunder, cheapIce, cheapLight]);
    if (acid && sunder && cheapIce && cheapLight && input.style !== "physical") supportSeeds.push([acid, sunder, cheapIce, cheapLight]);
    if (phero) supportSeeds.push([phero], ...(acid ? [[phero, acid]] : []));
    if (hourglass) supportSeeds.push([hourglass], ...(acid ? [[hourglass, acid]] : []));
    if (bandage) supportSeeds.push([bandage], ...(acid ? [[bandage, acid]] : []));

    for (const sup of supportSeeds) {
        const hasPh = sup.some((s) => s.kind === "pheromone");
        fillAroundSeed(sup, (c) => (hasPh ? isSummonWeapon(c.kind, c.def) : c.kind !== "sunder" && c.kind !== "acidsprayer" && c.kind !== "pheromone"));
    }

    const fast = Boolean(input.bestC);

    // 2. Homogeneous & TankModel Specialists (Twin, Triplet, Penta, Overlord, Octo, Quad)
    const modelPool = input.style === "summon"
        ? combatPool.filter((p) => isSummonWeapon(p.kind, p.def))
        : combatPool;
    for (const item of modelPool.slice(0, fast ? 9 : 14)) {
        const maxCnt = Math.min(baseCounts.get(item.key) ?? 0, MAX_MOUNTED_WEAPONS - mandatoryBarrels.length);
        for (let cnt = 1; cnt <= maxCnt; cnt++) {
            if (mandatoryFp + item.fp * cnt > maxFp) break;
            const group = Array<PoolItem>(cnt).fill(item);
            const totalN = mandatoryBarrels.length + cnt;
            if (totalN >= 5 && totalN <= 7) tryCommit(group, "penta", maxFuncSlots > stdFuncSlots);
            if (totalN === 4 && mandatoryBarrels.length === 0 && (item.kind === "dronebay" || item.kind === "autodrone")) tryCommit(group, "even", maxFuncSlots > stdFuncSlots);
            if (totalN === 4 && input.posture === "allAround") tryCommit(group, "quad", maxFuncSlots > stdFuncSlots);
            if (totalN === 8) tryCommit(group, "even", maxFuncSlots > stdFuncSlots);
            tryCommit(group, input.posture === "allAround" && totalN >= 4 ? "even" : "converge", maxFuncSlots > stdFuncSlots);
            if (cnt <= (fast ? 2 : 4) && mandatoryFp + item.fp * cnt < maxFp - 1) {
                fillAroundSeed(group, (c) => c.key !== item.key);
            }
        }
    }

    // 3. Multi-Group Elemental Reaction Pairs & Trios (including Acid Sprayer as Water primer!)
    if (input.style !== "physical") {
        const byEl = new Map<Element, PoolItem[]>();
        for (const p of combatPool) {
            if (!p.affinity.element) continue;
            const arr = byEl.get(p.affinity.element) ?? [];
            if (arr.length < 5) arr.push(p);
            byEl.set(p.affinity.element, arr);
        }
        if (acid && !(byEl.get("water") ?? []).includes(acid)) {
            byEl.set("water", [acid, ...(byEl.get("water") ?? []).slice(0, 4)]);
        }
        const pairs: [Element, Element][] = [
            ["water", "fire"], ["ice", "fire"], ["lightning", "grass"], ["water", "grass"],
            ["fire", "lightning"], ["water", "lightning"], ["wind", "lightning"], ["ice", "lightning"],
        ];
        const pairCap = fast ? 2 : 3;
        for (const [e1, e2] of pairs) {
            for (const a of (byEl.get(e1) ?? []).slice(0, pairCap)) {
                for (const b of (byEl.get(e2) ?? []).slice(0, pairCap)) {
                    if (mandatoryFp + a.fp + b.fp > maxFp) continue;
                    fillAroundSeed([a, b], (c) => c.affinity.element === e1 || c.affinity.element === e2);
                    if (sunder && mandatoryFp + a.fp + b.fp + sunder.fp <= maxFp) {
                        fillAroundSeed([sunder, a, b], (c) => c.affinity.element === e1 || c.affinity.element === e2);
                    }
                }
            }
        }
        const waters = (byEl.get("water") ?? []).slice(0, 2);
        const grasses = (byEl.get("grass") ?? []).slice(0, 2);
        const trigs = [...(byEl.get("lightning") ?? []).slice(0, fast ? 1 : 2), ...(byEl.get("fire") ?? []).slice(0, fast ? 1 : 2)];
        for (const w of waters) {
            for (const g of grasses) {
                for (const tr of trigs) {
                    if (mandatoryFp + w.fp + g.fp + tr.fp <= maxFp) {
                        fillAroundSeed([w, g, tr], (c) =>
                            c.affinity.element === "water" || c.affinity.element === "grass" || c.affinity.element === tr.affinity.element
                        );
                        if (sunder && mandatoryFp + w.fp + g.fp + tr.fp + sunder.fp <= maxFp) {
                            fillAroundSeed([sunder, w, g, tr], (c) =>
                                c.affinity.element === "water" || c.affinity.element === "grass" || c.affinity.element === tr.affinity.element || c.affinity.element === null
                            );
                        }
                    }
                }
            }
        }
    }

    // 4. Hybrid Superconduct (+Sunder/+Acid) & Wire-Infusion Specialists
    if (input.style === "auto" || input.style === "hybrid") {
        const ices = combatPool.filter((p) => p.affinity.element === "ice").sort((a, b) => a.fp - b.fp || b.appRate - a.appRate).slice(0, fast ? 1 : 2);
        const lights = combatPool.filter((p) => p.affinity.element === "lightning").sort((a, b) => a.fp - b.fp || b.appRate - a.appRate).slice(0, fast ? 1 : 2);
        const physMain = combatPool.filter((p) => p.affinity.element === null).slice(0, 5);
        for (const ic of ices) {
            for (const lt of lights) {
                for (const ph of physMain.slice(0, fast ? 2 : 3)) {
                    const seed = [ic, lt, ph];
                    if (acid && sunder && mandatoryFp + ic.fp + lt.fp + ph.fp + acid.fp + sunder.fp <= maxFp) {
                        fillAroundSeed([...seed, acid, sunder], (c) => c.affinity.element === null);
                    }
                    if (sunder && mandatoryFp + ic.fp + lt.fp + ph.fp + sunder.fp <= maxFp) {
                        fillAroundSeed([...seed, sunder], (c) => c.affinity.element === null);
                    }
                    if (acid && mandatoryFp + ic.fp + lt.fp + ph.fp + acid.fp <= maxFp) {
                        fillAroundSeed([...seed, acid], (c) => c.affinity.element === null);
                    }
                    fillAroundSeed(seed, (c) => c.affinity.element === null);
                }
            }
        }
        for (const wg of combatPool.filter((p) => p.kind === "wiregun").slice(0, fast ? 1 : 2)) {
            for (const ps of physMain.filter((p) => p.def.mountType === "barrel" && p.def.kind !== "drone").slice(0, fast ? 2 : 3)) {
                fillAroundSeed([wg, ps], (c) => c.affinity.element === null && c.def.mountType === "barrel" && c.def.kind !== "drone");
                if (acid) fillAroundSeed([wg, acid, ps], (c) => c.affinity.element === null && c.def.mountType === "barrel");
            }
        }
    }

    // 5. Beam-Search Knapsack (including top multiplier supports + top DPS items)
    interface BeamNode { readonly items: PoolItem[]; readonly fp: number; readonly foot: number; readonly approx: number; }
    let beam: BeamNode[] = [{
        items: [],
        fp: mandatoryFp,
        foot: mandatoryBarrels.reduce((s, b) => s + b.footprint + 2, 0),
        approx: 0,
    }];
    const beamItems: PoolItem[] = [];
    for (const sp of [acid, sunder, phero, hourglass, bandage]) {
        if (sp && !beamItems.includes(sp)) beamItems.push(sp);
    }
    for (const p of modelPool) {
        if (beamItems.length >= (fast ? 11 : 15)) break;
        if (!beamItems.includes(p)) beamItems.push(p);
    }
    for (const item of beamItems) {
        const availMax = baseCounts.get(item.key) ?? 0;
        const nextBeam = [...beam];
        const mulWeight = item.kind === "acidsprayer" || item.kind === "sunder" ? (combatPool[0]?.baseDps ?? item.baseDps) * 0.92 : item.baseDps;
        for (const node of beam) {
            for (const step of [2, 1]) {
                if (step > availMax) continue;
                if ((item.kind === "acidsprayer" || item.kind === "sunder" || item.kind === "pheromone") && step > 1) continue;
                if (mandatoryBarrels.length + node.items.length + step > MAX_MOUNTED_WEAPONS) continue;
                const nFp = node.fp + item.fp * step;
                const nFoot = node.foot + (item.footprint + 2) * step;
                if (nFp > maxFp || nFoot > 334) continue;
                const already = node.items.filter((x) => x.key === item.key).length;
                if (already + step > availMax) continue;
                nextBeam.push({
                    items: [...node.items, ...(step === 2 ? [item, item] : [item])],
                    fp: nFp,
                    foot: nFoot,
                    approx: node.approx + mulWeight * step * (step === 2 ? 1.03 : 1),
                });
            }
        }
        nextBeam.sort((a, b) => b.approx - a.approx);
        beam = nextBeam.slice(0, fast ? 10 : 18);
    }
    for (const node of beam) {
        if (node.items.length > 0 || mandatoryBarrels.length > 0) {
            tryCommit(node.items, input.posture === "allAround" && mandatoryBarrels.length + node.items.length >= 4 ? "even" : "converge", maxFuncSlots > stdFuncSlots);
        }
    }

    // 6. Low-Recoil Specialist Pass when a recoil cap is active
    if (input.recMode !== "auto") {
        const lowRecPool = [...modelPool]
            .filter((p) => p.rec <= 150)
            .sort((a, b) => (b.baseDps / Math.max(30, b.rec)) - (a.baseDps / Math.max(30, a.rec)));
        const fillLow = (seed: readonly PoolItem[]) => {
            const current = [...seed];
            const rem = new Map(baseCounts);
            let fp = mandatoryFp;
            let foot = mandatoryBarrels.reduce((s, b) => s + b.footprint + 2, 0);
            for (const s of current) {
                const left = (rem.get(s.key) ?? 0) - 1;
                if (left < 0) return;
                rem.set(s.key, left);
                fp += s.fp;
                foot += s.footprint + 2;
            }
            if (fp > maxFp || mandatoryBarrels.length + current.length > MAX_MOUNTED_WEAPONS) return;
            for (const item of lowRecPool) {
                if (item.kind === "sunder" || item.kind === "acidsprayer" || item.kind === "pheromone") continue;
                while (
                    mandatoryBarrels.length + current.length + 1 <= MAX_MOUNTED_WEAPONS &&
                    (rem.get(item.key) ?? 0) >= 1 &&
                    fp + item.fp <= maxFp &&
                    foot + item.footprint + 2 <= 336
                ) {
                    current.push(item);
                    rem.set(item.key, (rem.get(item.key) ?? 0) - 1);
                    fp += item.fp;
                    foot += item.footprint + 2;
                }
            }
            tryCommit(current, input.posture === "allAround" && mandatoryBarrels.length + current.length >= 4 ? "even" : "converge", maxFuncSlots > stdFuncSlots);
        };
        fillLow([]);
        if (acid) fillLow([acid]);
        if (sunder) fillLow([sunder]);
        if (acid && sunder) fillLow([acid, sunder]);
        for (const lr of lowRecPool.slice(0, fast ? 4 : 7)) {
            fillLow([lr]);
            if (acid && lr.key !== acid.key) fillLow([acid, lr]);
            if (acid && sunder && lr.key !== acid.key && lr.key !== sunder.key) fillLow([acid, sunder, lr]);
        }
    }

    return evaluated;
}

/** Generate Top 3 differentiated, server-settled loadout recommendations (optionally optimizing across cores). */
export function recommendLoadouts(input: RecommendInput): RecommendedBuild[] {
    const storyPoints = input.storyPoints ?? 0;
    const allEvaluated: ScoredCandidate[] = [];

    if (input.bestC) {
        if (input.source === "owned" && input.ownedUnits && input.ownedUnits.length > 0) {
            // Evaluate best unit per distinct CoreId so multi-duplicate cores don't waste cycles
            const bestByCore = new Map<CoreId, CoreUnit>();
            for (const u of input.ownedUnits) {
                const prev = bestByCore.get(u.core);
                if (!prev || u.level > prev.level) bestByCore.set(u.core, u);
            }
            for (const u of bestByCore.values()) {
                allEvaluated.push(...solveForSingleCore(input, u.core, u.id, u.level, u.storyPoints ?? storyPoints, u.talents));
            }
        } else {
            for (const c of CORES) {
                allEvaluated.push(...solveForSingleCore(input, c.id, null, input.level || DEFAULT_TANK_LEVEL, storyPoints, []));
            }
        }
    } else {
        allEvaluated.push(
            ...solveForSingleCore(input, input.core, input.unitId ?? null, input.level, storyPoints, input.curTal)
        );
    }

    if (allEvaluated.length === 0) return [];

    const isValidBuild = (c: ScoredCandidate) => {
        const u = input.bestC && input.source === "owned" && c.build.unitId
            ? input.ownedUnits?.find((x) => x.id === c.build.unitId)
            : undefined;
        return validateLoadout(
            { core: c.build.core, name: "Rec", weapons: c.build.weapons, talents: c.build.talents },
            u?.level ?? (input.level || DEFAULT_TANK_LEVEL),
            u?.storyPoints ?? storyPoints
        ).valid;
    };

    allEvaluated.sort((a, b) => b.score - a.score);
    const firstValid = allEvaluated.find(isValidBuild);
    if (!firstValid) return [];
    const chosen: ScoredCandidate[] = [firstValid];

    const isDistinctFrom = (cand: ScoredCandidate, list: readonly ScoredCandidate[]): boolean => {
        for (const prev of list) {
            if (cand.signature === prev.signature) return false;
            const kindsA = new Set(cand.build.weapons.filter((w) => !isFunctionPiece(w.kind)).map((w) => w.kind));
            const kindsB = new Set(prev.build.weapons.filter((w) => !isFunctionPiece(w.kind)).map((w) => w.kind));
            let inter = 0;
            for (const k of kindsA) if (kindsB.has(k)) inter++;
            const union = new Set([...kindsA, ...kindsB]).size;
            if (
                cand.build.core === prev.build.core &&
                union > 0 &&
                inter / union >= 0.78 &&
                cand.build.model?.id === prev.build.model?.id
            ) {
                return false;
            }
        }
        return true;
    };

    const synergySorted = [...allEvaluated].sort((a, b) => {
        const syn = (x: RecommendedBuild) =>
            (x.reactions.length > 0 ? 1.1 : 1) *
            (x.sunderPct > 0 || x.acidPct > 0 || x.phero ? 1.12 : 1) *
            (x.model ? 1.08 : 1) *
            (x.wireCnt > 0 ? 1.1 : 1);
        return b.score * syn(b.build) - a.score * syn(a.build);
    });
    for (const cand of synergySorted) {
        if (isDistinctFrom(cand, chosen) && isValidBuild(cand)) {
            chosen.push(cand);
            break;
        }
    }

    const survivalSorted = [...allEvaluated].sort((a, b) => b.survivalScore - a.survivalScore);
    for (const cand of survivalSorted) {
        if (isDistinctFrom(cand, chosen) && isValidBuild(cand)) {
            chosen.push(cand);
            break;
        }
    }

    for (const cand of allEvaluated) {
        if (chosen.length >= 3) break;
        if (!chosen.includes(cand) && isValidBuild(cand)) chosen.push(cand);
    }

    const roles: readonly RecommendRoleKey[] = ["maxDps", "synergy", "balanced"];
    return chosen.slice(0, 3).map((c, idx) => ({
        ...c.build,
        roleKey: roles[idx] ?? "balanced",
    }));
}
