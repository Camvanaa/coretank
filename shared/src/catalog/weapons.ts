import { RARITIES, generateWeapon, type Rarity } from "./rarity";
import type { LocalizedText } from "./i18n";

export type WeaponId =
    | "cannon"
    | "gunner"
    | "sniper"
    | "machinegun"
    | "destroyer"
    | "hunter"
    | "streamliner"
    | "frost"
    | "venom"
    | "dronebay"
    | "autodrone"
    | "factory"
    | "trapper"
    | "rocket"
    | "autoturret"
    | "thruster"
    | "spikes";

export type { Rarity } from "./rarity";

export type WeaponFormulaKind = "bullet" | "drone" | "trap" | "rocket" | "turret" | "thruster" | "body";

export type WeaponMountType = "barrel" | "turret" | "body";

export type BulletEntityKind = "bullet" | "drone" | "minion" | "trap" | "rocket";

export type BarrelAddonKind = "trapLauncher" | "launcher";

export interface BarrelLayerDef {
    readonly width: number;
    readonly size: number;
    readonly reload: number;
    readonly recoil: number;
    readonly delay: number;
    readonly dmg: number;
    readonly hp: number;
    readonly speed: number;
    readonly scatter: number;
    readonly life: number;
    readonly sizeRatio: number;
}

export interface DroneBayParams {
    readonly count: number;
    readonly reload: number;
    readonly dmg: number;
    readonly hp: number;
    readonly gunScale?: number;
    readonly barrelSize: number;
    readonly barrelWidth: number;
}

export interface WeaponSpecial {
    readonly freezePerHit?: number;
    readonly poisonDamageRatio?: number;
    readonly poisonDurationSec?: number;
    readonly shellVisual?: "smasher" | "spike";
}

export interface WeaponParams {
    /** Stored firepower point cost (derived from formula; manual overrides must stay within +-15% with fpOverrideReason). */
    readonly fp: number;
    readonly fpOverrideReason?: LocalizedText;
    /** Mount angular footprint in degrees (0 for body modules). */
    readonly footprint: number;
    /** View field factor (<= 1; lower sees farther). */
    readonly scope: number;
    readonly barrels: readonly BarrelLayerDef[];
    readonly drone?: DroneBayParams;
    readonly bodyDamage?: number;
    readonly special?: WeaponSpecial;
}

/**
 * Pricing of drone-type weapons (docs/plan/03-weapons.md "定价公式"). A rammed drone dies, so a bay's sustained
 * damage is set by how fast it refills; the stocked drones add one burst.
 */
export interface DronePricingParams {
    /** Bays: FV of one stocked drone per unit of its `dmg × hp` (the full stock dealt as one burst over 5 s). */
    readonly burstPerUnit?: number;
    /** Factory: FV of one minion's gun. */
    readonly minionGun?: number;
    /** Factory: multiplier for a minion's body screening its owner from shots. */
    readonly screen?: number;
}

export interface WeaponProfile {
    readonly id: WeaponId;
    readonly name: LocalizedText;
    readonly description: LocalizedText;
    /** Diep / War Robots prototype label shown in balance tables. */
    readonly prototype: string;
    readonly kind: WeaponFormulaKind;
    readonly mountType: WeaponMountType;
    readonly bulletType?: BulletEntityKind;
    readonly trapezoid?: boolean;
    readonly trapezoidDirection?: number;
    readonly barrelAddon?: BarrelAddonKind;
    readonly knockbackFactor?: number;
    readonly canControlDrones?: boolean;
    readonly droneSpeed?: number;
    readonly autoTargetRange?: number;
    readonly autoTargetHalfArcDeg?: number;
    readonly effectValue?: number;
    readonly dronePricing?: DronePricingParams;
    /** Why rarities sit outside the damage test's ±15% line or are not priced on damage (docs/plan/08-balance.md). */
    readonly balanceNote?: LocalizedText;
    readonly anchors: readonly WeaponParams[];
}

