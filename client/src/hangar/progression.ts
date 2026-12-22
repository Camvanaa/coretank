import {
    CORE_BY_ID,
    ECONOMY,
    LEVELS,
    TALENTS,
    TALENT_NODES,
    alloyUpgradesUnlocked,
    computeTankStats,
    talentNode,
    type CoreUnit,
    type LoadoutWeapon,
    type Talent,
} from "../../../shared/src";
import { account, errorText, updateAccount } from "../account";
import { t, type MessageKey } from "../i18n";
import type { ColorPalette } from "../render/colors";
import { el, noFocus, setStyle, withIcon } from "../ui/arena/dom";
import { ICONS } from "../ui/arena/icons";
import { createXpBar, projectUpgrade, type UpgradeProjection } from "../ui/components/xpBar";

const TALENT_POINTS = new Set([3, 5, 7]);

function splitTalentLabel(raw: string): { name: string; desc: string } {
    const colon = raw.search(/[:：]/);
    if (colon < 0) return { name: raw, desc: "" };
    return {
        name: raw.slice(0, colon).trim(),
        desc: raw.slice(colon + 1).trim(),
    };
}

function fmtNum(n: number, digits = 1): string {
    const fixed = n.toFixed(digits);
    return digits > 0 ? fixed.replace(/\.0+$/, "") : fixed;
}

/** Kept for Expedition HUD (#84) which checks <progress value=...> in expedition-e2e. */
export function progress(unit: CoreUnit): HTMLElement {
    const max = LEVELS[unit.level - 1].xp;
    const text = t("unit.progress", { level: unit.level, xp: max ? `${unit.xp}/${max}` : t("unit.max") });
    const bar = el("progress", "", { max: String(max || 1), value: String(max ? unit.xp : 1), "aria-label": text });
    return el("span", "unit-progress ol-thin", {}, [text, bar]);
}

/** Diep-styled XP & Level progress bar for Home card, Hangar lists, and Death screen. */
export function progressFor(id?: string | null): HTMLElement[] {
    const unit = id && account?.cores.find((u) => u.id === id);
    return unit ? [createXpBar(unit, { compact: true })] : [];
}

export interface TalentNodePickerOptions {
    nodeId: string;
    statValue: number;
    selected: readonly string[];
    paid: boolean;
    readonly?: boolean;
    onChoose: (effect: Talent) => void;
    onClose: () => void;
}

/** Two-card talent choice popover opened from a 3 / 5 / 7 dot on any stat bar. */
export function buildTalentPicker(opts: TalentNodePickerOptions): HTMLElement | null {
    const node = TALENT_NODES.find((n) => n.id === opts.nodeId);
    if (!node) return null;

    const statName = t(`stat.${node.stat}` as MessageKey);
    const unlocked = opts.statValue >= node.points;
    const previous = node.choices.find((id) => opts.selected.includes(id));

    const statusPill = !unlocked
        ? el("span", "hg-pill hg-pill-ro ol-thin", {}, [t("unit.talentLocked", { points: node.points })])
        : null;

    const closeBtn = el(
        "button",
        "ab ab-gray hg-btn-xs hg-talent-close",
        { type: "button", "aria-label": t("menu.close") },
        ["×"]
    );
    noFocus(closeBtn);
    closeBtn.addEventListener("click", opts.onClose);

    const head = el("div", "hg-talent-picker-head", {}, [
        el("span", "hg-talent-picker-title ol-thin", {}, [
            t("unit.talentNodeLabel", { stat: statName, points: node.points }),
        ]),
        ...(statusPill ? [statusPill] : []),
        closeBtn,
    ]);

    const cards = node.choices.map((id) => {
        const active = previous === id;
        const switchCost = previous && opts.paid && !active ? ECONOMY.talentChange : 0;
        const cantAfford = opts.paid && switchCost > (account?.alloy ?? 0);
        const disabled = Boolean(opts.readonly) || !unlocked || (opts.paid && (active || cantAfford));
        const { name, desc } = splitTalentLabel(t(`talent.${id}`, TALENTS[id]));

        let badgeText = "";
        let badgeCls = "hg-pill-ro";
        if (active) {
            badgeText = t("unit.talentActive");
            badgeCls = "hg-pill-active";
        } else if (!unlocked) {
            badgeText = t("unit.talentLocked", { points: node.points });
        } else if (switchCost > 0) {
            badgeText = cantAfford ? t("inventory.funds") : t("unit.talentSwitchCost", { price: switchCost });
            badgeCls = cantAfford ? "hg-pill-err" : "hg-pill-warn";
        } else if (opts.paid) {
            badgeText = t("unit.talentFree");
            badgeCls = "hg-pill-fp";
        }

        const btn = el(
            "button",
            `hg-talent-card${active ? " is-active" : ""}${disabled ? " is-disabled" : ""}`,
            {
                type: "button",
                "data-talent": id,
                "aria-pressed": String(active),
                disabled,
            },
            [
                el("div", "hg-talent-card-top", {}, [
                    el("span", "hg-talent-card-name ol-thin", {}, [name]),
                    ...(badgeText ? [el("span", `hg-pill ${badgeCls} ol-thin`, {}, [badgeText])] : []),
                ]),
                ...(desc ? [el("p", "hg-talent-card-desc", {}, [desc])] : []),
            ]
        );
        noFocus(btn);
        btn.addEventListener("click", () => opts.onChoose(id));
        return btn;
    });

    return el(
        "div",
        "hg-talent-picker",
        { role: "region", "data-talent-picker": node.id },
        [head, el("div", "hg-talent-cards", {}, cards)]
    );
}

