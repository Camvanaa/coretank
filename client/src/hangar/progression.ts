import {
    CORE_BY_ID,
    ECONOMY,
    alloyToNext,
    alloyUpgradesUnlocked,
    buyTalent,
    computeTankStats,
    removeTalent,
    type CoreUnit,
    type LoadoutWeapon,
} from "../../../shared/src";
import { account, errorText, updateAccount } from "../account";
import { t, formatCombat as fmtNum } from "../i18n";
import { combatMode } from "../combat";
import { el, noFocus, withIcon } from "../ui/arena/dom";
import { ICONS } from "../ui/arena/icons";
import { sayInTree, talentPanel } from "./talentPanel";
import { createXpBar, formatGroupedInt, projectUpgrade, type UpgradeProjection } from "../ui/components/xpBar";

/** Diep-styled XP & Level progress bar for Home card, Hangar lists, and Death screen. */
export function progressFor(id?: string | null): HTMLElement[] {
    const unit = id && account?.cores.find((u) => u.id === id);
    return unit ? [createXpBar(unit, { compact: true })] : [];
}

// Keep UI state across re-renders of the same core unit inside Hangar Stats tab
let ownedUpgradeInput = "1";
let ownedUpgradeUnitId: string | null = null;

export function resetOwnedStatsUi(): void {
    ownedUpgradeInput = "1";
    ownedUpgradeUnitId = null;
}

export interface ProgressionPanelOptions {
    /** Talents belonging to the currently edited loadout (defaults to `unit.talents`). */
    readonly ownedTalents?: readonly string[];
    /** Saved loadout id to target when mutating talents on the server. */
    readonly loadoutId?: string;
    /** When set (e.g. unsaved core switch draft), edit talents locally instead of calling the server immediately. */
    readonly onLocalTalents?: (next: string[] | null) => void;
}

