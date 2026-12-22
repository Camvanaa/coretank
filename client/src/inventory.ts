import {
    CORES,
    CORE_BY_ID,
    ECONOMY,
    RARITIES,
    WEAPONS,
    WEAPON_BY_ID,
    WEIGHT_CLASS_LABELS,
    craftRate,
    weaponRarityFP,
    type Account,
    type BarrelStack,
    type CoreId,
    type CoreUnit,
    type CraftSummary,
    type Rarity,
    type WeaponId,
    alloyUpgradesUnlocked,
} from "../../shared/src";
import { formatBarrelName, formatPercent, localizeText, t } from "./i18n";
import { closeButton, el, noFocus, withIcon } from "./ui/arena/dom";
import { ICONS } from "./ui/arena/icons";
import { flyAlloyBadge } from "./ui/components/alloyFly";
import { createBarrelCell, rarityTextColor } from "./ui/components/barrelCell";
import { createCoreEmblemCanvas, createUnitStatSummary } from "./ui/components/coreCard";
import { createXpBar } from "./ui/components/xpBar";

const TABS = [
    ["inventory", "inventory.title"],
    ["craft", "inventory.craft"],
    ["absorb", "inventory.absorb"],
    ["shop", "inventory.shop"],
] as const;

export type InventoryTab = (typeof TABS)[number][0];
export type InventoryView = "starter" | InventoryTab;
export type InventorySubmit = (
    action: string,
    body: object
) => Promise<{ account: Account; summary?: CraftSummary }>;

interface ActiveOverlayController {
    readonly root: HTMLElement;
    readonly docked: boolean;
    close: () => void;
    applyLocale: () => void;
    setAccount: (next: Account) => void;
}

let activeController: ActiveOverlayController | null = null;
const overlayListeners = new Set<(open: boolean) => void>();

export function isInventoryOverlayOpen(): boolean {
    return activeController !== null;
}

/** In a zone the inventory is a panel beside the buttons, and the game goes on next to it. */
export function isInventoryDocked(): boolean {
    return activeController?.docked ?? false;
}

export function onInventoryOverlayChange(fn: (open: boolean) => void): () => void {
    overlayListeners.add(fn);
    return () => overlayListeners.delete(fn);
}

export function closeInventoryOverlay(): void {
    activeController?.close();
}

export function refreshInventoryOverlayLocale(): void {
    activeController?.applyLocale();
}

/** Shows a newer account in the open overlay; nothing is redrawn when it holds the same items. */
export function updateInventoryOverlay(next: Account): void {
    activeController?.setAccount(next);
}

function emitOverlayState(open: boolean): void {
    for (const fn of overlayListeners) fn(open);
}

interface CraftFeedback {
    kind: WeaponId;
    rarity: Rarity;
    summary: CraftSummary;
    all: boolean;
    animate: boolean;
}

function stackKey(kind: WeaponId, rarity: Rarity): string {
    return `${kind}:${rarity}`;
}

function groupBarrelsByWeapon(
    barrels: readonly BarrelStack[],
    predicate?: (s: BarrelStack) => boolean
): Array<{ kind: WeaponId; stacks: BarrelStack[] }> {
    const byKind = new Map<WeaponId, BarrelStack[]>();
    for (const stack of barrels) {
        if (stack.count <= 0) continue;
        if (predicate && !predicate(stack)) continue;
        let list = byKind.get(stack.kind);
        if (!list) {
            list = [];
            byKind.set(stack.kind, list);
        }
        list.push(stack);
    }
    const result: Array<{ kind: WeaponId; stacks: BarrelStack[] }> = [];
    for (const weapon of WEAPONS) {
        const list = byKind.get(weapon.id);
        if (!list || list.length === 0) continue;
        list.sort((a, b) => a.rarity - b.rarity);
        result.push({ kind: weapon.id, stacks: list });
    }
    return result;
}

function makeAlloyPill(amount: number, extraClass = ""): HTMLElement {
    const text = el("span", "ol-thin", {}, [t("account.alloy", { amount })]);
    return withIcon(el("div", `inv-alloy-pill ${extraClass}`.trim(), {}, [text]), ICONS.alloy);
}

