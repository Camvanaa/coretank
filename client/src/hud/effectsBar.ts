import { EFFECT_BY_ID, type EffectId } from "../../../shared/src";
import type { Element } from "../elements/catalog";
import {
    BURNING_STATUS_BORDER,
    BURNING_STATUS_FILL,
    FROZEN_STATUS_BORDER,
    FROZEN_STATUS_FILL,
    QUICKEN_STATUS_BORDER,
    QUICKEN_STATUS_FILL,
    SUPERCONDUCT_STATUS_BORDER,
    SUPERCONDUCT_STATUS_FILL,
    badgeGlyphColor,
    elementBorder,
    elementFill,
    elementTextColor,
    getCrystalShieldSvg,
    getElementIconSvg,
    getFrozenStatusSvg,
    getSuperconductStatusSvg,
} from "../elements/icons";
import {
    CRYSTAL_SHIELD_STEPS,
    collectElementStatusItems,
    type ElementShieldState,
} from "../elements/state";
import { elementName, et } from "../elements/text";
import { getCatalogLocale, localizeText, t } from "../i18n";
import type { SelfEffectState, WorldState } from "../protocol/state";
import { el, setShown, setStyle, setText, toggleClass } from "../ui/arena/dom";
import { getEffectIconSvg } from "./effectIcons";

/** Later news of an effect only counts as a new start when it lasts this much longer than expected. */
const RENEWED_MS = 250;

interface EffectTileRef {
    state: SelfEffectState;
    /** How long the effect lasts from its start; the server only tells what is left. */
    totalMs: number;
    label: string;
    lastTitleKey?: number;
    readonly node: HTMLElement;
    readonly sweepEl: HTMLElement;
    readonly stacksEl: HTMLElement;
}

const remaining = (eff: SelfEffectState, now: number): number => Math.max(0, eff.remainingMs - (now - eff.receivedAtMs));

/**
 * In-game status effect bar in a centred row above the XP bar (docs/plan/06-ui.md):
 * blue tiles for buffs, red tiles for debuffs, darkened clockwise as their time runs out, stack count, and Immune banner.
 */
export class EffectsBar {
    public readonly root: HTMLElement;
    private readonly immuneBanner: HTMLElement;
    private readonly rowEl: HTMLElement;
    private readonly auraListEl: HTMLElement;
    private readonly listEl: HTMLElement;

    private renderedRevision = -1;
    private renderedAuraRevision = -1;
    private renderedSelfKey = 0;
    private tiles: EffectTileRef[] = [];

    public constructor() {
        this.immuneBanner = el("div", "ah-eff-immune ol", { role: "status", "aria-live": "polite" });
        this.immuneBanner.hidden = true;
        this.auraListEl = el("div", "el-self-auras", { "aria-label": et("auraBarLabel") });
        this.listEl = el("div", "ah-eff-list", { "aria-label": t("effect.barLabel") });
        this.rowEl = el("div", "ah-eff-row", { role: "list", "aria-label": t("effect.barLabel") }, [
            this.auraListEl,
            this.listEl,
        ]);
        this.root = el("div", "ah-layer ah-effects", { "aria-label": t("effect.barLabel") }, [
            this.immuneBanner,
            this.rowEl,
        ]);
    }

    public applyLocale(): void {
        this.auraListEl.setAttribute("aria-label", et("auraBarLabel"));
        this.listEl.setAttribute("aria-label", t("effect.barLabel"));
        this.rowEl.setAttribute("aria-label", t("effect.barLabel"));
        this.root.setAttribute("aria-label", t("effect.barLabel"));
        this.renderedRevision = -1;
        this.renderedAuraRevision = -1;
    }

    public update(state: WorldState, alive: boolean, now: number): void {
        state.pruneImmunePopups(now);
        toggleClass(this.root, "is-on", alive);
        if (!alive) {
            setShown(this.immuneBanner, false);
            if (this.auraListEl.childElementCount > 0) this.auraListEl.replaceChildren();
            if (this.tiles.length > 0) {
                this.listEl.replaceChildren();
                this.tiles = [];
            }
            this.renderedRevision = -1;
            this.renderedAuraRevision = -1;
            this.renderedSelfKey = 0;
            return;
        }

        // Own tank active elemental auras, persistent statuses & Crystal Shield (0x24)
        const selfKey = state.camera?.playerKey ?? 0;
        if (state.elements.auraRevision !== this.renderedAuraRevision || selfKey !== this.renderedSelfKey) {
            this.renderedAuraRevision = state.elements.auraRevision;
            this.renderedSelfKey = selfKey;
            this.rebuildSelfAuras(
                state.elements.getAuras(selfKey),
                state.elements.getStatusFlags(selfKey),
                state.elements.getShield(selfKey)
            );
        }

        // Immunity pop-up banner ("免疫 · 定身")
        const banner = state.lastImmuneBanner;
        if (banner && now < banner.expiresAt) {
            const def = EFFECT_BY_ID[banner.effectId];
            setText(this.immuneBanner, t("effect.immuneDetail", { effect: def ? localizeText(def.name) : banner.effectId }));
            setShown(this.immuneBanner, true);
        } else {
            setShown(this.immuneBanner, false);
        }

        // Rebuild DOM tiles only when server sent a self-effect change
        if (state.selfEffectsRevision !== this.renderedRevision) {
            this.renderedRevision = state.selfEffectsRevision;
            this.rebuildTiles(state.selfEffects);
        }

        for (const tile of this.tiles) {
            const { state: eff, totalMs, label, node, sweepEl } = tile;
            setShown(sweepEl, !eff.permanent);
            if (eff.permanent) {
                if (node.title !== label) node.title = label;
                continue;
            }
            const building = eff.effectId === "freeze" && !eff.frozen;
            const leftMs = remaining(eff, now);
            const passed = building ? 1 - eff.stacks / 100 : 1 - leftMs / (totalMs || 1);
            setStyle(sweepEl, "--deg", `${Math.round(Math.max(0, Math.min(1, passed)) * 360)}deg`);
            const titleKey = building ? -1 - eff.stacks : Math.ceil(leftMs / 1000);
            if (tile.lastTitleKey !== titleKey) {
                tile.lastTitleKey = titleKey;
                const detail = building ? t("effect.freezePct", { pct: eff.stacks }) : t("effect.sec", { sec: titleKey });
                const title = `${label} · ${detail}`;
                if (node.title !== title) node.title = title;
            }
        }
    }

