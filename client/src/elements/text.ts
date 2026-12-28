import { getCatalogLocale, localizeText } from "../i18n";
import {
    ELEMENTS,
    REACTIONS,
    cadenceSeconds,
    formatGaugeUnits,
    gaugeTier,
    type Affinity,
    type Element,
    type Reaction,
    type ReactionGroupId,
} from "./catalog";

type Pair = { readonly zh: string; readonly en: string };

const TEXT = {
    tabElements: { zh: "元素", en: "Elements" },
    elementLabel: { zh: "元素", en: "Element" },
    physical: { zh: "物理", en: "Physical" },
    physicalShort: { zh: "物", en: "Phys" },
    blunt: { zh: "重击", en: "Blunt" },
    bluntDetail: { zh: "可碎冰", en: "Shatters Freeze" },
    bluntStatLabel: { zh: "重击特性", en: "Heavy hit" },
    gaugeLabel: { zh: "附着量", en: "Gauge" },
    cadenceLabel: { zh: "附着冷却", en: "App. ICD" },
    cadenceAlways: { zh: "每次命中", en: "Every hit" },
    cadenceHitsOnly: { zh: "每 {hits} 击", en: "Every {hits} hits" },
    cadenceTimeOnly: { zh: "{sec} 秒", en: "{sec}s" },
    cadenceBoth: { zh: "{sec} 秒 / {hits} 击", en: "{sec}s / {hits} hits" },
    tierWeak: { zh: "弱", en: "Weak" },
    tierMedium: { zh: "中", en: "Med" },
    tierStrong: { zh: "强", en: "Strong" },
    tierHeavy: { zh: "超强", en: "Heavy" },
    reactionsPrefix: { zh: "可触发", en: "Reactions" },
    reactionsSection: { zh: "可触发反应", en: "Reactions" },
    loadoutNone: { zh: "纯物理配装", en: "Physical loadout" },
    loadoutElements: { zh: "配装元素", en: "Loadout" },
    loadoutSingleHint: { zh: "可与队友衔接反应", en: "Combos with allies" },
    filterAll: { zh: "全部", en: "All" },
    filterAria: { zh: "按元素筛选", en: "Filter by element" },
    auraBarLabel: { zh: "自身元素状态", en: "Active elemental statuses" },
    auraTitle: { zh: "{element}元素附着", en: "{element} aura" },
    shieldTitle: { zh: "{element}结晶护盾 · 约 {pct}%", en: "{element} Crystal Shield · ~{pct}%" },
    statusFrozen: { zh: "冻结定身", en: "Frozen (Immobilized)" },
    statusSuperconduct: { zh: "超导易伤（物理 +40%）", en: "Superconduct (+40% Phys taken)" },
    statusQuicken: { zh: "原激化态", en: "Quickened" },
    statusBurning: { zh: "燃烧中", en: "Burning" },
    mobElementLabel: { zh: "属性", en: "Affinity" },
    mobResistLabel: { zh: "元素抗性", en: "Elem. Resist" },
    mobResistShort: { zh: "抗性", en: "Resist" },
    mobResistBaseTitle: { zh: "无穿透时，元素伤害减免 {reduction}%", en: "Reduces elemental damage by {reduction}% before Pierce" },
    mobResistTitle: {
        zh: "无穿透时，{name}伤害减免 {reduction}%。专属抗性只计一次，不受穿透影响。",
        en: "Reduces {name} damage by {reduction}% before Pierce. The exclusive bonus applies once and ignores Pierce.",
    },
    guideElementsHead: { zh: "七元素与物理", en: "Elements & Physical" },
    guideRule: {
        zh: "火、水、冰、雷、草可先手附着；风与岩后手触发扩散或结晶；物理重击可击碎冻结。点击元素可筛选对应反应。",
        en: "Fire, Water, Ice, Lightning, and Grass apply auras; Wind and Earth trigger Swirl or Crystallize; Blunt hits shatter Freeze. Click an element to filter reactions.",
    },
    guideShowAll: { zh: "显示全部", en: "Show all" },
    guideReactionsHead: { zh: "元素反应一览", en: "Elemental Reactions" },
    tokenPhec: { zh: "火/水/冰/雷", en: "Fire/Water/Ice/Lightning" },
    tokenPhecShort: { zh: "四元素", en: "F/W/I/L" },
    tokenFreeze: { zh: "冻结", en: "Frozen" },
    tokenQuicken: { zh: "激化", en: "Quicken" },
    tokenCore: { zh: "草原核", en: "Bloom Core" },
    groupAmp: { zh: "增幅反应", en: "Amplifying" },
    groupTransform: { zh: "剧变与控制", en: "Transformative & Control" },
    groupAnemoGeo: { zh: "风与岩反应", en: "Wind & Earth" },
    groupGrass: { zh: "草系反应", en: "Grass Reactions" },
} as const satisfies Record<string, Pair>;

export type ElementTextKey = keyof typeof TEXT;

export function et(key: ElementTextKey, params?: Readonly<Record<string, string | number>>): string {
    const raw = TEXT[key][getCatalogLocale()];
    if (!params) return raw;
    return raw.replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, k: string) =>
        params[k] !== undefined ? String(params[k]) : `{${k}}`
    );
}

export function elementName(el: Element | null): string {
    if (!el) return et("physical");
    const entry = ELEMENTS[el];
    return entry ? localizeText(entry.name) : el;
}

export function reactionName(reaction: Reaction): string {
    const entry = REACTIONS[reaction];
    return entry ? localizeText(entry.name) : reaction;
}

export function reactionDescription(reaction: Reaction): string {
    const entry = REACTIONS[reaction];
    return entry ? localizeText(entry.description) : "";
}

export function reactionGroupLabel(group: ReactionGroupId): string {
    switch (group) {
        case "amp": return et("groupAmp");
        case "transform": return et("groupTransform");
        case "anemoGeo": return et("groupAnemoGeo");
        case "grass": return et("groupGrass");
    }
}

export function formatGaugeBadge(units: number): string {
    const tier = gaugeTier(units);
    if (!tier) return "";
    const u = formatGaugeUnits(units);
    if (getCatalogLocale() === "zh") {
        const tierLabel =
            tier === "heavy" ? et("tierHeavy")
            : tier === "strong" ? et("tierStrong")
            : tier === "medium" ? et("tierMedium")
            : et("tierWeak");
        return `${tierLabel} ${u}`;
    }
    return u;
}

export function formatApplicationCadence(affinity: Affinity): string {
    const hasTime = affinity.ticks > 0;
    const hasHits = affinity.hits > 1;
    if (!hasTime && !hasHits) return et("cadenceAlways");
    if (hasTime && hasHits) {
        return et("cadenceBoth", { sec: cadenceSeconds(affinity.ticks), hits: affinity.hits });
    }
    if (hasTime) return et("cadenceTimeOnly", { sec: cadenceSeconds(affinity.ticks) });
    return et("cadenceHitsOnly", { hits: affinity.hits });
}

export function elementSearchTerms(el: Element | null, blunt?: boolean): string[] {
    const terms: string[] = [];
    if (el) {
        terms.push(el);
        const def = ELEMENTS[el];
        if (def) {
            terms.push(def.name.zh, def.name.en);
        }
    } else {
        terms.push("physical", "phys", TEXT.physical.zh, TEXT.physical.en);
    }
    if (blunt) {
        terms.push("blunt", "shatter", TEXT.blunt.zh, TEXT.blunt.en, TEXT.bluntDetail.zh);
    }
    return terms;
}
