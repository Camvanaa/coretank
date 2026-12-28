import { SERVER_TPS } from "../../../shared/src";
import {
    ELEMENTS,
    REACTIONS,
    bossResistantReactions,
    effectiveElementResistance,
    resistanceDamageMultiplier,
    mobAffinity,
    mobExclusiveElement,
    weaponAffinity,
    type Affinity,
    type Element,
    type Reaction,
} from "../../../shared/src/catalog/affinities";

export type { Affinity, Element, Reaction };
export {
    ELEMENTS,
    REACTIONS,
    bossResistantReactions,
    effectiveElementResistance,
    resistanceDamageMultiplier,
    mobAffinity,
    mobExclusiveElement,
    weaponAffinity,
};

/** Canonical UI ordering for the seven elements (matches gauge catalog). */
export const ELEMENT_ORDER: readonly Element[] = [
    "fire",
    "water",
    "ice",
    "lightning",
    "wind",
    "earth",
    "grass",
];

/** Canonical ordering for all 16 elemental reactions. */
export const REACTION_ORDER: readonly Reaction[] = [
    "vaporize",
    "melt",
    "overload",
    "superconduct",
    "charged",
    "freeze",
    "shatter",
    "burn",
    "swirl",
    "crystal",
    "quicken",
    "aggravate",
    "spread",
    "bloom",
    "hyperbloom",
    "burgeon",
];

const ELEMENT_SET: ReadonlySet<string> = new Set(ELEMENT_ORDER);
const REACTION_SET: ReadonlySet<string> = new Set(REACTION_ORDER);

/** Elements that can be swirled by Wind or crystallized by Earth. */
export const PHEC_ELEMENTS: readonly Element[] = ["fire", "water", "ice", "lightning"];
const PHEC_SET: ReadonlySet<Element> = new Set(PHEC_ELEMENTS);

export function isElement(value: unknown): value is Element {
    return typeof value === "string" && ELEMENT_SET.has(value);
}

export function isReaction(value: unknown): value is Reaction {
    return typeof value === "string" && REACTION_SET.has(value);
}

export type ReactionGroupId = "amp" | "transform" | "anemoGeo" | "grass";

export type ReactionFormulaToken =
    | Element
    | "phec"
    | "blunt"
    | "freezeState"
    | "quickenState"
    | "core";

export interface ReactionSpec {
    readonly id: Reaction;
    readonly group: ReactionGroupId;
    /** Elements whose weapons/auras participate in this reaction. */
    readonly elements: readonly Element[];
    /** Visual formula tokens shown in the Bestiary reaction guide. */
    readonly formula: readonly ReactionFormulaToken[];
    readonly needsBlunt?: boolean;
}

export const REACTION_GROUPS: readonly ReactionGroupId[] = [
    "amp",
    "transform",
    "anemoGeo",
    "grass",
];

export const REACTION_SPECS: readonly ReactionSpec[] = [
    { id: "vaporize", group: "amp", elements: ["water", "fire"], formula: ["water", "fire"] },
    { id: "melt", group: "amp", elements: ["ice", "fire"], formula: ["ice", "fire"] },

    { id: "overload", group: "transform", elements: ["fire", "lightning"], formula: ["fire", "lightning"] },
    { id: "superconduct", group: "transform", elements: ["ice", "lightning"], formula: ["ice", "lightning"] },
    { id: "charged", group: "transform", elements: ["water", "lightning"], formula: ["water", "lightning"] },
    { id: "freeze", group: "transform", elements: ["water", "ice"], formula: ["water", "ice"] },
    { id: "shatter", group: "transform", elements: ["water", "ice"], formula: ["freezeState", "blunt"], needsBlunt: true },
    { id: "burn", group: "transform", elements: ["fire", "grass"], formula: ["fire", "grass"] },

    { id: "swirl", group: "anemoGeo", elements: ["wind", "fire", "water", "ice", "lightning"], formula: ["wind", "phec"] },
    { id: "crystal", group: "anemoGeo", elements: ["earth", "fire", "water", "ice", "lightning"], formula: ["earth", "phec"] },

    { id: "quicken", group: "grass", elements: ["lightning", "grass"], formula: ["lightning", "grass"] },
    { id: "aggravate", group: "grass", elements: ["lightning", "grass"], formula: ["quickenState", "lightning"] },
    { id: "spread", group: "grass", elements: ["lightning", "grass"], formula: ["quickenState", "grass"] },
    { id: "bloom", group: "grass", elements: ["water", "grass"], formula: ["water", "grass"] },
    { id: "hyperbloom", group: "grass", elements: ["water", "grass", "lightning"], formula: ["core", "lightning"] },
    { id: "burgeon", group: "grass", elements: ["water", "grass", "fire"], formula: ["core", "fire"] },
];

