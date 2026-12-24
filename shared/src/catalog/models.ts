import { angularDistanceDeg, normalizeSignedAngleDeg } from "../loadout/geometry";
import type { LoadoutWeapon } from "../loadout/schema";
import type { LocalizedText } from "./i18n";
import { isFunctionPiece } from "./multipliers";
import type { WeaponId } from "./weapons";

type Rule = "contact" | "droneSpeed" | "trapLife" | "knockback" | "scatter" | "stillVision" | "destroyerPush"
    | "recoil" | "bulletSpeed" | "speed" | "ramming";

export interface TankModel {
    readonly id: string;
    readonly name: LocalizedText;
    readonly condition: string;
    readonly rule: Rule;
    readonly percent: number;
    readonly description: LocalizedText;
}

function model(id: string, zh: string, en: string, condition: string, rule: Rule, percent: number, cn: string, english: string): TankModel {
    const amount = `${percent > 0 ? "+" : "−"}${Math.abs(percent)}%`;
    return { id, name: { zh, en }, condition, rule, percent, description: { zh: `${cn} ${amount}`, en: `${english} ${amount}` } };
}

/** The order is also the priority when more than one model fits. */
export const MODELS: readonly TankModel[] = [
    model("octo", "八向坦克", "Octo Tank", "恰好 8 门炮，朝向依次相隔 45°", "contact", -15, "受到的接触伤害", "Contact damage taken"),
    model("overlord", "霸主", "Overlord", "恰好 4 门炮，全部为无人机舱或自律无人机舱，朝向依次相隔 90°", "droneSpeed", 15, "无人机移动速度", "Drone speed"),
    model("triTrapper", "三向陷阱", "Tri-Trapper", "恰好 3 门炮，全部为陷阱发射器，朝向依次相隔 120°", "trapLife", 25, "陷阱存在时间", "Trap lifetime"),
    model("quad", "十字炮", "Quad Tank", "恰好 4 门炮，朝向前、后、左、右", "knockback", -30, "受到的击退", "Knockback taken"),
    model("penta", "五管炮", "Penta Shot", "至少 5 门炮，全部朝向前方 ±60° 以内，相邻朝向相差 8°–30°", "scatter", -25, "散布", "Spread"),
    model("ranger", "游侠", "Ranger", "1–2 门炮，全部为狙击炮，朝前", "stillVision", 10, "静止 1 秒后视野", "Field of view after 1 s at rest"),
    model("annihilator", "歼灭者", "Annihilator", "1–2 门炮，全部为重炮，朝前", "destroyerPush", 40, "重炮命中的击退", "Destroyer knockback on hit"),
    model("triplet", "三管炮", "Triplet", "恰好 3 门同种炮，都朝前", "recoil", -40, "后坐力", "Recoil"),
    model("twin", "双管炮", "Twin", "恰好 2 门同种炮，都朝前", "bulletSpeed", 10, "子弹速度", "Bullet speed"),
    model("booster", "助推坦克", "Booster", "至少 1 门炮朝前，恰好 2 件推进器装在后方（180° ±45°）", "speed", 5, "移动速度", "Movement speed"),
    model("smasher", "粉碎者", "Smasher", "没有炮，装有尖刺装甲", "ramming", -20, "撞击时自己受到的伤害", "Ramming damage taken"),
];

export function modelFactor(model: TankModel | null, rule: Rule): number {
    return model?.rule === rule ? (100 + model.percent) / 100 : 1;
}

export function projectileSpeedFactor(model: TankModel | null, kind: WeaponId): number {
    if (isFunctionPiece(kind)) return 1;
    if (kind === "dronebay" || kind === "autodrone") return modelFactor(model, "droneSpeed");
    return modelFactor(model, "bulletSpeed");
}

const tolerance = 8;
type Mount = Pick<LoadoutWeapon, "kind" | "aim" | "mount">;

export function tankModel(weapons: readonly Mount[]): TankModel | null {
    const barrels = weapons.filter(w => !isFunctionPiece(w.kind));
    const aims = barrels.map(w => normalizeSignedAngleDeg(w.aim ?? NaN)).sort((a, b) => a - b);
    const n = aims.length;
    const ahead = (aim: number) => Math.abs(aim) <= tolerance;
    const alike = () => barrels.every(w => w.kind === barrels[0].kind) && aims.every(ahead);
    // Include the last gap across the wrap. No direction is privileged on a rotating ring.
    const evenlySpaced = () => aims.every((angle, i) => Math.abs((aims[i + 1] ?? aims[0] + 360) - angle - 360 / n) <= tolerance);
    return MODELS.find(({ rule }) => {
        switch (rule) {
            case "contact": return n === 8 && evenlySpaced();
            case "droneSpeed": return n === 4 && barrels.every(w => w.kind === "dronebay" || w.kind === "autodrone") && evenlySpaced();
            case "trapLife": return n === 3 && barrels.every(w => w.kind === "trapper") && evenlySpaced();
            case "knockback": return n === 4 && [0, 90, 180, 270].every(dir => aims.some(a => angularDistanceDeg(a, dir) <= tolerance));
            case "scatter": return n >= 5 && aims.every((a, i) => Math.abs(a) <= 60 && (!i || (a - aims[i - 1] >= 8 && a - aims[i - 1] <= 30)));
            case "stillVision": return n <= 2 && barrels[0]?.kind === "sniper" && alike();
            case "destroyerPush": return n <= 2 && barrels[0]?.kind === "destroyer" && alike();
            case "recoil": return n === 3 && alike();
            case "bulletSpeed": return n === 2 && alike();
            case "speed": {
                const jets = weapons.filter(w => w.kind === "thruster");
                return aims.some(ahead) && jets.length === 2 && jets.every(w => angularDistanceDeg(w.mount ?? NaN, 180) <= 45);
            }
            case "ramming": return !n && weapons.some(w => w.kind === "spikes");
        }
    }) ?? null;
}
