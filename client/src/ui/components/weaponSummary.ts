import {
    BEAST_RADIUS,
    BLADE_SIZE,
    SERVER_TPS,
    WEAPON_BY_ID,
    atRarity,
    barrelCircuitShape,
    computeWeaponStats,
    plateInterceptDamage,
    type Rarity,
    type WeaponComputedStats,
    type WeaponDef,
    type WeaponId,
} from "../../../../shared/src";
import { expedition } from "../../../../shared/src/catalog/multipliers";
import { FIELDS, shownValue, tuneField, type TuneField } from "../../../../shared/src/catalog/tuning";
import { formatCombat, localizeText, t } from "../../i18n";

/**
 * Evaluates `computeWeaponStats` for an arbitrary `WeaponDef` (for example the released catalogue definition)
 * without mutating `shared/`. Restores the live catalogue entry synchronously before returning.
 */
export function weaponStatsForDef(
    kind: WeaponId,
    rarity: Rarity,
    def: WeaponDef,
    mode = expedition
): WeaponComputedStats {
    const live = WEAPON_BY_ID[kind];
    if (def === live) return computeWeaponStats({ kind, rarity }, [], mode);
    const saved = { ...live };
    try {
        Object.assign(live, def);
        return computeWeaponStats({ kind, rarity }, [], mode);
    } finally {
        Object.assign(live, saved);
    }
}

type LineKey = "fp" | "heal" | "thrust" | "dps" | "shot" | "pen" | "poison" | "freeze" | "burn" | "gun" | "count" | "refill" | "rate" | "range"
    | "ram" | "plate" | "arc" | "rest" | "detail";

export interface WeaponLine {
    readonly key: LineKey;
    readonly label: string;
    readonly value: string;
    readonly color: string;
}

const DAMAGE = "#ff9a9a", HEAL = "#8dff8a", POISON = "#d9a3f2", FIRE = "#ffb347", ICE = "#8fe4ff", RATE = "#a6ff8c", PRICE = "#ffc67d", PLAIN = "#c9d3e0";

const amount = (n: number) => formatCombat(n, n >= 100 ? 0 : 1);
const exact = (n: number) => String(n >= 100 ? Math.round(n) : Number(n.toPrecision(3)));
const seconds = (n: number) => t("hangar.statSeconds", { seconds: exact(n) });
const perSecond = (n: number) => t("hangar.statPerSec", { rate: amount(n) });
const shots = (n: number) => t("hangar.statFireRateUnit", { rate: Number(n.toFixed(2)) });