export function openInventoryOverlay(
    initialAccount: Account,
    submit: InventorySubmit,
    describe: (error: unknown) => string,
    initialView: InventoryView,
    live = false
): void {
    activeController?.close();

    let currentAccount = initialAccount;
    let currentView: InventoryView = initialView;
    let shownView: InventoryView | null = null;
    let busy = false;
    let errorMessage = "";

    // Starter picker state
    let selectedStarter: CoreId | null = null;

    // Inventory tab state
    let openMenuUnitId: string | null = null;
    let confirmDismantleUnitId: string | null = null;
    let inspectedStackKey: string | null = null;

    // Craft tab state
    let selectedCraftKey: string | null = null;
    let craftFeedback: CraftFeedback | null = null;

    // Absorb tab state
    let selectedAbsorbKey: string | null = null;
    let absorbQty = 1;
    let absorbConfirmOpen = false;

    const overlay = el("section", `ah-layer inv-overlay is-on${live ? " is-docked" : ""}`, {
        id: "inventory-overlay",
        role: "dialog",
        "aria-modal": live ? "false" : "true",
        "aria-label": t(initialView === "starter" ? "inventory.choose" : "inventory.title"),
    });
    const shell = el("div", "ap hg-shell inv-shell");
    overlay.append(shell);

    const topBar = el("header", "hg-top inv-top");
    const errorBar = el("div", "inv-error-bar ol-thin", { role: "alert", hidden: true });
    const bodyWrap = el("div", "inv-body");
    const footerBar = el("footer", "hg-footer inv-footer");
    shell.append(topBar, errorBar, bodyWrap, footerBar);

    let headerAlloyEl: HTMLElement | null = null;

    const close = () => {
        if (activeController?.root !== overlay) return;
        window.removeEventListener("keydown", onKeyDown, true);
        const active = document.activeElement;
        if (active instanceof HTMLElement && overlay.contains(active)) active.blur();
        overlay.remove();
        activeController = null;
        emitOverlayState(false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
        if (activeController?.root !== overlay) return;
        if (e.isComposing || e.keyCode === 229) return;
        if (e.code === "Escape" || e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            if (confirmDismantleUnitId) {
                confirmDismantleUnitId = null;
                render();
                return;
            }
            if (openMenuUnitId) {
                openMenuUnitId = null;
                render();
                return;
            }
            if (absorbConfirmOpen) {
                absorbConfirmOpen = false;
                render();
                return;
            }
            close();
            return;
        }
        if (live) return;
        // Keep game/lobby shortcuts from leaking behind the full-screen overlay
        const target = e.target;
        const inInput = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
        if (!inInput && e.code !== "Home") {
            e.stopPropagation();
        }
    };

    overlay.addEventListener("click", (e) => {
        if (openMenuUnitId && !(e.target instanceof Element && e.target.closest(".inv-unit-menu-wrap"))) {
            openMenuUnitId = null;
            render();
        }
    });

    async function runAction(
        action: string,
        body: object,
        nextView: InventoryView,
        onSuccess?: (result: { account: Account; summary?: CraftSummary }) => void
    ): Promise<void> {
        if (busy) return;
        busy = true;
        errorMessage = "";
        shell.inert = true;
        try {
            const result = await submit(action, body);
            currentAccount = result.account;
            currentView = nextView;
            onSuccess?.(result);
            render();
        } catch (err) {
            errorMessage = describe(err);
            render();
        } finally {
            busy = false;
            shell.inert = false;
        }
    }

    function switchView(next: InventoryView): void {
        if (live && next === "shop") return;
        currentView = next;
        errorMessage = "";
        openMenuUnitId = null;
        confirmDismantleUnitId = null;
        absorbConfirmOpen = false;
        if (next !== "craft") craftFeedback = null;
        bodyWrap.scrollTop = 0;
        render();
    }

    function setErrorUI(): void {
        errorBar.textContent = errorMessage;
        errorBar.hidden = !errorMessage;
    }

    function renderHeader(): void {
        const closeBtn = live
            ? closeButton("inventory-close", close)
            : el(
                  "button",
                  "ab ab-gray hg-back inventory-close",
                  { type: "button", "aria-label": t("inventory.close") },
                  [t("inventory.close")]
              );
        if (!live) {
            noFocus(closeBtn);
            closeBtn.addEventListener("click", close);
        }

        if (currentView === "starter") {
            const title = el("h2", "hg-title ol", {}, [t("inventory.choose")]);
            const giftPill = withIcon(
                el("div", "inv-gift-pill ol-thin", {}, [t("inventory.gift", { amount: ECONOMY.starterAlloy })]),
                ICONS.alloy
            );
            headerAlloyEl = null;
            topBar.replaceChildren(closeBtn, title, giftPill);
            overlay.setAttribute("aria-label", t("inventory.choose"));
            return;
        }

        const title = el("h2", "hg-title ol", {}, [t("inventory.title")]);
        const tabNav = el("div", "inv-tabs", { role: "tablist", "aria-label": t("inventory.title") });
        for (const [tabId, labelKey] of TABS) {
            if (live && tabId === "shop") continue;
            const active = tabId === currentView;
            const btn = el(
                "button",
                `ab ${active ? "ab-blue is-active" : "ab-gray"} inv-tab open-${tabId}`,
                {
                    type: "button",
                    role: "tab",
                    "data-inv-tab": tabId,
                    "aria-selected": String(active),
                },
                [t(labelKey)]
            );
            noFocus(btn);
            btn.addEventListener("click", () => switchView(tabId));
            tabNav.append(btn);
        }

        headerAlloyEl = makeAlloyPill(currentAccount.alloy, "inv-header-alloy");
        topBar.replaceChildren(closeBtn, title, tabNav, headerAlloyEl);
        overlay.setAttribute("aria-label", t("inventory.title"));
    }

    function renderEmptyState(titleKey: "inventory.empty" | "inventory.noBarrels" | "inventory.noCraftableBarrels", hintKey: "inventory.emptyHint" | "inventory.noBarrelsHint"): HTMLElement {
        const children: HTMLElement[] = [
            el("div", "inv-empty-title ol-thin", {}, [t(titleKey)]),
            el("p", "inv-empty-hint", {}, [t(hintKey)]),
        ];
        if (!live) {
            const shopBtn = el("button", "ab ab-blue inv-empty-cta", { type: "button" }, [t("inventory.goShop")]);
            noFocus(shopBtn);
            shopBtn.addEventListener("click", () => switchView("shop"));
            children.push(shopBtn);
        }
        return el("div", "inv-empty-card", {}, children);
    }

    function renderStarterView(): void {
        const grid = el("div", "starter-grid", { role: "listbox", "aria-label": t("inventory.choose") });

        for (const core of CORES) {
            const isSelected = selectedStarter === core.id;
            const emblem = createCoreEmblemCanvas(core.id, 56);
            const weight = localizeText(WEIGHT_CLASS_LABELS[core.weightClass]);
            const nameText = localizeText(core.name);

            const card = el(
                "button",
                `starter-card${isSelected ? " is-selected" : ""}`,
                {
                    type: "button",
                    role: "option",
                    "data-starter": core.id,
                    "aria-selected": String(isSelected),
                    "aria-pressed": String(isSelected),
                },
                [
                    el("div", "starter-card-head", {}, [
                        el("div", "starter-emblem-box", {}, [emblem.el]),
                        el("div", "starter-title-col", {}, [
                            el("div", "starter-name ol-thin", {}, [nameText]),
                            el("div", "starter-meta-row", {}, [
                                el("span", "hg-pill hg-pill-weight ol-thin", {}, [weight]),
                                el("span", "hg-pill hg-pill-fp ol-thin", {}, [t("hangar.coreFpCap", { fp: core.fpCap })]),
                            ]),
                        ]),
                    ]),
                    el("div", "starter-role", {}, [localizeText(core.source.role)]),
                    el("p", "starter-desc", {}, [localizeText(core.description)]),
                    el("div", "starter-skills", {}, [
                        el("span", "starter-skill-tag", {}, [`F · ${localizeText(core.activeSkill.name)}`]),
                        el("span", "starter-skill-tag is-passive", {}, [localizeText(core.passiveSkill.name)]),
                    ]),
                ]
            );
            noFocus(card);
            card.addEventListener("click", () => {
                selectedStarter = core.id;
                render();
            });
            grid.append(card);
        }

        bodyWrap.className = "inv-body is-starter";
        bodyWrap.replaceChildren(grid);

        const chosenCore = selectedStarter ? CORE_BY_ID[selectedStarter] : null;
        const summary = chosenCore
            ? el("div", "starter-foot-info", {}, [
                  el("div", "starter-foot-emblem", {}, [createCoreEmblemCanvas(chosenCore.id, 34).el]),
                  el("div", "starter-foot-text", {}, [
                      el("span", "ol-thin", {}, [
                          t("inventory.starterSelected", { name: localizeText(chosenCore.name) }),
                      ]),
                      el("span", "starter-foot-sub", {}, [
                          `${localizeText(WEIGHT_CLASS_LABELS[chosenCore.weightClass])} · ${localizeText(chosenCore.source.role)}`,
                      ]),
                  ]),
              ])
            : el("div", "starter-foot-prompt ol-thin", {}, [t("inventory.starterPrompt")]);

        const confirmBtn = el(
            "button",
            "ab ab-green starter-confirm",
            {
                type: "button",
                "data-starter-confirm": "true",
                disabled: !chosenCore,
            },
            [t("inventory.starterConfirm")]
        );
        noFocus(confirmBtn);
        confirmBtn.addEventListener("click", () => {
            if (!selectedStarter) return;
            void runAction("starter", { core: selectedStarter }, "inventory");
        });

        footerBar.hidden = false;
        footerBar.replaceChildren(summary, confirmBtn);
    }

    function renderInventoryTab(): void {
        footerBar.hidden = true;
        footerBar.replaceChildren();

        // Left column: Core units
        const unitsHead = el("div", "inv-sec-head", {}, [
            el("h3", "inv-sec-title ol-thin", {}, [
                `${t("inventory.cores")} (${currentAccount.cores.length})`,
            ]),
        ]);
        const unitsList = el("div", "inv-units-list");

        if (currentAccount.cores.length === 0) {
            unitsList.append(renderEmptyState("inventory.empty", "inventory.emptyHint"));
        } else {
            for (const unit of currentAccount.cores) {
                unitsList.append(buildCoreUnitCard(unit));
            }
        }
        const unitsSection = el("section", "inv-pane inv-pane-units", {}, [unitsHead, unitsList]);

        // Right column: Barrels grouped by weapon type & sorted by rarity
        const totalBarrels = currentAccount.barrels.reduce((sum, s) => sum + s.count, 0);
        const barrelsHead = el("div", "inv-sec-head", {}, [
            el("h3", "inv-sec-title ol-thin", {}, [`${t("inventory.barrels")} (${totalBarrels})`]),
        ]);
        const groups = groupBarrelsByWeapon(currentAccount.barrels);
        const barrelsList = el("div", "inv-barrels-list");

        if (groups.length === 0) {
            barrelsList.append(renderEmptyState("inventory.noBarrels", "inventory.noBarrelsHint"));
        } else {
            for (const group of groups) {
                const weapon = WEAPON_BY_ID[group.kind];
                const cells = group.stacks.map((stack) => {
                    const key = stackKey(stack.kind, stack.rarity);
                    const rarityName = localizeText(RARITIES[stack.rarity].name);
                    const fullName = formatBarrelName(stack.kind, stack.rarity);
                    const fp = weaponRarityFP(stack.kind, stack.rarity);
                    return createBarrelCell({
                        kind: stack.kind,
                        rarity: stack.rarity,
                        count: stack.count,
                        bottomLabel: rarityName,
                        selected: inspectedStackKey === key,
                        title: `${fullName} ×${stack.count} · ${fp} FP`,
                        ariaLabel: `${fullName} ×${stack.count}`,
                        onClick: () => {
                            inspectedStackKey = inspectedStackKey === key ? null : key;
                            render();
                        },
                    });
                });
                barrelsList.append(
                    el("div", "inv-barrel-row", { "data-weapon-row": group.kind }, [
                        el("div", "inv-barrel-row-head", {}, [
                            el("span", "inv-barrel-row-name ol-thin", {}, [localizeText(weapon.name)]),
                        ]),
                        el("div", "inv-barrel-cells", {}, cells),
                    ])
                );
            }
        }

        const inspectedStack = inspectedStackKey
            ? currentAccount.barrels.find((b) => stackKey(b.kind, b.rarity) === inspectedStackKey && b.count > 0) ?? null
            : null;
        const barrelsChildren: HTMLElement[] = [barrelsHead, barrelsList];
        if (inspectedStack) {
            const fullName = formatBarrelName(inspectedStack.kind, inspectedStack.rarity);
            const fp = weaponRarityFP(inspectedStack.kind, inspectedStack.rarity);
            const absorbEach = ECONOMY.absorb[inspectedStack.rarity];

            const actionBtns: HTMLElement[] = [];
            if (inspectedStack.rarity < 7) {
                const goCraft = el("button", "ab ab-green hg-btn-sm", { type: "button" }, [t("inventory.goCraft")]);
                noFocus(goCraft);
                goCraft.addEventListener("click", () => {
                    selectedCraftKey = stackKey(inspectedStack.kind, inspectedStack.rarity);
                    switchView("craft");
                });
                actionBtns.push(goCraft);
            }
            const goAbsorb = el("button", "ab ab-blue hg-btn-sm", { type: "button" }, [t("inventory.goAbsorb")]);
            noFocus(goAbsorb);
            goAbsorb.addEventListener("click", () => {
                selectedAbsorbKey = stackKey(inspectedStack.kind, inspectedStack.rarity);
                absorbQty = 1;
                switchView("absorb");
            });
            actionBtns.push(goAbsorb);

            barrelsChildren.push(
                el("div", "inv-inspect-bar", {}, [
                    el("div", "inv-inspect-info", {}, [
                        el("span", "inv-inspect-name ol-thin", { style: `color:${rarityTextColor(inspectedStack.rarity)}` }, [
                            `${fullName} ×${inspectedStack.count}`,
                        ]),
                        el("span", "inv-inspect-meta", {}, [
                            `${fp} FP · ${t("inventory.perBarrel", { price: absorbEach })}`,
                        ]),
                    ]),
                    el("div", "inv-inspect-actions", {}, actionBtns),
                ])
            );
        }

        const barrelsSection = el("section", "inv-pane inv-pane-barrels", {}, barrelsChildren);

        bodyWrap.className = "inv-body is-inventory";
        bodyWrap.replaceChildren(el("div", "inv-cols", {}, [unitsSection, barrelsSection]));
    }

    function buildCoreUnitCard(unit: CoreUnit): HTMLElement {
        const core = CORE_BY_ID[unit.core];
        const name = localizeText(core.name);
        const emblem = createCoreEmblemCanvas(unit.core, 48);
        const menuOpen = openMenuUnitId === unit.id;
        const confirming = confirmDismantleUnitId === unit.id;

        const pills: HTMLElement[] = [
            el("span", "hg-pill hg-pill-fp ol-thin", {}, [t("inventory.unit", { name, level: unit.level })]),
        ];
        if (unit.unspent > 0) {
            pills.push(
                el("span", "hg-pill hg-pill-warn ol-thin", {}, [
                    t("inventory.unitUnspentShort", { count: unit.unspent }),
                ])
            );
        }
        if (unit.talents.length > 0) {
            pills.push(
                el("span", "hg-pill hg-pill-active ol-thin", {}, [
                    unit.talents.length === 1
                        ? t("inventory.unitTalentsOne")
                        : t("inventory.unitTalents", { count: unit.talents.length }),
                ])
            );
        }

        const headerChildren: HTMLElement[] = [
            el("div", "inv-unit-emblem-box", {}, [emblem.el]),
            el("div", "inv-unit-main", {}, [
                el("div", "inv-unit-title-row", {}, pills),
                createXpBar(unit, { compact: true }),
                createUnitStatSummary(unit),
            ]),
        ];

        if (!live) {
            const menuBtn = withIcon(
                el("button", "ab ab-gray inv-unit-menu-btn", {
                    type: "button",
                    "aria-haspopup": "menu",
                    "aria-expanded": String(menuOpen),
                    "aria-label": t("inventory.unitMenu"),
                    title: t("inventory.unitMenu"),
                }),
                ICONS.more
            );
            noFocus(menuBtn);
            menuBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                openMenuUnitId = menuOpen ? null : unit.id;
                render();
            });

            const menuWrapChildren: HTMLElement[] = [menuBtn];
            if (menuOpen) {
                const dismantleBtn = el(
                    "button",
                    "ab ab-red hg-btn-sm dismantle",
                    { type: "button", role: "menuitem" },
                    [t("inventory.dismantle")]
                );
                noFocus(dismantleBtn);
                dismantleBtn.addEventListener("click", (e) => {
                    e.stopPropagation();
                    openMenuUnitId = null;
                    confirmDismantleUnitId = unit.id;
                    render();
                });
                menuWrapChildren.push(el("div", "inv-unit-menu", { role: "menu" }, [dismantleBtn]));
            }
            headerChildren.push(el("div", "inv-unit-menu-wrap", {}, menuWrapChildren));
        }

        const cardChildren: HTMLElement[] = [el("div", "inv-unit-top", {}, headerChildren)];
        if (confirming) {
            const { cores } = currentAccount;
            const locksUpgrades = alloyUpgradesUnlocked(cores) && !alloyUpgradesUnlocked(cores.filter((c) => c.id !== unit.id));
            const cancelBtn = el("button", "ab ab-gray hg-btn-sm cancel-dismantle", { type: "button" }, [
                t("inventory.cancel"),
            ]);
            noFocus(cancelBtn);
            cancelBtn.addEventListener("click", () => {
                confirmDismantleUnitId = null;
                render();
            });
            const acceptBtn = el("button", "ab ab-red hg-btn-sm confirm-dismantle", { type: "button" }, [
                t("inventory.dismantle"),
            ]);
            noFocus(acceptBtn);
            acceptBtn.addEventListener("click", () => {
                confirmDismantleUnitId = null;
                void runAction("dismantle", { unit: unit.id }, "inventory");
            });
            cardChildren.push(
                el("div", "inv-confirm-strip", { role: "alert" }, [
                    el("span", "inv-confirm-msg ol-thin", {}, [
                        t("inventory.confirm", { name }) +
                            (locksUpgrades ? t("inventory.confirmLocksUpgrades", { level: ECONOMY.alloyUpgradeLevel }) : ""),
                    ]),
                    el("div", "inv-confirm-btns", {}, [cancelBtn, acceptBtn]),
                ])
            );
        }

        return el(
            "article",
            `inv-unit-card${confirming ? " is-confirming" : ""}`,
            { "data-unit": unit.core, "data-unit-id": unit.id },
            cardChildren
        );
    }

    function renderCraftTab(): void {
        footerBar.hidden = true;
        footerBar.replaceChildren();

        const eligibleStacks = currentAccount.barrels.filter((s) => s.count > 0 && s.rarity < 7);
        const groups = groupBarrelsByWeapon(eligibleStacks);

        // Keep current selection if still owned, or if we just crafted it and want to show the outcome
        let activeKind: WeaponId | null = null;
        let activeRarity: Rarity | null = null;
        let activeStack: BarrelStack | null = null;

        if (selectedCraftKey) {
            const found = eligibleStacks.find((s) => stackKey(s.kind, s.rarity) === selectedCraftKey);
            if (found) {
                activeStack = found;
                activeKind = found.kind;
                activeRarity = found.rarity;
            } else if (craftFeedback && stackKey(craftFeedback.kind, craftFeedback.rarity) === selectedCraftKey) {
                activeKind = craftFeedback.kind;
                activeRarity = craftFeedback.rarity;
            }
        }
        if (!activeKind) {
            const preferred = eligibleStacks.find((s) => s.count >= ECONOMY.craft.cost) ?? eligibleStacks[0] ?? null;
            if (preferred) {
                activeStack = preferred;
                activeKind = preferred.kind;
                activeRarity = preferred.rarity;
                selectedCraftKey = stackKey(preferred.kind, preferred.rarity);
            }
        }

        // Left pane: Barrel picker
        const pickerHead = el("div", "inv-sec-head", {}, [
            el("h3", "inv-sec-title ol-thin", {}, [t("inventory.barrels")]),
        ]);
        const pickerBody = el("div", "inv-barrels-list");
        if (groups.length === 0) {
            pickerBody.append(
                renderEmptyState(
                    currentAccount.barrels.some((b) => b.count > 0) ? "inventory.noCraftableBarrels" : "inventory.noBarrels",
                    "inventory.noBarrelsHint"
                )
            );
        } else {
            for (const group of groups) {
                const weapon = WEAPON_BY_ID[group.kind];
                const cells = group.stacks.map((stack) => {
                    const key = stackKey(stack.kind, stack.rarity);
                    const fullName = formatBarrelName(stack.kind, stack.rarity);
                    const rate = formatPercent(craftRate(stack.rarity, stack.pity));
                    return createBarrelCell({
                        kind: stack.kind,
                        rarity: stack.rarity,
                        count: stack.count,
                        bottomLabel: rate,
                        selected: selectedCraftKey === key,
                        dimmed: stack.count < ECONOMY.craft.cost,
                        title: `${fullName} ×${stack.count} · ${rate}`,
                        ariaLabel: `${fullName} ×${stack.count} (${rate})`,
                        onClick: () => {
                            selectedCraftKey = key;
                            craftFeedback = null;
                            render();
                            if (window.innerWidth <= 820) bodyWrap.scrollTop = 0;
                        },
                    });
                });
                pickerBody.append(
                    el("div", "inv-barrel-row", { "data-weapon-row": group.kind }, [
                        el("div", "inv-barrel-row-head", {}, [
                            el("span", "inv-barrel-row-name ol-thin", {}, [localizeText(weapon.name)]),
                        ]),
                        el("div", "inv-barrel-cells", {}, cells),
                    ])
                );
            }
        }
        const pickerPane = el("section", "inv-pane inv-pane-picker", {}, [pickerHead, pickerBody]);

        // Right pane: Florr-style 5-slot forge
        const forgeChildren: HTMLElement[] = [];
        if (activeKind !== null && activeRarity !== null && activeRarity < 7) {
            const count = activeStack?.count ?? 0;
            const pity = activeStack?.pity ?? 0;
            const targetRarity = (activeRarity + 1) as Rarity;
            const rate = craftRate(activeRarity, pity);
            const baseRate = craftRate(activeRarity, 0);
            const pityBonus = rate - baseRate;
            const canCraft = count >= ECONOMY.craft.cost;

            const animMode =
                craftFeedback &&
                craftFeedback.animate &&
                craftFeedback.kind === activeKind &&
                craftFeedback.rarity === activeRarity
                    ? craftFeedback.summary.successes > 0
                        ? "success"
                        : "fail"
                    : "";
            if (craftFeedback) craftFeedback.animate = false;

            const forgeHeader = el("div", "craft-forge-head", {}, [
                el("span", "craft-name ol-thin", { style: `color:${rarityTextColor(activeRarity)}` }, [
                    formatBarrelName(activeKind, activeRarity),
                ]),
                el("span", "craft-arrow ol-thin", {}, ["→"]),
                el("span", "craft-name ol-thin", { style: `color:${rarityTextColor(targetRarity)}` }, [
                    formatBarrelName(activeKind, targetRarity),
                ]),
            ]);

            // 5-slot pentagon around central result slot
            const ring = el("div", `craft-ring${animMode ? ` is-anim-${animMode}` : ""}`, {
                "data-craft-kind": activeKind,
                "data-craft-rarity": String(activeRarity),
            });
            const filledSlots = Math.min(ECONOMY.craft.cost, count);
            for (let i = 0; i < ECONOMY.craft.cost; i++) {
                const angleRad = -Math.PI / 2 + (i * Math.PI * 2) / ECONOMY.craft.cost;
                const px = 50 + Math.cos(angleRad) * 37;
                const py = 50 + Math.sin(angleRad) * 37;
                const slot = el("div", `craft-slot${i < filledSlots ? " is-filled" : " is-empty"}`, {
                    style: `left:${px.toFixed(1)}%;top:${py.toFixed(1)}%`,
                });
                if (i < filledSlots) {
                    slot.append(
                        createBarrelCell({
                            kind: activeKind,
                            rarity: activeRarity,
                            size: "sm",
                            interactive: false,
                        })
                    );
                } else {
                    slot.append(el("div", "craft-slot-socket"));
                }
                ring.append(slot);
            }

            const centerSlot = el("div", `craft-center-slot${animMode === "success" ? " is-pop" : ""}`, {}, [
                createBarrelCell({
                    kind: activeKind,
                    rarity: targetRarity,
                    size: "md",
                    interactive: false,
                    dimmed: animMode !== "success",
                }),
            ]);
            ring.append(centerSlot);

            if (animMode === "fail" && craftFeedback) {
                ring.append(
                    el("div", "craft-loss-burst ol-thin", { "aria-hidden": "true" }, [
                        `-${craftFeedback.summary.lost}`,
                    ])
                );
            }

            const rateCard = el("div", "craft-rate-card", {}, [
                el("div", "craft-rate-main", {}, [
                    el("span", "craft-rate-lbl ol-thin", {}, [t("inventory.successRate")]),
                    el("strong", "craft-rate-val ol", {}, [formatPercent(rate)]),
                ]),
                ...(pityBonus > 0
                    ? [
                          el("div", "craft-pity-pill ol-thin", {}, [
                              t("inventory.pityBonus", { base: formatPercent(baseRate), bonus: formatPercent(pityBonus) }),
                          ]),
                      ]
                    : []),
                el("div", `craft-stock-line ol-thin${canCraft ? "" : " is-short"}`, {}, [
                    canCraft
                        ? t("inventory.inStock", { count })
                        : `${t("inventory.inStock", { count })} · ${t("inventory.needToCraft", { cost: ECONOMY.craft.cost })}`,
                ]),
            ]);

            const doCraft = (all: boolean) => {
                if (!canCraft) return;
                const k = activeKind!;
                const r = activeRarity!;
                void runAction("craft", { kind: k, rarity: r, all }, "craft", (res) => {
                    if (res.summary) {
                        craftFeedback = { kind: k, rarity: r, summary: res.summary, all, animate: true };
                    }
                });
            };

            const onceBtn = el(
                "button",
                "ab ab-green craft-once",
                { type: "button", disabled: !canCraft },
                [t("inventory.once")]
            );
            noFocus(onceBtn);
            onceBtn.addEventListener("click", () => doCraft(false));

            const allBtn = el(
                "button",
                "ab ab-blue craft-all",
                { type: "button", disabled: !canCraft },
                [t("inventory.all")]
            );
            noFocus(allBtn);
            allBtn.addEventListener("click", () => doCraft(true));

            const actions = el("div", "craft-actions", {}, [onceBtn, allBtn]);

            const centerChildren: HTMLElement[] = [
                forgeHeader,
                el("div", "craft-stage-grid", {}, [ring, el("div", "craft-side", {}, [rateCard, actions])]),
            ];
            if (craftFeedback && craftFeedback.kind === activeKind && craftFeedback.rarity === activeRarity) {
                const { successes, lost } = craftFeedback.summary;
                const tone = successes > 0 ? "ok" : "bad";
                const headline = craftFeedback.all
                    ? t("inventory.craftAllSummary", { successes, lost })
                    : t("inventory.result", { successes, lost });
                centerChildren.push(
                    el("div", `craft-summary is-${tone} ol-thin`, { role: "status" }, [headline])
                );
            }

            const { cost, minLoss, maxLoss, pity: pityStep } = ECONOMY.craft;
            forgeChildren.push(
                el("div", "craft-forge-center", {}, centerChildren),
                el("p", "inv-help-note", {}, [
                    pityStep > 0
                        ? t("inventory.craftHelpPity", { cost, minLoss, maxLoss, pity: pityStep })
                        : t("inventory.craftHelp", { cost, minLoss, maxLoss }),
                ])
            );
        } else {
            forgeChildren.push(
                el("div", "craft-forge-center", {}, [
                    renderEmptyState(
                        currentAccount.barrels.some((b) => b.count > 0) ? "inventory.noCraftableBarrels" : "inventory.noBarrels",
                        "inventory.noBarrelsHint"
                    ),
                ])
            );
        }

        const forgePane = el("section", "inv-pane inv-pane-forge", {}, forgeChildren);
        bodyWrap.className = "inv-body is-craft";
        bodyWrap.replaceChildren(el("div", "inv-split", {}, [pickerPane, forgePane]));
    }

    function renderAbsorbTab(): void {
        footerBar.hidden = true;
        footerBar.replaceChildren();

        const ownedStacks = currentAccount.barrels.filter((s) => s.count > 0);
        const groups = groupBarrelsByWeapon(ownedStacks);

        let activeStack = selectedAbsorbKey
            ? ownedStacks.find((s) => stackKey(s.kind, s.rarity) === selectedAbsorbKey) ?? null
            : null;
        if (!activeStack && ownedStacks.length > 0) {
            activeStack = ownedStacks[0];
            selectedAbsorbKey = stackKey(activeStack.kind, activeStack.rarity);
            absorbQty = 1;
            absorbConfirmOpen = false;
        }
        if (activeStack) {
            absorbQty = Math.max(1, Math.min(activeStack.count, absorbQty));
        }

        // Left pane: Barrel picker
        const pickerHead = el("div", "inv-sec-head", {}, [
            el("h3", "inv-sec-title ol-thin", {}, [t("inventory.barrels")]),
        ]);
        const pickerBody = el("div", "inv-barrels-list");
        if (groups.length === 0) {
            pickerBody.append(renderEmptyState("inventory.noBarrels", "inventory.noBarrelsHint"));
        } else {
            for (const group of groups) {
                const weapon = WEAPON_BY_ID[group.kind];
                const cells = group.stacks.map((stack) => {
                    const key = stackKey(stack.kind, stack.rarity);
                    const fullName = formatBarrelName(stack.kind, stack.rarity);
                    const value = ECONOMY.absorb[stack.rarity];
                    return createBarrelCell({
                        kind: stack.kind,
                        rarity: stack.rarity,
                        count: stack.count,
                        bottomLabel: `+${value}`,
                        selected: selectedAbsorbKey === key,
                        title: `${fullName} ×${stack.count} · ${t("inventory.perBarrel", { price: value })}`,
                        ariaLabel: `${fullName} ×${stack.count}`,
                        onClick: () => {
                            selectedAbsorbKey = key;
                            absorbQty = 1;
                            absorbConfirmOpen = false;
                            render();
                            if (window.innerWidth <= 820) bodyWrap.scrollTop = 0;
                        },
                    });
                });
                pickerBody.append(
                    el("div", "inv-barrel-row", { "data-weapon-row": group.kind }, [
                        el("div", "inv-barrel-row-head", {}, [
                            el("span", "inv-barrel-row-name ol-thin", {}, [localizeText(weapon.name)]),
                        ]),
                        el("div", "inv-barrel-cells", {}, cells),
                    ])
                );
            }
        }
        const pickerPane = el("section", "inv-pane inv-pane-picker", {}, [pickerHead, pickerBody]);

        // Right pane: Absorb chamber
        const chamberChildren: HTMLElement[] = [];
        if (activeStack) {
            const stack = activeStack;
            const fullName = formatBarrelName(stack.kind, stack.rarity);
            const unitPrice = ECONOMY.absorb[stack.rarity];

            const itemHeader = el("div", "absorb-head", {}, [
                createBarrelCell({
                    kind: stack.kind,
                    rarity: stack.rarity,
                    count: stack.count,
                    size: "lg",
                    interactive: false,
                }),
                el("div", "absorb-head-info", {}, [
                    el("div", "absorb-item-name ol", { style: `color:${rarityTextColor(stack.rarity)}` }, [fullName]),
                    el("div", "absorb-item-meta ol-thin", {}, [
                        `${t("inventory.inStock", { count: stack.count })} · ${t("inventory.perBarrel", { price: unitPrice })}`,
                    ]),
                ]),
            ]);

            const payoutVal = withIcon(
                el("div", "absorb-payout-val ol", {}, [t("inventory.absorbPayout", { alloy: unitPrice * absorbQty })]),
                ICONS.alloy
            );
            const previewDesc = el("div", "absorb-preview-desc ol-thin", {}, [
                t("inventory.absorbConfirm", {
                    name: fullName,
                    count: absorbQty,
                    alloy: unitPrice * absorbQty,
                }),
            ]);
            const previewBox = el("div", "absorb-preview", {}, [payoutVal, previewDesc]);

            const slider = el("input", "ct-slider absorb-slider", {
                type: "range",
                min: "1",
                max: String(stack.count),
                value: String(absorbQty),
                "aria-label": t("inventory.quantity", { name: fullName }),
            });
            const qtyInput = el("input", "hg-num-input absorb-count", {
                type: "number",
                min: "1",
                max: String(stack.count),
                value: String(absorbQty),
                "aria-label": t("inventory.quantity", { name: fullName }),
            });
            const decBtn = el("button", "ab ab-gray hg-btn-sm absorb-dec", { type: "button" }, ["−"]);
            const incBtn = el("button", "ab ab-gray hg-btn-sm absorb-inc", { type: "button" }, ["+"]);
            const maxBtn = el("button", "ab ab-gray hg-btn-sm absorb-max", { type: "button" }, [
                t("inventory.absorbMax"),
            ]);
            noFocus(decBtn);
            noFocus(incBtn);
            noFocus(maxBtn);

            const actionWrap = el("div", "absorb-action-wrap");

            const syncQty = (raw: number, fromInput = false) => {
                const valid = Number.isInteger(raw) && raw >= 1 && raw <= stack.count;
                if (valid) {
                    absorbQty = raw;
                    slider.value = String(raw);
                    if (!fromInput) qtyInput.value = String(raw);
                }
                decBtn.disabled = absorbQty <= 1;
                incBtn.disabled = absorbQty >= stack.count;
                maxBtn.disabled = absorbQty >= stack.count;
                const displayQty = valid ? raw : absorbQty;
                const total = unitPrice * displayQty;
                payoutVal.lastChild!.textContent = t("inventory.absorbPayout", { alloy: total });
                previewDesc.textContent = t("inventory.absorbConfirm", {
                    name: fullName,
                    count: displayQty,
                    alloy: total,
                });
                const absorbTrigger = actionWrap.querySelector<HTMLButtonElement>(".absorb, .confirm-absorb");
                if (absorbTrigger) absorbTrigger.disabled = !valid;
            };

            decBtn.addEventListener("click", () => syncQty(absorbQty - 1));
            incBtn.addEventListener("click", () => syncQty(absorbQty + 1));
            maxBtn.addEventListener("click", () => syncQty(stack.count));
            slider.addEventListener("input", () => syncQty(Number(slider.value)));
            qtyInput.addEventListener("input", () => syncQty(Number(qtyInput.value), true));
            if (live) {
                // A field that keeps the focus would keep the keys from the game
                slider.addEventListener("change", () => slider.blur());
                qtyInput.addEventListener("keydown", (e) => {
                    if (e.key === "Enter") qtyInput.blur();
                });
            }

            const renderActionBar = () => {
                if (absorbConfirmOpen) {
                    const cancelBtn = el("button", "ab ab-gray cancel-absorb", { type: "button" }, [
                        t("inventory.cancel"),
                    ]);
                    noFocus(cancelBtn);
                    cancelBtn.addEventListener("click", () => {
                        absorbConfirmOpen = false;
                        renderActionBar();
                    });
                    const confirmBtn = el("button", "ab ab-red confirm-absorb", { type: "button" }, [
                        t("inventory.absorb"),
                    ]);
                    noFocus(confirmBtn);
                    confirmBtn.addEventListener("click", () => {
                        const qty = Number(qtyInput.value);
                        if (!Number.isInteger(qty) || qty < 1 || qty > stack.count) return;
                        const earned = qty * unitPrice;
                        const originEl = payoutVal;
                        absorbConfirmOpen = false;
                        void runAction("absorb", { kind: stack.kind, rarity: stack.rarity, count: qty }, "absorb", () => {
                            absorbQty = 1;
                            // Fly from the payout box coordinates to the header Alloy balance
                            flyAlloyBadge(originEl, headerAlloyEl, earned);
                        });
                    });
                    actionWrap.replaceChildren(cancelBtn, confirmBtn);
                } else {
                    const triggerBtn = el("button", "ab ab-blue absorb", { type: "button" }, [
                        t("inventory.absorb"),
                    ]);
                    noFocus(triggerBtn);
                    triggerBtn.addEventListener("click", () => {
                        const qty = Number(qtyInput.value);
                        if (!Number.isInteger(qty) || qty < 1 || qty > stack.count) return;
                        absorbQty = qty;
                        absorbConfirmOpen = true;
                        renderActionBar();
                    });
                    actionWrap.replaceChildren(triggerBtn);
                }
            };

            renderActionBar();
            syncQty(absorbQty);

            const qtyControls = el("div", "absorb-qty-controls", {}, [
                el("div", "absorb-stepper", {}, [decBtn, slider, incBtn, maxBtn]),
                qtyInput,
            ]);

            chamberChildren.push(
                el("div", "absorb-chamber-center", {}, [
                    itemHeader,
                    qtyControls,
                    previewBox,
                    actionWrap,
                ]),
                el("p", "inv-help-note", {}, [t("inventory.absorbHelp")])
            );
        } else {
            chamberChildren.push(
                el("div", "absorb-chamber-center", {}, [
                    renderEmptyState("inventory.noBarrels", "inventory.noBarrelsHint"),
                ])
            );
        }

        const chamberPane = el("section", "inv-pane inv-pane-absorb", {}, chamberChildren);
        bodyWrap.className = "inv-body is-absorb";
        bodyWrap.replaceChildren(el("div", "inv-split", {}, [pickerPane, chamberPane]));
    }

    function renderShopTab(): void {
        footerBar.hidden = true;
        footerBar.replaceChildren();

        // Section 1: 12 Core Units
        const coreGrid = el("div", "shop-core-grid");
        for (const core of CORES) {
            const owned = currentAccount.cores.filter((u) => u.core === core.id).length;
            const full = owned >= ECONOMY.maxUnits;
            const cantAfford = currentAccount.alloy < ECONOMY.corePrice;
            const disabled = full || cantAfford;
            const reason = full
                ? t("inventory.shopFullReason", { max: ECONOMY.maxUnits })
                : cantAfford
                  ? t("inventory.funds")
                  : t("inventory.shopBuy");

            const emblem = createCoreEmblemCanvas(core.id, 44);
            const priceEl = withIcon(
                el("span", "shop-price ol-thin", {}, [t("inventory.cost", { price: ECONOMY.corePrice })]),
                ICONS.alloy
            );

            const card = el(
                "button",
                `shop-card shop-core-card${disabled ? " is-disabled" : ""}`,
                {
                    type: "button",
                    "data-buy-core": core.id,
                    disabled,
                    title: localizeText(core.description),
                },
                [
                    el("div", "shop-card-head", {}, [
                        el("div", "shop-emblem-box", {}, [emblem.el]),
                        el("div", "shop-card-titles", {}, [
                            el("div", "shop-card-name ol-thin", {}, [localizeText(core.name)]),
                            el("div", "shop-card-badges", {}, [
                                el("span", "hg-pill hg-pill-weight ol-thin", {}, [
                                    localizeText(WEIGHT_CLASS_LABELS[core.weightClass]),
                                ]),
                                el("span", `hg-pill ${full ? "hg-pill-warn" : "hg-pill-fp"} ol-thin`, {}, [
                                    t("inventory.ownedRatio", { count: owned, max: ECONOMY.maxUnits }),
                                ]),
                            ]),
                        ]),
                    ]),
                    el("div", "shop-card-foot", {}, [
                        priceEl,
                        el("span", `shop-card-state ol-thin${disabled ? " is-reason" : " is-buy"}`, {}, [reason]),
                    ]),
                ]
            );
            noFocus(card);
            card.addEventListener("click", () => void runAction("buy", { type: "core", item: core.id }, "shop"));
            coreGrid.append(card);
        }

        // Section 2: 17 Common Barrels
        const barrelGrid = el("div", "shop-barrel-grid");
        for (const weapon of WEAPONS) {
            const owned = currentAccount.barrels.find((b) => b.kind === weapon.id && b.rarity === 0)?.count ?? 0;
            const cantAfford = currentAccount.alloy < ECONOMY.barrelPrice;
            const fp = weaponRarityFP(weapon.id, 0);
            const reason = cantAfford ? t("inventory.funds") : t("inventory.shopBuy");
            const priceEl = withIcon(
                el("span", "shop-price ol-thin", {}, [t("inventory.cost", { price: ECONOMY.barrelPrice })]),
                ICONS.alloy
            );

            const card = el(
                "button",
                `shop-card shop-barrel-card${cantAfford ? " is-disabled" : ""}`,
                {
                    type: "button",
                    "data-buy-barrel": weapon.id,
                    disabled: cantAfford,
                    title: localizeText(weapon.description),
                },
                [
                    el("div", "shop-card-head", {}, [
                        createBarrelCell({
                            kind: weapon.id,
                            rarity: 0,
                            size: "sm",
                            interactive: false,
                        }),
                        el("div", "shop-card-titles", {}, [
                            el("div", "shop-card-name ol-thin", {}, [localizeText(weapon.name)]),
                            el("div", "shop-card-badges", {}, [
                                el("span", "hg-pill hg-pill-fp ol-thin", {}, [`${fp} FP`]),
                                el("span", "hg-pill hg-pill-ro ol-thin", {}, [
                                    t("inventory.ownedCount", { count: owned }),
                                ]),
                            ]),
                        ]),
                    ]),
                    el("div", "shop-card-foot", {}, [
                        priceEl,
                        el("span", `shop-card-state ol-thin${cantAfford ? " is-reason" : " is-buy"}`, {}, [reason]),
                    ]),
                ]
            );
            noFocus(card);
            card.addEventListener("click", () => void runAction("buy", { type: "barrel", item: weapon.id }, "shop"));
            barrelGrid.append(card);
        }

        bodyWrap.className = "inv-body is-shop";
        bodyWrap.replaceChildren(
            el("section", "shop-section", {}, [
                el("div", "inv-sec-head", {}, [
                    el("h3", "inv-sec-title ol-thin", {}, [t("inventory.shopCores")]),
                ]),
                coreGrid,
            ]),
            el("section", "shop-section", {}, [
                el("div", "inv-sec-head", {}, [
                    el("h3", "inv-sec-title ol-thin", {}, [t("inventory.shopBarrels")]),
                ]),
                barrelGrid,
            ])
        );
    }

    function render(): void {
        // Every render builds the lists anew; within a tab they stay where the player scrolled them
        const lists = () => bodyWrap.querySelectorAll(".inv-units-list, .inv-barrels-list, .inv-pane-absorb");
        const scrolled = shownView === currentView ? [...lists()].map((list) => list.scrollTop) : [];
        shownView = currentView;
        renderHeader();
        setErrorUI();
        switch (currentView) {
            case "starter":
                renderStarterView();
                break;
            case "inventory":
                renderInventoryTab();
                break;
            case "craft":
                renderCraftTab();
                break;
            case "absorb":
                renderAbsorbTab();
                break;
            case "shop":
                renderShopTab();
                break;
        }
        lists().forEach((list, i) => (list.scrollTop = scrolled[i] ?? 0));
    }

    activeController = {
        root: overlay,
        docked: live,
        close,
        applyLocale: render,
        setAccount: (next) => {
            // An action under way brings its own, newer account
            if (busy) return;
            const shown = ({ alloy, started, cores, barrels }: Account) => JSON.stringify([alloy, started, cores, barrels]);
            const changed = shown(next) !== shown(currentAccount);
            currentAccount = next;
            if (changed) render();
        },
    };

    document.querySelector("#arena-hud")!.append(overlay);
    window.addEventListener("keydown", onKeyDown, true);
    render();
    emitOverlayState(true);
}

export function inventoryActions(
    account: Account,
    submit: InventorySubmit,
    describe: (error: unknown) => string,
    live = false
): HTMLElement[] {
    const makeBtn = (label: string, cls: string, view: InventoryView) => {
        const btn = el("button", `ab ${cls}`, { type: "button" }, [label]);
        noFocus(btn);
        btn.addEventListener("click", () => openInventoryOverlay(account, submit, describe, view, live));
        return btn;
    };

    if (!account.started) {
        return [makeBtn(t("inventory.choose"), "ab-green starter-open", "starter")];
    }
    return [
        makeBtn(t("inventory.title"), "ab-blue inventory-open", "inventory"),
        makeBtn(t("inventory.shop"), "ab-blue shop-open", "shop"),
    ];
}