export function progressionPanel(
    unit: CoreUnit,
    weapons: readonly LoadoutWeapon[],
    refresh: () => void,
    refusal: () => string | null,
    inUse?: string,
    opts?: ProgressionPanelOptions,
): HTMLElement {
    if (ownedUpgradeUnitId !== unit.id) {
        ownedUpgradeUnitId = unit.id;
        ownedUpgradeInput = "1";
    }

    const core = CORE_BY_ID[unit.core];
    const shared = account?.cores.find(u => u.level >= ECONOMY.alloyUpgradeLevel);
    const panel = el("div", "unit-upgrade hg-owned-stats", { "data-unit-panel": unit.id });
    const errorEl = el("div", "hg-upgrade-error ol-thin", { role: "alert", hidden: true });

    let previewMode: "input" | "next" = "input";

    async function submit(action: string, data: object): Promise<void> {
        panel.inert = true;
        errorEl.hidden = true;
        errorEl.textContent = "";
        try {
            await updateAccount(action, { unit: unit.id, ...data });
            refresh();
        } catch (e) {
            if (action === "talents") return sayInTree(errorText(e));
            errorEl.textContent = errorText(e);
            errorEl.hidden = false;
        } finally {
            panel.inert = false;
        }
    }

    // 1. Alloy Upgrade Card with live Level & XP preview
    const xpBarHost = el("div", "hg-upgrade-bar-host");
    const previewNote = el("div", "hg-upgrade-preview ol-thin");
    const alloyPill = withIcon(
        el("span", "inv-alloy-pill hg-upgrade-alloy ol-thin", {}, [
            t("account.alloy", { amount: formatGroupedInt(account?.alloy ?? 0) }),
        ]),
        ICONS.alloy
    );
    const upgradeHead = el("div", "hg-upgrade-head", {}, [
        el("span", "hg-subhead ol-thin", {}, [t(unit.level >= ECONOMY.alloyUpgradeLevel ? "unit.sharedUpgrade" : "unit.upgradeTitle")]),
        alloyPill,
    ]);

    const upgradeCard = el("div", "hg-card-block hg-upgrade-card", {}, [upgradeHead, xpBarHost, previewNote]);

    const renderUpgradePreview = (proj: UpgradeProjection | null) => {
        xpBarHost.replaceChildren(createXpBar(unit, { preview: proj }));
        if (!proj) {
            previewNote.textContent = "";
            previewNote.className = "hg-upgrade-preview ol-thin";
            return;
        }
        if (proj.level > unit.level) {
            previewNote.textContent = t("unit.upgradePreview", {
                from: unit.level,
                to: proj.level,
                xp: formatGroupedInt(proj.xpGain),
                points: proj.pointsGain,
            });
            previewNote.className = "hg-upgrade-preview is-levelup ol-thin";
        } else {
            previewNote.textContent = t("unit.upgradePreviewSame", {
                xp: formatGroupedInt(proj.xpGain),
                cur: formatGroupedInt(proj.xp),
                max: formatGroupedInt(proj.maxXp),
            });
            previewNote.className = "hg-upgrade-preview ol-thin";
        }
    };

    if (!alloyUpgradesUnlocked(account?.cores ?? [])) {
        renderUpgradePreview(null);
        previewNote.replaceWith(
            el("div", "hg-upgrade-locked ol-thin", {}, [
                t("unit.upgradeLocked", { level: ECONOMY.alloyUpgradeLevel }),
            ])
        );
        upgradeCard.append(errorEl);
    } else {
        const nextCost = alloyToNext(unit);
        const amountInput = el("input", "hg-num-input xp-amount", {
            type: "number",
            min: "1",
            value: ownedUpgradeInput,
            "aria-label": t("unit.amount"),
        });
        const buyBtn = el("button", "ab ab-green hg-btn-sm xp-buy", { type: "button" }, [
            t("unit.exchange", { xp: ECONOMY.xpPerAlloy }),
        ]);
        noFocus(buyBtn);

        const nextBtn = el("button", "ab ab-blue hg-btn-sm xp-next", { type: "button" }, [
            t("unit.next", { cost: formatGroupedInt(nextCost) }),
        ]);
        noFocus(nextBtn);
        nextBtn.disabled = nextCost <= 0 || nextCost > (account?.alloy ?? 0);

        const syncUpgradeUI = () => {
            ownedUpgradeInput = amountInput.value;
            const parsed = Number(amountInput.value);
            const validAmount = Number.isSafeInteger(parsed) && parsed >= 1;
            const proj =
                previewMode === "next"
                    ? projectUpgrade(unit, "next", shared)
                    : validAmount
                      ? projectUpgrade(unit, parsed, shared)
                      : null;
            buyBtn.disabled = !validAmount || parsed > (account?.alloy ?? 0);
            renderUpgradePreview(proj);
        };

        amountInput.addEventListener("input", () => {
            previewMode = "input";
            syncUpgradeUI();
        });
        nextBtn.addEventListener("mouseenter", () => {
            previewMode = "next";
            syncUpgradeUI();
        });
        nextBtn.addEventListener("mouseleave", () => {
            previewMode = "input";
            syncUpgradeUI();
        });
        nextBtn.addEventListener("focus", () => {
            previewMode = "next";
            syncUpgradeUI();
        });
        nextBtn.addEventListener("blur", () => {
            previewMode = "input";
            syncUpgradeUI();
        });

        buyBtn.addEventListener("click", () => {
            const val = Number(amountInput.value);
            if (!Number.isSafeInteger(val) || val < 1) return;
            void submit("upgrade", { alloy: val });
        });
        nextBtn.addEventListener("click", () => void submit("upgrade", { alloy: "next" }));

        upgradeCard.append(
            el("div", "hg-upgrade-controls", {}, [amountInput, buyBtn, nextBtn]),
            errorEl
        );
        syncUpgradeUI();
    }

    // 2. Talents (per-loadout when `loadoutId` is bound, or local draft while switching cores before saving)
    const activeTalents = opts?.ownedTalents ? [...opts.ownedTalents] : unit.talents;
    const change = (action: string, value = "") => {
        if (opts?.onLocalTalents) {
            if (action === "buy") {
                opts.onLocalTalents(buyTalent(activeTalents, value, unit.core, unit.level, unit.storyPoints));
            } else if (action === "remove") {
                opts.onLocalTalents(removeTalent(activeTalents, value));
            } else {
                opts.onLocalTalents([]);
            }
            return;
        }
        void submit("talents", { action, value, inUse, ...(opts?.loadoutId ? { loadout: opts.loadoutId } : {}) });
    };
    panel.append(
        talentPanel(
            { core: unit.core, level: unit.level, temper: unit.temper ?? 0, storyPoints: unit.storyPoints, owned: activeTalents, weapons },
            { buy: (ids) => change("buy", ids[ids.length - 1]), remove: (ids) => change("remove", ids[0]), reset: () => change("reset"), refusal }
        ),
        el("div", "hg-stats-side", {}, [upgradeCard])
    );

    return panel;
}