    private rebuildTiles(effects: readonly SelfEffectState[]): void {
        // Order: buffs first (blue), then debuffs (red)
        const ordered = effects.filter(e => e.effectId !== "frenzy").sort((a, b) => {
            const ka = EFFECT_BY_ID[a.effectId]?.kind === "buff" ? 0 : 1;
            const kb = EFFECT_BY_ID[b.effectId]?.kind === "buff" ? 0 : 1;
            return ka - kb;
        });

        const existingById = new Map<EffectId, EffectTileRef>();
        for (const ref of this.tiles) {
            existingById.set(ref.state.effectId, ref);
        }

        const nextTiles: EffectTileRef[] = [];
        const activeIds = new Set<EffectId>();

        for (let i = 0; i < ordered.length; i++) {
            const eff = ordered[i];
            activeIds.add(eff.effectId);
            const def = EFFECT_BY_ID[eff.effectId];
            const isBuff = def?.kind === "buff";
            const isFreeze = eff.effectId === "freeze";
            const isPoison = eff.effectId === "poison";

            const showDefenseBonus = eff.effectId === "defense" && (eff.permanent || eff.stacks > 1);
            const showStacks =
                showDefenseBonus ||
                ((eff.effectId === "hunter" || eff.effectId === "cracked") && eff.stacks >= 1) ||
                (eff.effectId === "poison" && eff.stacks > 1) ||
                (!isFreeze && eff.stacks > 1);

            const classes = [
                "ah-eff-tile",
                isBuff ? "is-buff" : "is-debuff",
                isFreeze ? (eff.frozen ? "is-frozen" : "is-freeze") : "",
                isPoison ? "is-poison" : "",
            ]
                .filter(Boolean)
                .join(" ");

            const baseLabel = def
                ? getCatalogLocale() === "zh"
                    ? `${def.name.zh} (${def.name.en})`
                    : def.name.en
                : eff.effectId;
            const label = showDefenseBonus ? `${baseLabel} +${eff.stacks}` : baseLabel;

            // Reuse existing tile node by effectId so rapid stack/duration updates
            // (e.g. Ammit Absorber +DP increments) never retrigger ah-pop fade-in.
            const existing = existingById.get(eff.effectId);
            if (existing) {
                if (eff.remainingMs > remaining(existing.state, eff.receivedAtMs) + RENEWED_MS) existing.totalMs = eff.remainingMs;
                existing.state = eff;
                existing.label = label;
                existing.lastTitleKey = undefined;
                existing.node.className = classes;
                existing.node.setAttribute("data-stacks", String(eff.stacks));
                if (eff.frozen) {
                    existing.node.setAttribute("data-frozen", "true");
                } else {
                    existing.node.removeAttribute("data-frozen");
                }
                if (showDefenseBonus) {
                    setText(existing.stacksEl, `+${eff.stacks}`);
                    existing.stacksEl.hidden = false;
                } else if (showStacks) {
                    setText(existing.stacksEl, t("effect.stacks", { count: eff.stacks }));
                    existing.stacksEl.hidden = false;
                } else {
                    existing.stacksEl.hidden = true;
                }
                nextTiles.push(existing);
                continue;
            }

            const iconWrap = el("span", "ah-eff-icon");
            iconWrap.innerHTML = getEffectIconSvg(eff.effectId);

            const sweepEl = el("i", "ah-eff-sweep");
            const stacksEl = el("span", "ah-eff-stacks ol-thin");
            if (showDefenseBonus) {
                setText(stacksEl, `+${eff.stacks}`);
            } else if (showStacks) {
                setText(stacksEl, t("effect.stacks", { count: eff.stacks }));
            } else {
                stacksEl.hidden = true;
            }

            const node = el(
                "div",
                classes,
                {
                    role: "listitem",
                    "data-effect-id": eff.effectId,
                    "data-effect-kind": def?.kind ?? "debuff",
                    "data-stacks": String(eff.stacks),
                    ...(eff.frozen ? { "data-frozen": "true" } : {}),
                },
                [iconWrap, sweepEl, stacksEl]
            );

            nextTiles.push({ state: eff, totalMs: eff.remainingMs, label, node, sweepEl, stacksEl });
        }

        for (const ref of this.tiles) {
            if (!activeIds.has(ref.state.effectId)) {
                ref.node.remove();
            }
        }
        for (let i = 0; i < nextTiles.length; i++) {
            const node = nextTiles[i].node;
            if (this.listEl.children[i] !== node) {
                this.listEl.insertBefore(node, this.listEl.children[i] ?? null);
            }
        }

        this.tiles = nextTiles;
    }