export interface WeaponDef extends Omit<WeaponProfile, "anchors"> {
    readonly rarities: readonly WeaponRarityDef[];
}

export interface WeaponRarityDef extends WeaponParams {
    readonly rarity: Rarity;
}

function barrel(overrides: Partial<BarrelLayerDef> = {}): BarrelLayerDef {
    return {
        width: 42,
        size: 95,
        reload: 1,
        recoil: 1,
        delay: 0,
        dmg: 1,
        hp: 1,
        speed: 1,
        scatter: 1,
        life: 1,
        sizeRatio: 1,
        ...overrides,
    };
}

function hunterLayers(n: 2 | 3, reload: number, dmg: number, hp: number): readonly BarrelLayerDef[] {
    const geo: readonly [number, number][] = [
        [110, 42],
        [95, 56.7],
        [80, 71.4],
    ];
    return geo.slice(0, n).map(([size, width], i) =>
        barrel({ size, width, reload, recoil: 0.3, delay: 0.2 * i, dmg, hp, speed: 1.4, scatter: 0.3, sizeRatio: 0.7 })
    );
}

function streamLayers(n: 3 | 5, dmg: number, hp: number): readonly BarrelLayerDef[] {
    const sizes = n === 3 ? [110, 95, 80] : [110, 100, 90, 80, 70];
    return sizes.map((size, i) =>
        barrel({ size, reload: 1, recoil: 0.2, delay: (0.2 * i * 5) / n, dmg, hp, speed: 1.1, scatter: 0.3, life: 0.8, sizeRatio: 0.7 })
    );
}