export interface StatSegsOptions {
    statIndex: number;
    value: number;
    cap: number;
    selectedTalents: readonly string[];
    openNodeId: string | null;
    onClickSegment?: (targetValue: number) => void;
    onToggleNode: (nodeId: string) => void;
}

/** Build the segmented diep stat bar with clickable talent dots on points 3, 5, and 7. */
export function buildStatSegments(opts: StatSegsOptions): HTMLElement {
    const segCount = Math.max(opts.cap, opts.value);
    const segs: HTMLElement[] = [];

    for (let s = 0; s < segCount; s++) {
        const point = s + 1;
        const isFilled = s < opts.value;
        const isSegOver = s >= opts.cap && isFilled;
        const seg = el("i", isSegOver ? "on over" : isFilled ? "on" : "");

        if (opts.onClickSegment && s < opts.cap) {
            seg.classList.add("is-clickable");
            seg.addEventListener("click", () => opts.onClickSegment!(point));
        }

        if (TALENT_POINTS.has(point) && s < opts.cap) {
            const node = TALENT_NODES.find((n) => n.stat === opts.statIndex && n.points === point);
            if (node) {
                const chosen = node.choices.find((id) => opts.selectedTalents.includes(id));
                const unlocked = opts.value >= point;
                const state = !unlocked ? "locked" : chosen ? "chosen" : "available";
                const isOpen = opts.openNodeId === node.id;
                const statName = t(`stat.${opts.statIndex}` as MessageKey);
                const tip = chosen
                    ? `${t("unit.talentNodeLabel", { stat: statName, points: point })} · ${splitTalentLabel(t(`talent.${chosen}`, TALENTS[chosen])).name}`
                    : t("unit.talentNodeLabel", { stat: statName, points: point });

                const dot = el("button", `hg-talent-dot is-${state}${isOpen ? " is-open" : ""}`, {
                    type: "button",
                    "data-talent-node": node.id,
                    "data-node-state": state,
                    "aria-expanded": String(isOpen),
                    "aria-label": tip,
                    title: tip,
                });
                noFocus(dot);
                dot.addEventListener("click", (e) => {
                    e.stopPropagation();
                    opts.onToggleNode(node.id);
                });
                seg.classList.add("has-talent-dot");
                seg.append(dot);
            }
        }
        segs.push(seg);
    }

    return el("span", "hg-stat-segs", {}, segs);
}

// Keep UI state across re-renders of the same core unit inside Hangar Stats tab
let openOwnedTalentNodeId: string | null = null;
let ownedUpgradeInput = "1";
let ownedUpgradeUnitId: string | null = null;

export function resetOwnedStatsUi(): void {
    openOwnedTalentNodeId = null;
    ownedUpgradeInput = "1";
    ownedUpgradeUnitId = null;
}