    private rebuildSelfAuras(
        auras: readonly Element[] | undefined,
        flags: number,
        shield: ElementShieldState | undefined
    ): void {
        const items = collectElementStatusItems(auras, flags, shield);
        if (items.length === 0) {
            if (this.auraListEl.childElementCount > 0) this.auraListEl.replaceChildren();
            return;
        }
        this.auraListEl.replaceChildren(
            ...items.map((item) => {
                if (item.kind === "shield") {
                    const pct = Math.round((item.level / CRYSTAL_SHIELD_STEPS) * 100);
                    const title = et("shieldTitle", { element: elementName(item.element), pct });
                    const ico = el("span", "el-aura-tile-ico");
                    ico.innerHTML = getCrystalShieldSvg(item.element);
                    const fillBar = el("i", "el-shield-fill", {
                        style: `width:${pct}%;--el-bar:${elementTextColor(item.element)}`,
                    });
                    const track = el("span", "el-shield-track", { "aria-hidden": "true" }, [fillBar]);
                    return el(
                        "div",
                        "el-aura-tile is-shield",
                        {
                            role: "listitem",
                            "data-element-shield": item.element,
                            "data-shield-level": String(item.level),
                            title,
                            "aria-label": title,
                        },
                        [ico, track]
                    );
                }
                if (item.kind === "frozen") {
                    const title = et("statusFrozen");
                    const ico = el("span", "el-aura-tile-ico");
                    ico.innerHTML = getFrozenStatusSvg();
                    return el(
                        "div",
                        "el-aura-tile is-frozen",
                        {
                            role: "listitem",
                            "data-element-status": "frozen",
                            title,
                            "aria-label": title,
                            style: `--el-c:${FROZEN_STATUS_FILL};--el-d:${FROZEN_STATUS_BORDER};--el-fg:#ffffff`,
                        },
                        [ico]
                    );
                }
                if (item.kind === "superconduct") {
                    const title = et("statusSuperconduct");
                    const ico = el("span", "el-aura-tile-ico");
                    ico.innerHTML = getSuperconductStatusSvg();
                    return el(
                        "div",
                        "el-aura-tile is-superconduct",
                        {
                            role: "listitem",
                            "data-element-status": "superconduct",
                            title,
                            "aria-label": title,
                            style: `--el-c:${SUPERCONDUCT_STATUS_FILL};--el-d:${SUPERCONDUCT_STATUS_BORDER};--el-fg:#ffffff`,
                        },
                        [ico]
                    );
                }
                const elem = item.element;
                const accent = item.accent;
                const fill =
                    accent === "burn" ? BURNING_STATUS_FILL
                    : accent === "quicken" ? QUICKEN_STATUS_FILL
                    : elementFill(elem);
                const border =
                    accent === "burn" ? BURNING_STATUS_BORDER
                    : accent === "quicken" ? QUICKEN_STATUS_BORDER
                    : elementBorder(elem);
                const fg = accent ? "#ffffff" : badgeGlyphColor(fill);
                const title =
                    accent === "burn" ? et("statusBurning")
                    : accent === "quicken" ? et("statusQuicken")
                    : et("auraTitle", { element: elementName(elem) });
                const ico = el("span", "el-aura-tile-ico");
                ico.innerHTML = getElementIconSvg(elem);
                const children: HTMLElement[] = [ico];
                if (accent) {
                    children.push(
                        el("i", "el-status-pip", {
                            "aria-hidden": "true",
                            style: `--pip-c:${accent === "burn" ? "#ffdf59" : "#9b5de5"}`,
                        })
                    );
                }
                const cls =
                    accent === "burn" ? "el-aura-tile is-burning"
                    : accent === "quicken" ? "el-aura-tile is-quicken"
                    : "el-aura-tile";
                return el(
                    "div",
                    cls,
                    {
                        role: "listitem",
                        "data-element-aura": elem,
                        ...(accent ? { "data-element-status": accent === "burn" ? "burning" : "quicken" } : {}),
                        title,
                        "aria-label": title,
                        style: `--el-c:${fill};--el-d:${border};--el-fg:${fg}`,
                    },
                    children
                );
            })
        );
    }
}