export const REACTION_SPEC_BY_ID: Readonly<Record<Reaction, ReactionSpec>> = Object.fromEntries(
    REACTION_SPECS.map((spec) => [spec.id, spec])
) as Record<Reaction, ReactionSpec>;

const PHYSICAL_FALLBACK: Affinity = Object.freeze({
    element: null,
    units: 0,
    group: "",
    ticks: 0,
    hits: 0,
});

function sanitizeAffinity(raw: Affinity | null | undefined): Affinity {
    if (!raw || typeof raw !== "object") return PHYSICAL_FALLBACK;
    const element = isElement(raw.element) ? raw.element : null;
    const units = typeof raw.units === "number" && Number.isFinite(raw.units) && raw.units > 0 ? raw.units : 0;
    const ticks = typeof raw.ticks === "number" && Number.isFinite(raw.ticks) && raw.ticks > 0 ? raw.ticks : 0;
    const hits = typeof raw.hits === "number" && Number.isFinite(raw.hits) && raw.hits > 0 ? raw.hits : 0;
    const group = typeof raw.group === "string" ? raw.group : "";
    return raw.blunt ? { element, units, group, ticks, hits, blunt: true } : { element, units, group, ticks, hits };
}

export function safeWeaponAffinity(id: string): Affinity {
    return sanitizeAffinity(weaponAffinity(id));
}

export function safeMobAffinity(kind: string): Affinity {
    return sanitizeAffinity(mobAffinity(kind));
}

/** Reactions directly relevant to an element (excluding secondary wind/earth unless element is wind/earth). */
export function primaryReactionsForElement(el: Element): readonly Reaction[] {
    if (el === "wind") return ["swirl"];
    if (el === "earth") return ["crystal"];
    return REACTION_SPECS.filter(
        (spec) => spec.elements.includes(el) && spec.id !== "swirl" && spec.id !== "crystal" && spec.id !== "shatter"
    ).map((spec) => spec.id);
}

/** All reactions relevant to an affinity (includes Shatter for blunt weapons, and primary elemental reactions). */
export function reactionsForAffinity(affinity: Affinity): readonly Reaction[] {
    const out: Reaction[] = [];
    if (affinity.element) {
        for (const r of primaryReactionsForElement(affinity.element)) out.push(r);
    }
    if (affinity.blunt && !out.includes("shatter")) out.push("shatter");
    return out;
}

export interface LoadoutElementSummary {
    readonly elements: readonly Element[];
    readonly hasBlunt: boolean;
    readonly reactions: readonly Reaction[];
}

/** Computes distinct elements and self-triggerable reactions for a set of mounted weapons. */
export function summarizeLoadoutElements(weapons: readonly { readonly kind: string }[]): LoadoutElementSummary {
    const present = new Set<Element>();
    let hasBlunt = false;
    for (let i = 0; i < weapons.length; i++) {
        const aff = safeWeaponAffinity(weapons[i].kind);
        if (aff.element) present.add(aff.element);
        if (aff.blunt) hasBlunt = true;
    }

    const elements = ELEMENT_ORDER.filter((el) => present.has(el));
    const has = (el: Element) => present.has(el);
    const hasPhec = elements.some((el) => PHEC_SET.has(el));
    const reactions: Reaction[] = [];

    if (has("water") && has("fire")) reactions.push("vaporize");
    if (has("ice") && has("fire")) reactions.push("melt");
    if (has("fire") && has("lightning")) reactions.push("overload");
    if (has("ice") && has("lightning")) reactions.push("superconduct");
    if (has("water") && has("lightning")) reactions.push("charged");
    if (has("water") && has("ice")) {
        reactions.push("freeze");
        if (hasBlunt) reactions.push("shatter");
    }
    if (has("fire") && has("grass")) reactions.push("burn");
    if (has("wind") && hasPhec) reactions.push("swirl");
    if (has("earth") && hasPhec) reactions.push("crystal");
    if (has("lightning") && has("grass")) {
        reactions.push("quicken", "aggravate", "spread");
    }
    if (has("water") && has("grass")) {
        reactions.push("bloom");
        if (has("lightning")) reactions.push("hyperbloom");
        if (has("fire")) reactions.push("burgeon");
    }

    return { elements, hasBlunt, reactions };
}

export function formatGaugeUnits(units: number): string {
    if (units <= 0) return "0U";
    const rounded = Math.round(units * 100) / 100;
    return `${rounded}U`;
}

export function gaugeTier(units: number): "weak" | "medium" | "strong" | "heavy" | null {
    if (units <= 0) return null;
    if (units >= 3.5) return "heavy";
    if (units >= 1.8) return "strong";
    if (units >= 1.3) return "medium";
    return "weak";
}

export function cadenceSeconds(ticks: number): string {
    const sec = ticks / SERVER_TPS;
    return Number(sec.toFixed(2)).toString();
}