/** The numbers in the rules of a weapon that no other line has. */
const RULES = new Set(["bounce.times", "bounce.damage", "hook.hold", "volley.spreadDeg", "lob.radius", "lob.falloff", "lob.minRange", "growth.slow",
    "growth.slowSec", "field.radius", "field.ticks", "field.slow", "arc.jumps", "arc.reach", "arc.loss", "beam.cap", "laser.charge", "laser.slow",
    "laser.width", "laser.loss", "flame.halfArcDeg", "flame.burnSec", "strip.width", "draw.ticks", "draw.damage", "draw.speed", "draw.pierce", "net.radius", "net.slow",
    "net.slowSec", "blades.count", "blades.every", "blades.rest", "beast.sight", "beast.leash", "plate.delaySec", "plate.regen",
    "pin.delaySec", "pin.direct", "pin.radius", "pin.link", "pin.arc", "sonic.halfArcDeg", "sonic.minTurn", "sonic.maxTurn",
    "wind.width", "wind.ticks", "wind.speed", "wind.range", "wind.slow", "wind.push", "capacitor.radius", "capacitor.cells",
    "capacitor.interval", "capacitor.selfSec", "capacitor.restSec", "rail.idle", "rail.cruise", "rail.dash", "wire.gap", "wire.spread",
    "wire.open", "wire.share", "intercept.ticks", "torpedo.start", "torpedo.full", "torpedo.radius", "torpedo.splash",
    "anchor.radius", "anchor.duration", "anchor.wireSlow", "anchor.slowSec", "mine.arm", "mine.duration", "mine.radius",
    "drill.radius", "drill.delaySec", "disc.boost", "disc.intervalSec", "breaker.stacks", "breaker.duration", "breaker.dp", "breaker.tankDp", "breaker.hardness",
    "fog.radius", "fog.ticks", "fog.freeze", "fog.sight", "fog.interval",
    "crucible.chargeSec", "crucible.minSec", "crucible.power", "crucible.duration", "crucible.burn",
    "split.minRange", "split.blunt", "split.travel", "split.limit", "slab.delaySec", "slab.duration", "slab.health",
    "slag.width", "slag.duration", "slag.intervalSec", "slag.damage", "cinder.duration", "cinder.radius", "cinder.damage", "cinder.limit",
    "heat.start", "heat.peak", "heat.rampSec", "heat.fireSec", "heat.lockSec", "heat.coolSec",
    "recast.halfArcDeg", "recast.reach", "recast.limit", "recast.bonus", "recast.lockSec",
    "tide.minRange", "tide.radius", "tide.surge", "tide.slow", "tide.slowSec",
    "briar.direct", "briar.radius", "briar.duration", "briar.pulse", "briar.burst", "briar.thorns", "briar.thornRange", "briar.thornLimit",
    "fulmin.charges", "fulmin.jumps", "fulmin.arcReach", "fulmin.arcShare", "fulmin.overcharge", "fulmin.overJumps", "fulmin.blastRadius",
    "rime.minRange", "rime.hoverSec", "rime.tickSec", "rime.grindRadius", "rime.freeze", "rime.slow", "rime.slowSec",
    "flare.auraRadius", "flare.auraShare", "flare.delaySec", "flare.innerRadius", "flare.outerRadius", "flare.novaShare", "flare.ringBonus",
    "acid.minRange", "acid.radius", "acid.direct", "acid.duration", "acid.intervalSec", "acid.pool", "acid.vuln",
    "leaf.span", "leaf.sliceIntervalSec", "leaf.sliceShare", "leaf.maxSlices", "leaf.guard",
    "pheromone.duration", "pheromone.vuln", "pheromone.tankVuln",
    "brood.minRange", "brood.direct", "brood.hatchSec", "brood.spawn", "brood.antLifeSec", "brood.sight", "brood.biteShare", "brood.maxBites",
    "sundial.minRange", "sundial.direct", "sundial.radius", "sundial.sweepSec", "sundial.sweep",
    "bandage.linkRadius", "bandage.breakRange", "bandage.duration", "bandage.share", "bandage.maxTargets",
    "scarab.direct", "scarab.fuseSec", "scarab.blastRadius", "scarab.burst", "scarab.hops", "scarab.hopRange", "scarab.hopShare",
    "hourglass.windowSec", "hourglass.replay", "hourglass.cap",
    "frostshard.shards", "frostshard.shardShare", "frostshard.subShards", "frostshard.subShare", "frostshard.freeze", "frostshard.frostbiteSec", "frostshard.slow",
    "voltpulse.zapRadius", "voltpulse.zapIntervalSec", "voltpulse.zapShare", "voltpulse.maxTargets",
    "pyrocore.startRadius", "pyrocore.maxRadius", "pyrocore.durationSec", "pyrocore.intervalSec", "pyrocore.tickShare", "pyrocore.rampPerTick", "pyrocore.maxRamp",
    "hydrojet.pierce", "hydrojet.splashRadius", "hydrojet.splashShare", "hydrojet.trailWidth", "hydrojet.trailDurationSec", "hydrojet.trailDamage", "hydrojet.elemVuln", "hydrojet.elemVulnSec",
    "quakeround.shieldBonus",
    "briarneedle.attackRadius", "briarneedle.durationSec", "briarneedle.intervalSec", "briarneedle.lashShare", "briarneedle.maxTargets",
    "galereaver.pullRadius"]);

function ruleValue(field: TuneField, def: WeaponDef, rarity: Rarity): string {
    const value = shownValue(field, def, rarity);
    return field.unit === "s" ? seconds(value) : `${exact(value)}${field.unit}`;
}

/** What the weapon does, with its numbers from the catalogue: {key} is a value of FIELDS or one of the few that cannot be tuned. */
export function weaponText(def: WeaponDef, rarity: Rarity): string {
    def = atRarity(def, rarity);
    const fixed: Record<string, number | undefined> = { barrels: def.rarities[rarity].barrels.length, autoTargetHalfArcDeg: def.autoTargetHalfArcDeg,
        "torpedo.reference": def.torpedo?.reference, "split.count": def.split?.count };
    return localizeText(def.description).replace(/\{([\w.]+)\}/g, (token, key: string) => {
        const field = tuneField(key), value = field ? shownValue(field, def, rarity) : fixed[key];
        return value === undefined ? token : exact(value);
    });
}