const profiles: readonly WeaponProfile[] = [
    {
        id: "cannon",
        name: { zh: "主炮", en: "Cannon" },
        description: {
            zh: "diep 基础炮管。",
            en: "Classic diep barrel.",
        },
        prototype: "Basic / Twin / Octo",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "bullet",
        anchors: [
            { fp: 6, footprint: 11, scope: 1, barrels: [barrel({ width: 36, recoil: 0.75, dmg: 0.78, hp: 0.78 })] },
            { fp: 10, footprint: 13, scope: 1, barrels: [barrel()] },
            { fp: 15, footprint: 14, scope: 1, barrels: [barrel({ width: 47, recoil: 1.2, dmg: 1.2, hp: 1.2 })] },
            { fp: 22, footprint: 16, scope: 1, barrels: [barrel({ width: 52, recoil: 1.4, dmg: 1.4, hp: 1.4 })] },
            { fp: 30, footprint: 17, scope: 1, barrels: [barrel({ width: 57, recoil: 1.6, dmg: 1.6, hp: 1.6 })] },
        ],
    },
    {
        id: "gunner",
        name: { zh: "副炮", en: "Gunner" },
        description: {
            zh: "Gunner 的细炮管。最便宜的武器，适合多炮管或多方向配装。",
            en: "Slim Gunner barrel. The cheapest weapon, ideal for multi-barrel and multi-directional builds.",
        },
        prototype: "Gunner(I)",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "bullet",
        anchors: [
            { fp: 2, footprint: 8, scope: 1, barrels: [barrel({ width: 25.2, size: 75, recoil: 0.2, dmg: 0.5, hp: 0.45, speed: 1.1 })] },
            { fp: 3, footprint: 8, scope: 1, barrels: [barrel({ width: 28, size: 80, recoil: 0.25, dmg: 0.6, hp: 0.55, speed: 1.1 })] },
            { fp: 4, footprint: 9, scope: 1, barrels: [barrel({ width: 31, size: 85, recoil: 0.3, dmg: 0.7, hp: 0.65, speed: 1.1 })] },
            { fp: 6, footprint: 10, scope: 1, barrels: [barrel({ width: 34, size: 90, recoil: 0.35, dmg: 0.8, hp: 0.75, speed: 1.1 })] },
            { fp: 7, footprint: 11, scope: 1, barrels: [barrel({ width: 37, size: 95, recoil: 0.4, dmg: 0.9, hp: 0.85, speed: 1.1 })] },
        ],
    },
    {
        id: "sniper",
        name: { zh: "狙击炮", en: "Sniper" },
        description: {
            zh: "弹速高、散布小、装填慢、带瞄准镜。",
            en: "High bullet speed, tight spread, slow reload, and extended scope.",
        },
        prototype: "Sniper / Assassin / Ranger",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "bullet",
        anchors: [
            { fp: 6, footprint: 12, scope: 0.95, barrels: [barrel({ size: 105, width: 40, reload: 1.5, recoil: 2.5, dmg: 0.85, hp: 0.85, speed: 1.45, scatter: 0.3 })] },
            { fp: 9, footprint: 13, scope: 0.92, barrels: [barrel({ size: 110, reload: 1.5, recoil: 3, speed: 1.5, scatter: 0.3 })] },
            { fp: 12, footprint: 13, scope: 0.88, barrels: [barrel({ size: 115, width: 44, reload: 1.6, recoil: 3, dmg: 1.15, hp: 1.15, speed: 1.55, scatter: 0.3 })] },
            { fp: 15, footprint: 14, scope: 0.84, barrels: [barrel({ size: 120, width: 46, reload: 1.7, recoil: 3.5, dmg: 1.47, hp: 1.15, speed: 1.6, scatter: 0.25 })] },
            { fp: 18, footprint: 14, scope: 0.8, barrels: [barrel({ size: 125, width: 48, reload: 1.8, recoil: 3.5, dmg: 1.83, hp: 1.15, speed: 1.65, scatter: 0.2 })] },
        ],
    },
    {
        id: "machinegun",
        name: { zh: "机枪", en: "Machine Gun" },
        description: {
            zh: "梯形炮管、射速快、散布大。",
            en: "Trapezoid barrel with rapid fire and wide spread.",
        },
        prototype: "Machine Gun / Sprayer",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "bullet",
        trapezoid: true,
        trapezoidDirection: 0,
        anchors: [
            { fp: 8, footprint: 11, scope: 1, barrels: [barrel({ width: 38, reload: 0.6, recoil: 0.9, dmg: 0.6, hp: 0.9, scatter: 3 })] },
            { fp: 13, footprint: 13, scope: 1, barrels: [barrel({ reload: 0.5, dmg: 0.7, scatter: 3 })] },
            { fp: 17, footprint: 14, scope: 1, barrels: [barrel({ width: 45, reload: 0.45, dmg: 0.75, hp: 1.05, scatter: 3 })] },
            { fp: 22, footprint: 14, scope: 1, barrels: [barrel({ width: 48, reload: 0.4, recoil: 1.1, dmg: 0.8, hp: 1.1, scatter: 3 })] },
            { fp: 28, footprint: 15, scope: 1, barrels: [barrel({ width: 51, reload: 0.36, recoil: 1.2, dmg: 0.85, hp: 1.15, scatter: 3 })] },
        ],
    },
    {
        id: "destroyer",
        name: { zh: "重炮", en: "Destroyer" },
        description: {
            zh: "巨弹、慢速、高后坐，子弹击退系数为 0.1（原版值）。",
            en: "Massive, slow, high-recoil shell with 0.1 bullet knockback absorption (vanilla).",
        },
        prototype: "Destroyer / Annihilator",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "bullet",
        knockbackFactor: 0.1,
        anchors: [
            { fp: 12, footprint: 19, scope: 1, barrels: [barrel({ width: 62, reload: 4, recoil: 12, dmg: 2.55, hp: 1.7, speed: 0.7 })] },
            { fp: 18, footprint: 21, scope: 1, barrels: [barrel({ width: 71.4, reload: 4, recoil: 15, dmg: 3, hp: 2, speed: 0.7 })] },
            { fp: 23, footprint: 24, scope: 1, barrels: [barrel({ width: 80, reload: 4, recoil: 16, dmg: 3.2, hp: 2.15, speed: 0.7 })] },
            { fp: 28, footprint: 26, scope: 1, barrels: [barrel({ width: 88, reload: 4, recoil: 17, dmg: 3.4, hp: 2.3, speed: 0.7 })] },
            { fp: 32, footprint: 29, scope: 1, barrels: [barrel({ width: 96.6, reload: 4, recoil: 17, dmg: 3.6, hp: 2.4, speed: 0.7 })] },
        ],
    },
    {
        id: "hunter",
        name: { zh: "猎手叠管", en: "Hunter Stack" },
        description: {
            zh: "同轴多层炮管，按 0.2 周期延迟依次开火形成连发。",
            en: "Coaxial stacked barrels firing in 0.2-cycle bursts.",
        },
        prototype: "Hunter / Predator",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "bullet",
        anchors: [
            { fp: 5, footprint: 17, scope: 0.95, barrels: hunterLayers(2, 2.5, 0.6, 0.9) },
            { fp: 7, footprint: 17, scope: 0.92, barrels: hunterLayers(2, 2.5, 0.75, 1) },
            { fp: 10, footprint: 21, scope: 0.88, barrels: hunterLayers(3, 3, 0.75, 1) },
            { fp: 13, footprint: 21, scope: 0.86, barrels: hunterLayers(3, 3, 0.9, 1.1) },
            { fp: 16, footprint: 21, scope: 0.84, barrels: hunterLayers(3, 3, 1.05, 1.2) },
        ],
    },
    {
        id: "streamliner",
        name: { zh: "流线叠管", en: "Streamliner" },
        description: {
            zh: "多层炮管轮流开火，形成连续细弹流。",
            en: "Stacked barrels firing in rotation to form a steady stream of small bullets.",
        },
        prototype: "Streamliner",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "bullet",
        anchors: [
            { fp: 5, footprint: 13, scope: 1, barrels: streamLayers(3, 0.2, 1) },
            { fp: 9, footprint: 13, scope: 0.95, barrels: streamLayers(5, 0.2, 1) },
            { fp: 12, footprint: 13, scope: 0.92, barrels: streamLayers(5, 0.25, 1.05) },
            { fp: 15, footprint: 13, scope: 0.9, barrels: streamLayers(5, 0.3, 1.1) },
            { fp: 18, footprint: 13, scope: 0.88, barrels: streamLayers(5, 0.35, 1.15) },
        ],
    },
    {
        id: "frost",
        name: { zh: "冰霜炮", en: "Frost Cannon" },
        description: {
            zh: "每发命中累积冰冻值，满 100 后冻结目标（减速并易伤）。",
            en: "Applies Freeze buildup on every hit; at 100 points the target freezes (slowed and vulnerable).",
        },
        prototype: "War Robots Cryo/Glacier + live Glacier",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "bullet",
        effectValue: 0.25,
        anchors: [
            { fp: 6, footprint: 12, scope: 1, barrels: [barrel({ width: 40, dmg: 0.55, hp: 0.8, speed: 1.1 })], special: { freezePerHit: 12 } },
            { fp: 8, footprint: 13, scope: 1, barrels: [barrel({ width: 44, dmg: 0.65, hp: 0.9, speed: 1.1 })], special: { freezePerHit: 15 } },
            { fp: 10, footprint: 14, scope: 1, barrels: [barrel({ width: 48, dmg: 0.75, hp: 1, speed: 1.1 })], special: { freezePerHit: 18 } },
            { fp: 13, footprint: 16, scope: 1, barrels: [barrel({ width: 52, dmg: 0.85, hp: 1.1, speed: 1.1 })], special: { freezePerHit: 21 } },
            { fp: 17, footprint: 17, scope: 1, barrels: [barrel({ width: 56, dmg: 0.95, hp: 1.2, speed: 1.1 })], special: { freezePerHit: 25 } },
        ],
    },
    {
        id: "venom",
        name: { zh: "毒刺炮", en: "Venom Sprayer" },
        description: {
            zh: "短射程梯形炮管，子弹穿透高、直伤低；每次命中额外附加等于直伤 100% 的 3 秒中毒，无视防御点和护盾。",
            en: "Short-range trapezoid sprayer with high penetration and low direct damage; each hit adds 100% of its direct damage as 3s Poison ignoring Defense Points and shields.",
        },
        prototype: "War Robots Venom/Toxin + live poison dart",
        kind: "bullet",
        mountType: "barrel",
        bulletType: "bullet",
        trapezoid: true,
        trapezoidDirection: 0,
        effectValue: 0.8,
        anchors: [
            { fp: 5, footprint: 13, scope: 1, barrels: [barrel({ size: 85, width: 44, reload: 0.5, recoil: 0.5, dmg: 0.1, hp: 1.6, life: 0.4 })], special: { poisonDamageRatio: 1, poisonDurationSec: 3 } },
            { fp: 8, footprint: 15, scope: 1, barrels: [barrel({ size: 85, width: 50.4, reload: 0.5, recoil: 0.5, dmg: 0.15, hp: 1.6, life: 0.4 })], special: { poisonDamageRatio: 1, poisonDurationSec: 3 } },
            { fp: 12, footprint: 16, scope: 1, barrels: [barrel({ size: 85, width: 54, reload: 0.45, recoil: 0.5, dmg: 0.19, hp: 1.6, life: 0.45 })], special: { poisonDamageRatio: 1, poisonDurationSec: 3 } },
            { fp: 17, footprint: 17, scope: 1, barrels: [barrel({ size: 85, width: 58, reload: 0.42, recoil: 0.6, dmg: 0.24, hp: 1.6, life: 0.5 })], special: { poisonDamageRatio: 1, poisonDurationSec: 3 } },
            { fp: 22, footprint: 19, scope: 1, barrels: [barrel({ size: 85, width: 62, reload: 0.4, recoil: 0.6, dmg: 0.29, hp: 1.6, life: 0.5 })], special: { poisonDamageRatio: 1, poisonDurationSec: 3 } },
        ],
    },
    {
        id: "dronebay",
        name: { zh: "无人机舱", en: "Drone Bay" },
        description: {
            zh: "可控无人机舱，按住左键追光标、右键或 Shift 驱离、空闲时绕车身巡游。",
            en: "Controllable drone spawner: hold left click to attract, right click or Shift to repel, orbits body when idle.",
        },
        prototype: "Overlord(I) / Overseer(III) / Manager(V)",
        kind: "drone",
        mountType: "barrel",
        bulletType: "drone",
        trapezoid: true,
        trapezoidDirection: 0,
        canControlDrones: true,
        droneSpeed: 0.8,
        dronePricing: { burstPerUnit: 0.064 },
        anchors: [
            { fp: 4, footprint: 13, scope: 1, barrels: [], drone: { count: 2, reload: 6, dmg: 0.7, hp: 2, barrelSize: 70, barrelWidth: 42 } },
            { fp: 5, footprint: 13, scope: 1, barrels: [], drone: { count: 3, reload: 6, dmg: 0.7, hp: 2, barrelSize: 70, barrelWidth: 42 } },
            { fp: 6, footprint: 13, scope: 1, barrels: [], drone: { count: 4, reload: 6, dmg: 0.7, hp: 2, barrelSize: 70, barrelWidth: 42 } },
            { fp: 8, footprint: 13, scope: 1, barrels: [], drone: { count: 6, reload: 5, dmg: 0.7, hp: 2, barrelSize: 70, barrelWidth: 42 } },
            { fp: 11, footprint: 13, scope: 1, barrels: [], drone: { count: 8, reload: 4, dmg: 0.7, hp: 2, barrelSize: 70, barrelWidth: 42 } },
        ],
    },
    {
        id: "autodrone",
        name: { zh: "自律无人机舱", en: "Auto Drone Bay" },
        description: {
            zh: "无人机自动攻击 900 单位内敌人，否则跟随车身，不受鼠标控制。",
            en: "Autonomous drones that automatically attack enemies within 900 units and follow you otherwise.",
        },
        prototype: "Overtrapper(I) / Hybrid(II)",
        kind: "drone",
        mountType: "barrel",
        bulletType: "drone",
        trapezoid: true,
        trapezoidDirection: 0,
        canControlDrones: false,
        droneSpeed: 1,
        autoTargetRange: 900,
        dronePricing: { burstPerUnit: 0.064 },
        balanceNote: {
            zh: "普通至传说只有 1 架，自动索敌前先绕回车身，开打前 5 秒比公式少约 17%。",
            en: "Common through Legendary have a single drone that circles back to the hull before engaging, so its first 5 s fall about 17% short of the formula.",
        },
        anchors: [
            { fp: 2, footprint: 13, scope: 1, barrels: [], drone: { count: 1, reload: 6, dmg: 0.7, hp: 1.4, barrelSize: 70, barrelWidth: 42 } },
            { fp: 3, footprint: 13, scope: 1, barrels: [], drone: { count: 2, reload: 6, dmg: 0.7, hp: 1.4, barrelSize: 70, barrelWidth: 42 } },
            { fp: 4, footprint: 13, scope: 1, barrels: [], drone: { count: 3, reload: 6, dmg: 0.7, hp: 1.4, barrelSize: 70, barrelWidth: 42 } },
            { fp: 4, footprint: 13, scope: 1, barrels: [], drone: { count: 4, reload: 5, dmg: 0.7, hp: 1.4, barrelSize: 70, barrelWidth: 42 } },
            { fp: 5, footprint: 13, scope: 1, barrels: [], drone: { count: 5, reload: 4.5, dmg: 0.7, hp: 1.4, barrelSize: 70, barrelWidth: 42 } },
        ],
    },
    {
        id: "factory",
        name: { zh: "兵工厂", en: "Factory" },
        description: {
            zh: "生产自带炮管的受控小兵，按 diep Factory 规则受鼠标控制。",
            en: "Spawns gun-equipped minions controlled by your cursor like vanilla diep Factory.",
        },
        prototype: "Factory",
        kind: "drone",
        mountType: "barrel",
        bulletType: "minion",
        trapezoid: true,
        trapezoidDirection: 0,
        canControlDrones: true,
        droneSpeed: 0.56,
        dronePricing: { minionGun: 0.165, screen: 1.5 },
        anchors: [
            { fp: 2, footprint: 13, scope: 1, barrels: [], drone: { count: 1, reload: 4, dmg: 0.7, hp: 4, barrelSize: 70, barrelWidth: 42 } },
            { fp: 5, footprint: 13, scope: 1, barrels: [], drone: { count: 2, reload: 3.5, dmg: 0.7, hp: 4, barrelSize: 70, barrelWidth: 42 } },
            { fp: 7, footprint: 13, scope: 1, barrels: [], drone: { count: 3, reload: 3, dmg: 0.7, hp: 4, barrelSize: 70, barrelWidth: 42 } },
            { fp: 10, footprint: 13, scope: 1, barrels: [], drone: { count: 4, reload: 3, dmg: 0.7, hp: 4, barrelSize: 70, barrelWidth: 42 } },
            { fp: 15, footprint: 13, scope: 1, barrels: [], drone: { count: 6, reload: 3, dmg: 0.7, hp: 4, barrelSize: 70, barrelWidth: 42 } },
        ],
    },
    {
        id: "trapper",
        name: { zh: "陷阱发射器", en: "Trap Launcher" },
        description: {
            zh: "带陷阱发射口；陷阱减速停下后留场到寿命结束。",
            en: "Fires persistent area-denial traps that brake and stay until expiry.",
        },
        prototype: "Tri-Trapper(I) / Trapper(II) / Mega Trapper(IV)",
        kind: "trap",
        mountType: "barrel",
        bulletType: "trap",
        barrelAddon: "trapLauncher",
        anchors: [
            { fp: 8, footprint: 13, scope: 1, barrels: [barrel({ size: 60, reload: 1.5, dmg: 0.9, hp: 1.8, speed: 2, life: 3.2, sizeRatio: 0.8 })] },
            { fp: 10, footprint: 13, scope: 1, barrels: [barrel({ size: 60, reload: 1.5, dmg: 1, hp: 2, speed: 2, life: 8, sizeRatio: 0.8 })] },
            { fp: 13, footprint: 14, scope: 1, barrels: [barrel({ size: 60, width: 48, reload: 2.2, dmg: 1.57, hp: 2, speed: 2, life: 8, sizeRatio: 1 })] },
            { fp: 17, footprint: 16, scope: 1, barrels: [barrel({ size: 60, width: 54.6, reload: 3.3, dmg: 2.56, hp: 2, speed: 2, life: 8, sizeRatio: 1.28 })] },
            { fp: 21, footprint: 17, scope: 1, barrels: [barrel({ size: 60, width: 58, reload: 3.6, dmg: 3.24, hp: 2, speed: 2, life: 8, sizeRatio: 1.32 })] },
        ],
    },
    {
        id: "rocket",
        name: { zh: "火箭发射器", en: "Rocket Launcher" },
        description: {
            zh: "带发射器底座；火箭飞行时向后喷射小子弹并持续加速（diep Rocketeer）。",
            en: "Mounted with a launcher base; fires accelerating rockets that propel themselves with rear mini-bullets (diep Rocketeer).",
        },
        prototype: "Rocketeer",
        kind: "rocket",
        mountType: "barrel",
        bulletType: "rocket",
        trapezoid: true,
        trapezoidDirection: Math.PI,
        barrelAddon: "launcher",
        knockbackFactor: 0.1,
        anchors: [
            { fp: 9, footprint: 16, scope: 1, barrels: [barrel({ size: 80, width: 52.5, reload: 4, recoil: 3, dmg: 0.85, hp: 4.25, speed: 0.3 })] },
            { fp: 13, footprint: 16, scope: 1, barrels: [barrel({ size: 80, width: 52.5, reload: 4, recoil: 3, dmg: 1.18, hp: 4.25, speed: 0.3 })] },
            { fp: 16, footprint: 16, scope: 1, barrels: [barrel({ size: 80, width: 52.5, reload: 4, recoil: 3, dmg: 1.48, hp: 4.25, speed: 0.3 })] },
            { fp: 20, footprint: 16, scope: 1, barrels: [barrel({ size: 80, width: 52.5, reload: 4, recoil: 3, dmg: 1.8, hp: 4.25, speed: 0.3 })] },
            { fp: 24, footprint: 16, scope: 1, barrels: [barrel({ size: 80, width: 52.5, reload: 4, recoil: 3, dmg: 2.18, hp: 4.25, speed: 0.3 })] },
        ],
    },
    {
        id: "autoturret",
        name: { zh: "自动炮塔", en: "Auto Turret" },
        description: {
            zh: "装在车身内圈，自动锁定挂点方向 ±90°、900 单位内敌人；按住左键且光标在扇区内时跟随光标。",
            en: "Mounted on the inner hull ring; auto-targets enemies within +-90 deg and 900 units, or follows cursor inside its arc while firing.",
        },
        prototype: "Auto 3 / Auto 5 / Auto Gunner",
        kind: "turret",
        mountType: "turret",
        bulletType: "bullet",
        autoTargetRange: 900,
        autoTargetHalfArcDeg: 90,
        anchors: [
            { fp: 2, footprint: 16, scope: 1, barrels: [barrel({ size: 55, width: 29.4, recoil: 0.3, dmg: 0.3, hp: 0.9, speed: 1.2 })] },
            { fp: 3, footprint: 16, scope: 1, barrels: [barrel({ size: 55, width: 29.4, recoil: 0.3, dmg: 0.4, hp: 1, speed: 1.2 })] },
            { fp: 5, footprint: 16, scope: 1, barrels: [barrel({ size: 58, width: 33, recoil: 0.3, dmg: 0.5, hp: 1.1, speed: 1.2 })] },
            { fp: 6, footprint: 16, scope: 1, barrels: [barrel({ size: 61, width: 36, recoil: 0.3, dmg: 0.6, hp: 1.2, speed: 1.2 })] },
            { fp: 8, footprint: 16, scope: 1, barrels: [barrel({ size: 64, width: 40, recoil: 0.3, dmg: 0.7, hp: 1.3, speed: 1.2 })] },
        ],
    },
    {
        id: "thruster",
        name: { zh: "推进器", en: "Thruster" },
        description: {
            zh: "子弹几乎没有伤害，靠高后坐推动车身，常朝后安装用于高速突进。",
            en: "Minimal bullet damage paired with strong recoil to propel the tank, typically rear-mounted for high-speed boosts.",
        },
        prototype: "Tri-Angle / Booster rear barrels",
        kind: "thruster",
        balanceNote: {
            zh: "推进器按后坐定价（推动车身），子弹几乎没有伤害，不参与伤害测试。",
            en: "Priced on recoil that propels the hull; its bullets barely deal damage, so it is not part of the damage test.",
        },
        mountType: "barrel",
        bulletType: "bullet",
        anchors: [
            { fp: 5, footprint: 13, scope: 1, barrels: [barrel({ size: 80, recoil: 1.6, dmg: 0.2, life: 0.5 })] },
            { fp: 7, footprint: 13, scope: 1, barrels: [barrel({ size: 80, recoil: 2.5, dmg: 0.2, life: 0.5 })] },
            { fp: 8, footprint: 13, scope: 1, barrels: [barrel({ size: 80, recoil: 3.2, dmg: 0.2, life: 0.5 })] },
            { fp: 10, footprint: 13, scope: 1, barrels: [barrel({ size: 80, recoil: 3.9, dmg: 0.2, life: 0.5 })] },
            { fp: 11, footprint: 13, scope: 1, barrels: [barrel({ size: 80, recoil: 4.6, dmg: 0.2, life: 0.5 })] },
        ],
    },
    {
        id: "spikes",
        name: { zh: "尖刺装甲", en: "Spiked Armor" },
        description: {
            zh: "车体模块，不占挂点，直接提高车身撞击伤害；外观随稀有度从六边形（Smasher）演变为星形（Spike）。",
            en: "Body module that uses no mount slot and adds bonus body collision damage; shell appearance evolves from Smasher hexagon to Spike star.",
        },
        prototype: "Smasher(I) / Spike(II)",
        kind: "body",
        balanceNote: {
            zh: "车体模块不开火，按撞击伤害加成定价，不参与伤害测试。",
            en: "A body module that does not fire; priced on bonus ramming damage, so it is not part of the damage test.",
        },
        mountType: "body",
        anchors: [
            { fp: 4, footprint: 0, scope: 1, barrels: [], bodyDamage: 1, special: { shellVisual: "smasher" } },
            { fp: 7, footprint: 0, scope: 1, barrels: [], bodyDamage: 2, special: { shellVisual: "spike" } },
            { fp: 10, footprint: 0, scope: 1, barrels: [], bodyDamage: 3, special: { shellVisual: "spike" } },
            { fp: 14, footprint: 0, scope: 1, barrels: [], bodyDamage: 4, special: { shellVisual: "spike" } },
            { fp: 18, footprint: 0, scope: 1, barrels: [], bodyDamage: 5, special: { shellVisual: "spike" } },
        ],
    },
] as const;

export const WEAPONS: readonly WeaponDef[] = profiles.map(profile => {
    const { anchors, ...weapon } = profile;
    return { ...weapon, rarities: RARITIES.map(r => generateWeapon(profile, r.id)) };
});

export const WEAPON_BY_ID: Readonly<Record<WeaponId, WeaponDef>> = Object.fromEntries(
    WEAPONS.map((w) => [w.id, w])
) as Readonly<Record<WeaponId, WeaponDef>>;