export function progressionPanel(
    unit: CoreUnit,
    palette: ColorPalette,
    weapons: readonly LoadoutWeapon[],
    refresh: () => void
): HTMLElement {
    if (ownedUpgradeUnitId !== unit.id) {
        ownedUpgradeUnitId = unit.id;
        ownedUpgradeInput = "1";
        openOwnedTalentNodeId = null;
    }

    const core = CORE_BY_ID[unit.core];
    const required = LEVELS[unit.level - 1].xp;
    const panel = el("div", "unit-upgrade hg-owned-stats", { "data-unit-panel": unit.id });
    const errorEl = el("div", "hg-upgrade-error ol-thin", { role: "alert", hidden: true });

    let pendingAllocateStat: number | null = null;
    let previewMode: "input" | "next" = "input";

    async function submit(action: string, data: object): Promise<void> {
        panel.inert = true;
        errorEl.hidden = true;
        errorEl.textContent = "";
        try {
            await updateAccount(action, { unit: unit.id, ...data });
            refresh();
        } catch (e) {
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
            t("account.alloy", { amount: account?.alloy ?? 0 }),
        ]),
        ICONS.alloy
    );
    const upgradeHead = el("div", "hg-upgrade-head", {}, [
        el("span", "hg-subhead ol-thin", {}, [t("unit.upgradeTitle")]),
        alloyPill,
    ]);

    const upgradeCard = el("div", "hg-card-block hg-upgrade-card", {}, [upgradeHead, xpBarHost, previewNote]);

    const renderUpgradePreview = (proj: UpgradeProjection | null) => {
        xpBarHost.replaceChildren(createXpBar(unit, { preview: proj }));
        if (!required) {
            previewNote.textContent = t("unit.upgradeMaxed");
            previewNote.className = "hg-upgrade-preview is-max ol-thin";
            return;
        }
        if (!proj || proj.xpGain <= 0) {
            previewNote.textContent = "";
            previewNote.className = "hg-upgrade-preview ol-thin";
            return;
        }
        if (proj.level > unit.level) {
            previewNote.textContent = t("unit.upgradePreview", {
                from: unit.level,
                to: proj.level,
                xp: proj.xpGain,
                points: proj.pointsGain,
            });
            previewNote.className = "hg-upgrade-preview is-levelup ol-thin";
        } else {
            previewNote.textContent = t("unit.upgradePreviewSame", {
                xp: proj.xpGain,
                cur: proj.xp,
                max: proj.maxXp,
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
    } else if (required > 0) {
        const nextCost = Math.ceil((required - unit.xp) / ECONOMY.xpPerAlloy);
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
            t("unit.next", { cost: nextCost }),
        ]);
        noFocus(nextBtn);
        nextBtn.disabled = nextCost > (account?.alloy ?? 0);

        const syncUpgradeUI = () => {
            ownedUpgradeInput = amountInput.value;
            const parsed = Number(amountInput.value);
            const validAmount = Number.isInteger(parsed) && parsed >= 1;
            const proj =
                previewMode === "next"
                    ? projectUpgrade(unit, "next")
                    : validAmount
                      ? projectUpgrade(unit, parsed)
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
            if (!Number.isInteger(val) || val < 1) return;
            void submit("upgrade", { alloy: val });
        });
        nextBtn.addEventListener("click", () => void submit("upgrade", { alloy: "next" }));

        upgradeCard.append(
            el("div", "hg-upgrade-controls", {}, [amountInput, buyBtn, nextBtn]),
            errorEl
        );
        syncUpgradeUI();
    } else {
        renderUpgradePreview(null);
        upgradeCard.append(errorEl);
    }

    panel.append(upgradeCard);

    // 2. Unspent Points Banner + concise talent-dot hint (placed above rows so it is never clipped by footer)
    const unspentBanner = el(
        "div",
        `hg-stats-banner ${unit.unspent > 0 ? "is-warn" : "is-ok"} ol-thin`,
        {},
        [t("unit.unspent", { count: unit.unspent })]
    );
    panel.append(
        unspentBanner,
        el("div", "hg-talent-hint ol-thin", {}, [t("unit.talentDotHint")])
    );

    // 3. Inline permanent allocation confirmation bar
    const confirmHost = el("div", "unit-allocation");
    panel.append(confirmHost);

    const renderConfirm = () => {
        if (pendingAllocateStat === null) {
            confirmHost.replaceChildren();
            return;
        }
        const statIdx = pendingAllocateStat;
        const statName = t(`stat.${statIdx}` as MessageKey);
        const acceptBtn = el("button", "ab ab-red hg-btn-sm unit-confirm", { type: "button" }, [
            t("unit.confirm"),
        ]);
        noFocus(acceptBtn);
        acceptBtn.addEventListener("click", () => {
            pendingAllocateStat = null;
            void submit("allocate", { stat: statIdx, count: 1 });
        });
        const cancelBtn = el("button", "ab ab-gray hg-btn-sm", { type: "button" }, [t("unit.cancel")]);
        noFocus(cancelBtn);
        cancelBtn.addEventListener("click", () => {
            pendingAllocateStat = null;
            renderConfirm();
        });
        confirmHost.replaceChildren(
            el("span", "ol-thin", {}, [t("unit.permanent", { name: statName })]),
            el("div", "unit-alloc-btns", {}, [acceptBtn, cancelBtn])
        );
        confirmHost.scrollIntoView({ block: "nearest" });
    };

    // 4. 8 Diep-style Stat Bars with clickable 3/5/7 Talent Node Dots
    const statsList = el("div", "hg-stats-list");

    const renderStatRows = () => {
        const children: HTMLElement[] = [];
        unit.stats.forEach((value, stat) => {
            const cap = core ? core.statCaps[stat] : 7;
            const color = palette.statColors[7 - stat] || "#85ff43";
            const name = t(`stat.${stat}` as MessageKey);

            const segsEl = buildStatSegments({
                statIndex: stat,
                value,
                cap,
                selectedTalents: unit.talents,
                openNodeId: openOwnedTalentNodeId,
                onToggleNode: (nodeId) => {
                    openOwnedTalentNodeId = openOwnedTalentNodeId === nodeId ? null : nodeId;
                    renderStatRows();
                },
            });

            const addBtn = el(
                "button",
                "ab ab-green hg-stat-step",
                {
                    type: "button",
                    "data-allocate": String(stat),
                    "aria-label": t("hangar.statsIncLabel", { name }),
                    disabled: unit.unspent < 1 || value >= cap,
                },
                ["+"]
            );
            noFocus(addBtn);
            addBtn.addEventListener("click", () => {
                pendingAllocateStat = stat;
                renderConfirm();
            });

            const row = el(
                "div",
                "hg-stat-row is-owned",
                { "data-stat-index": String(stat), "data-unit-stat": String(stat) },
                [
                    el("span", "hg-stat-label ol-thin", {}, [`[${stat + 1}] ${name}`]),
                    segsEl,
                    addBtn,
                    el("span", "hg-stat-val ol-thin", {}, [`${value}/${cap}`]),
                ]
            );
            setStyle(row, "--c", color);
            children.push(row);

            // If a talent node dot on THIS stat row is open, render the two-card choice directly below it
            if (openOwnedTalentNodeId && openOwnedTalentNodeId.startsWith(`${stat}:`)) {
                const picker = buildTalentPicker({
                    nodeId: openOwnedTalentNodeId,
                    statValue: value,
                    selected: unit.talents,
                    paid: true,
                    onChoose: (effect) => void submit("talent", { effect }),
                    onClose: () => {
                        openOwnedTalentNodeId = null;
                        renderStatRows();
                    },
                });
                if (picker) children.push(picker);
            }
        });
        statsList.replaceChildren(...children);
    };

    renderStatRows();
    panel.append(statsList);

    // 5. Active talents quick chips (click any chip to open its switcher card)
    if (unit.talents.length > 0) {
        const chips = unit.talents.map((id) => {
            const node = talentNode(id);
            const label = splitTalentLabel(t(`talent.${id}` as MessageKey, TALENTS[id as Talent])).name;
            const chip = el("button", "hg-active-talent-chip ol-thin", { type: "button" }, [label]);
            noFocus(chip);
            if (node) {
                chip.addEventListener("click", () => {
                    openOwnedTalentNodeId = openOwnedTalentNodeId === node.id ? null : node.id;
                    renderStatRows();
                });
            }
            return chip;
        });
        panel.append(
            el("div", "hg-active-talents", {}, [
                el("span", "hg-subhead ol-thin", {}, [t("unit.activeTalents")]),
                el("div", "hg-active-talents-row", {}, chips),
            ])
        );
    }

    // 6. Tank stats summary
    const tankStats = core ? computeTankStats(unit.core, weapons, unit.stats) : null;
    if (tankStats) {
        const summaryItems: [string, string][] = [
            [t("hangar.tankSummaryHp"), fmtNum(tankStats.maxHealth, 0)],
            [t("hangar.tankSummaryRegen"), fmtNum(tankStats.regenPerSec, 2)],
            [t("hangar.tankSummarySpeed"), `${Math.round(tankStats.maxSpeedPerSec)}`],
            [t("hangar.tankSummaryBody"), fmtNum(tankStats.bodyDamage, 0)],
        ];
        panel.append(
            el("div", "hg-card-block hg-tank-summary", {}, [
                el(
                    "div",
                    "hg-wstats-grid",
                    {},
                    summaryItems.map(([k, v]) =>
                        el("div", "hg-wstat", {}, [
                            el("span", "hg-wstat-k", {}, [k]),
                            el("span", "hg-wstat-v ol-thin", {}, [v]),
                        ])
                    )
                ),
            ])
        );
    }

    return panel;
}