/** Its first clauses, as many as fit on two lines of a tip, and never less than one. */
export function weaponBrief(def: WeaponDef, rarity: Rarity): string {
    const clauses = weaponText(def, rarity).match(/.+?(?:[。；]|[.;](?=\s|$)|$)\s*/g) ?? [];
    const width = (text: string) => text.replace(/[^\x00-\xff]/g, "xx").length;
    let brief = clauses[0] ?? "";
    for (const next of clauses.slice(1)) {
        if (width(brief + next) > 84) break;
        brief += next;
    }
    return brief.trim().replace(/；$/, "。").replace(/;$/, ".");
}

/** What a Repair Beam restores: health per second, or a share of the maximum health. */
function healText({ healPerSec, healShare }: WeaponComputedStats): string | null {
    if (healShare !== null) return t("hangar.statHealShare", { rate: exact(healShare * 100) });
    return healPerSec !== null ? perSecond(healPerSec) : null;
}

/** Everything there is to say about a weapon in numbers, the most important first. Damage is what a Square of its rarity takes. */
export function weaponLines(def: WeaponDef, stats: WeaponComputedStats): WeaponLine[] {
    def = atRarity(def, stats.rarity);
    const { rarity, poison, gun, shotDamage, damagePerSec, damageGrowth } = stats, { drone, special, scope } = def.rarities[rarity];
    const lines: WeaponLine[] = [];
    const add = (key: LineKey, label: string, value: string, color = PLAIN) => { lines.push({ key, label, value, color }); };
    if (stats.fp) add("fp", t("hangar.statFp"), String(stats.fp), PRICE);
    if (stats.bodyDamageBonus) add("ram", t("hangar.statBodyBonus"), `+${amount(stats.bodyDamageBonus)}`, DAMAGE);
    if (def.plate) {
        add("plate", t("hangar.statPlate"), amount(stats.plateHealth ?? 0), ICE);
        add("shot", t("hangar.statPlateIntercept"), amount(plateInterceptDamage("shieldplate", rarity)), ICE);
        add("arc", t("hangar.statPlateArc"), `${2 * def.plate.halfArcDeg}°`, ICE);
        add("rest", t("hangar.statPlateRest"), seconds(def.plate.restSec), RATE);
    }
    if (def.mountType !== "body" && !def.plate) {
        const heal = healText(stats), own = def.draw || !def.growth ? 1 : damageGrowth;
        const grown = (n: number) => own > 1 ? `${amount(n)}–${amount(n * own)}` : amount(n);
        const times = stats.volley * stats.passes, reload = (stats.reloadTicks ?? 0) / SERVER_TPS;
        if (heal) add("heal", t("hangar.statHeal"), heal, HEAL);
        if (def.kind === "thruster") add("thrust", t("hangar.statThrust"), exact(stats.recoil), PRICE);
        else if (def.intercept) add("shot", t("hangar.statIntercept"), amount(stats.damagePerShot!), ICE);
        else add("dps", t("hangar.statDps"), grown(damagePerSec), DAMAGE);
        if (def.capacitor) add("detail", t("hangar.statSoloDps"), amount(shotDamage / Math.max(reload, def.capacitor.cells * def.capacitor.selfSec)), DAMAGE);
        if (gun) {
            const minion = def.id === "factory";
            add("gun", t(minion ? "hangar.statMinionShot" : "hangar.statTrailShot"), amount(gun.shotDamage), DAMAGE);
            add("gun", t(minion ? "hangar.statMinionRate" : "hangar.statTrailRate"), shots(gun.fireRatePerSec), RATE);
        }
        // The flames, a beam and the teeth of a beast do their damage bit by bit
        if (!def.flame && !def.beam && !def.beast && !def.intercept && def.kind !== "thruster") {
            add("shot", t(drone ? "hangar.statRam" : def.blades ? "hangar.statHit" : "hangar.statDamage"),
                times > 1 ? `${grown(shotDamage)} ×${times}` : grown(shotDamage), DAMAGE);
        }
        if (poison) add("poison", t("hangar.statPoison"), t("hangar.statOver", { damage: amount(poison.damage), seconds: exact(poison.sec) }), POISON);
        if (stats.burnPerSec !== null) add("burn", t("hangar.statBurn"), perSecond(stats.burnPerSec), FIRE);
        if (special?.freezePerHit) {
            add("freeze", t("hangar.statFreeze"), t("hangar.statFreezeShots", { count: Math.ceil(100 / special.freezePerHit) }), ICE);
            add("detail", t("hangar.statFreezeHit"), exact(special.freezePerHit));
        }
        if (drone) {
            add("count", t("hangar.statDroneCount"), String(stats.droneCount), RATE);
            add("refill", t("hangar.statRefill"), seconds(reload), RATE);
            add("pen", t("hangar.statLife"), amount((stats.penetration ?? 0) * (def.beast?.hide ?? 1)), ICE);
        } else {
            if (!def.blades) {
                add("rate", t("hangar.statFireRate"), shots(stats.totalFireRatePerSec ?? 0), RATE);
                add("detail", t("hangar.statReload"), seconds(reload));
            }
            add("pen", t("hangar.statPenetration"), amount(stats.penetration ?? 0), ICE);
        }
        if (def.kind !== "thruster" && !def.beast && !def.intercept) add("detail", t("hangar.statHits"), t("hangar.statTimes", { count: stats.hits }));
        if (def.autoTargetRange) add("range", t("hangar.statAutoRange"), exact(def.autoTargetRange));
        else if (stats.range !== null && !def.beast && def.kind !== "thruster") add("range", t("hangar.statRange"), exact(stats.range));
        if (stats.bulletSpeedPerSec !== null) {
            add("detail", t(drone ? "hangar.statMoveSpeed" : "hangar.statBulletSpeed"), t("hangar.statBulletSpeedUnit", { speed: Math.round(stats.bulletSpeedPerSec) }));
        }
        if (def.kind === "trap") add("detail", t("hangar.statStay"), seconds(stats.lifeTicks! / SERVER_TPS));
        if (def.blades) add("detail", t("hangar.statRadius"), exact(def.blades.radius * BLADE_SIZE[rarity]));
        if (def.beast) add("detail", t("hangar.statRadius"), String(BEAST_RADIUS[rarity]));
    }
    for (const field of FIELDS) if (RULES.has(field.key) && field.read(def, rarity)) add("detail", localizeText(field.name), ruleValue(field, def, rarity));
    if (stats.mountType !== "body") {
        if (scope < 1) add("detail", t("hangar.statScope"), `+${exact((1 / scope - 1) * 100)}%`);
        if (stats.recoil > 0 && !drone && def.kind !== "thruster") add("detail", t("hangar.statRecoil"), exact(stats.recoil));
        add("detail", t("hangar.statFootprint"), `${stats.footprint}°`);
    }
    return lines;
}

