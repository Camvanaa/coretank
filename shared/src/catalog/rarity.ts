import { PLATE_HEALTH, weaponFV } from "./firepower";
import { FIRE_POINTS } from "./multipliers";
import type { WeaponProfile, WeaponRarityDef } from "./weapons";

export const RARITIES = [
    { id: 0, name: { en: "Common", zh: "普通" }, color: "#7eef6d" },
    { id: 1, name: { en: "Unusual", zh: "不寻常" }, color: "#ffe65d" },
    { id: 2, name: { en: "Rare", zh: "稀有" }, color: "#4d52e3" },
    { id: 3, name: { en: "Epic", zh: "史诗" }, color: "#861fde" },
    { id: 4, name: { en: "Legendary", zh: "传说" }, color: "#de1f1f" },
    { id: 5, name: { en: "Mythic", zh: "神话" }, color: "#1fdbde" },
    { id: 6, name: { en: "Ultra", zh: "究极" }, color: "#ff2b75" },
    { id: 7, name: { en: "Super", zh: "超级" }, color: "#2bffa3" },
] as const;
export type Rarity = (typeof RARITIES)[number]["id"];

// Quantize generated floats so hashes agree across JS engines.
const round = (n: number) => Math.round(n * 100000) / 100000;

// Positions on the v1 profile axis. Preserve muzzle geometry, recoil and impact impulse independently of damage.
const positions = [0.03725290298461914, 0.059604644775390625, 0.095367431640625, 0.152587890625, 0.244140625, 0.390625, 0.625, 1];

function shape(w: WeaponProfile, rarity: Rarity): WeaponRarityDef {
    const anchors = w.anchors;
    const top = anchors[4];
    if (rarity === 7) return { ...top, rarity };
    const fv = (p: typeof top) => weaponFV(w, p);
    const target = fv(top) * positions[rarity];
    const hi = Math.max(1, anchors.findIndex(p => fv(p) >= target));
    const a = anchors[hi - 1], b = anchors[hi];
    const t = Math.max(0, (target - fv(a)) / (fv(b) - fv(a)));
    const mix = (x: number, y: number) => round(x + (y - x) * t);
    const nearest = t < 0.5 ? a : b;
    const base = { rarity, fp: FIRE_POINTS[w.id], footprint: nearest.footprint, scope: 1, barrels: [] };
    if (w.kind === "body") return { ...base, bodyDamage: round(target / 0.35), special: nearest.special };
    if (w.kind === "shield") return { ...base, health: round(target * PLATE_HEALTH) };
    if (a.drone && b.drone) {
        const drone = {
            ...a.drone,
            count: Math.round(mix(a.drone.count, b.drone.count)),
            reload: mix(a.drone.reload, b.drone.reload),
        };
        const factor = target / fv({ ...base, drone });
        return { ...base, drone: w.id === "factory"
            ? { ...drone, gunScale: round(factor) }
            : { ...drone, dmg: round(drone.dmg * factor) } };
    }
    const scope = round(1 - (1 - mix(a.scope, b.scope)) * Math.min(1, target / fv(a)));
    const layers = nearest.barrels.map((layer, i) => {
        if (a.barrels.length !== b.barrels.length) return layer;
        const x = a.barrels[i], y = b.barrels[i];
        return {
            ...layer, size: mix(x.size, y.size), width: mix(x.width, y.width), hp: mix(x.hp, y.hp),
            reload: mix(x.reload, y.reload), scatter: mix(x.scatter, y.scatter), speed: mix(x.speed, y.speed),
            sizeRatio: mix(x.sizeRatio, y.sizeRatio), life: mix(x.life, y.life), recoil: mix(x.recoil, y.recoil),
        };
    });
    const current = fv({ ...base, scope, barrels: layers });
    const view = 1.5 * (1 - scope);
    const factor = (target - view) / (current - view);
    const barrels = layers.map(l => ({ ...l, dmg: round(l.dmg * factor),
        recoil: w.kind === "thruster" ? round(l.recoil * factor) : l.recoil }));
    const footprint = w.kind === "turret" ? 16 : Math.max(8, Math.round(Math.max(...layers.map(l => l.width)) * 0.3));
    // Freeze falls more slowly than power: at the power curve a Common Frost Cannon would never freeze anything.
    const freeze = top.special?.freezePerHit;
    const special = freeze ? { freezePerHit: Math.round(freeze * 1.25 ** (rarity - 7)) } : nearest.special;
    return { ...base, scope, barrels, footprint, special };
}

// Two Legendary Thrusters carry a tank forward against the recoil of a full front of guns.
const THRUST = [1.8, 2.2, 2.8, 3.6, 4.6, 5.4, 6.2, 7];

/** Price utility at Common. Match its sustained output after discrete changes of rate, layers and stock. */
export function generateWeapon(w: WeaponProfile, rarity: Rarity): WeaponRarityDef {
    const common = shape(w, 0), form = rarity ? shape(w, rarity) : common;
    const base = { ...form, fp: FIRE_POINTS[w.id] };
    if (w.kind === "body") return { ...base, bodyDamage: common.bodyDamage };
    if (w.kind === "shield") return { ...base, health: common.health };
    if (form.drone && common.drone) {
        const drone = { ...common.drone, count: form.drone.count, reload: form.drone.reload };
        const factor = weaponFV(w, common) / weaponFV(w, { ...base, drone });
        return { ...base, drone: drone.gunScale === undefined
            ? { ...drone, dmg: round(drone.dmg * factor) }
            : { ...drone, gunScale: round(drone.gunScale * factor), gunPush: form.drone.gunScale ?? 1 } };
    }
    const reference = common.barrels[0];
    const barrels = form.barrels.map(layer => ({
        ...layer, push: layer.dmg, hp: reference.hp, recoil: w.kind === "thruster" ? THRUST[rarity] : layer.recoil,
        dmg: round(reference.dmg * layer.reload / reference.reload * common.barrels.length / form.barrels.length),
    }));
    if (w.kind !== "rocket") return { ...base, barrels };
    const rear = (dmg: number) => (dmg / w.anchors[4].barrels[0].dmg) ** 0.8;
    return { ...base, barrels, rearDamage: round(rear(reference.dmg)), rearPush: round(rear(form.barrels[0].dmg)) };
}
