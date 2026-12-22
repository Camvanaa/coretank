import { EFFECT_BY_ID, type EffectId } from "../../../shared/src";
import { getCatalogLocale, localizeText, t } from "../i18n";
import type { SelfEffectState, WorldState } from "../protocol/state";
import { el, setShown, setText, toggleClass } from "../ui/arena/dom";
import { getEffectIconSvg } from "./effectIcons";

interface EffectTileRef {
    state: SelfEffectState;
    readonly node: HTMLElement;
    readonly timerEl: HTMLElement;
    readonly stacksEl: HTMLElement;
}

/**
 * In-game status effect bar in a centred row above the XP bar (docs/plan/06-ui.md):
 * blue tiles for buffs, red tiles for debuffs, remaining seconds, stack count, and Immune banner.
 */
export class EffectsBar {
    public readonly root: HTMLElement;
    private readonly immuneBanner: HTMLElement;
    private readonly listEl: HTMLElement;

    private renderedRevision = -1;
    private tiles: EffectTileRef[] = [];

    public constructor() {
        this.immuneBanner = el("div", "ah-eff-immune ol", { role: "status", "aria-live": "polite" });
        this.immuneBanner.hidden = true;
        this.listEl = el("div", "ah-eff-list", { role: "list", "aria-label": t("effect.barLabel") });
        this.root = el("div", "ah-layer ah-effects", { "aria-label": t("effect.barLabel") }, [
            this.immuneBanner,
            this.listEl,
        ]);
    }

    public applyLocale(): void {
        this.listEl.setAttribute("aria-label", t("effect.barLabel"));
        this.root.setAttribute("aria-label", t("effect.barLabel"));
        this.renderedRevision = -1;
    }

    public update(state: WorldState, alive: boolean, now: number): void {
        state.pruneImmunePopups(now);
        toggleClass(this.root, "is-on", alive);
        if (!alive) {
            setShown(this.immuneBanner, false);
            return;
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

        // Update smooth local countdown text without DOM thrashing
        for (let i = 0; i < this.tiles.length; i++) {
            const ref = this.tiles[i];
            const eff = ref.state;
            if (eff.permanent) {
                setText(ref.timerEl, "");
                setShown(ref.timerEl, false);
            } else if (eff.effectId === "freeze" && !eff.frozen) {
                setText(ref.timerEl, t("effect.freezePct", { pct: eff.stacks }));
                setShown(ref.timerEl, true);
            } else {
                const remMs = Math.max(0, eff.remainingMs - (now - eff.receivedAtMs));
                const sec = remMs / 1000;
                const formatted = sec >= 10 ? String(Math.ceil(sec)) : sec.toFixed(1);
                setText(ref.timerEl, t("effect.sec", { sec: formatted }));
                setShown(ref.timerEl, true);
            }
        }
    }

    private rebuildTiles(effects: readonly SelfEffectState[]): void {
        // Order: buffs first (blue), then debuffs (red)
        const ordered = [...effects].sort((a, b) => {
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
                (eff.effectId === "hunter" && eff.stacks >= 1) ||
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
                existing.state = eff;
                existing.node.className = classes;
                existing.node.title = label;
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

            const timerEl = el("span", "ah-eff-timer ol-thin");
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
                    title: label,
                    "data-effect-id": eff.effectId,
                    "data-effect-kind": def?.kind ?? "debuff",
                    "data-stacks": String(eff.stacks),
                    ...(eff.frozen ? { "data-frozen": "true" } : {}),
                },
                [iconWrap, stacksEl, timerEl]
            );

            nextTiles.push({ state: eff, node, timerEl, stacksEl });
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
}