/** The few numbers of a tip: its price, what one shot does, how much that shot can take and how often it comes. */
export function tipLines(def: WeaponDef, stats: WeaponComputedStats): WeaponLine[] {
    const lines = weaponLines(def, stats);
    // Fire and bites have no damage per shot among the lines, and the shot of a Factory comes from its minions
    if (def.flame || def.beast) lines.push({ key: "shot", label: t(def.beast ? "hangar.statHit" : "hangar.statDamage"), value: amount(stats.shotDamage), color: DAMAGE });
    const keys: LineKey[] = ["fp", "ram", "plate", "arc", "rest", "heal", "thrust"];
    if (!def.plate) keys.push(def.id === "factory" ? "gun" : "shot");
    // What strikes at once has nothing that could be worn down
    if (!def.beam && def.kind !== "thruster" && barrelCircuitShape(def.id) !== "instant") keys.push("pen");
    keys.push("poison", "freeze", "burn", "count", "refill");
    if (!def.beam && def.kind !== "thruster") keys.push("rate");
    return keys.flatMap((key) => lines.find((line) => line.key === key) ?? []);
}

/** The two or three numbers that say the most about it. */
export function mainLines(lines: readonly WeaponLine[]): WeaponLine[] {
    const main: WeaponLine[] = [];
    for (const keys of [["heal", "thrust", "plate", "dps", "ram"], ["poison", "freeze", "burn", "count", "arc", "shot", "dps", "rate"], ["refill", "rest", "range"]]) {
        const line = keys.map(key => lines.find(l => l.key === key && !main.includes(l))).find(Boolean);
        if (line) main.push(line);
    }
    return main;
}
