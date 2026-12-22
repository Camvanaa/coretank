import {
    CORE_BY_ID,
    MAX_MOUNTED_WEAPONS,
    RARITIES,
    WEAPONS,
    WEAPON_BY_ID,
    levelCap,
    loadoutFP,
    validateOwned,
    type Account,
    type BarrelStack,
    type CoreUnit,
    type LoadoutWeapon,
} from "../../../shared/src";
import { checkpointRadius, type ZoneState } from "../../../shared/src/expedition";
import { zoneMap } from "../../../shared/src/zoneMap";
import { account, errorText, refreshAccount, submit, updateAccount } from "../account";
import { HangarCanvasEditor } from "../hangar/canvasEditor";
import { WeaponEditorModel } from "../hangar/editorModel";
import { loadoutToPreviewBuild } from "../hangar/store";
import { formatBarrelName, formatValidationError, localizeText, t } from "../i18n";
import {
    closeInventoryOverlay,
    isInventoryOverlayOpen,
    openInventoryOverlay,
    updateInventoryOverlay,
} from "../inventory";
import type { DiepNetClient } from "../net/client";
import { ColorId } from "../protocol/constants";
import { el, isTouch, noFocus, setShown, setStyle, setText, toggleClass, withIcon } from "../ui/arena/dom";
import { ICONS } from "../ui/arena/icons";
import { TankCanvas } from "../ui/arena/tankCanvas";
import { createBarrelCell } from "../ui/components/barrelCell";
import { getUiRenderContext } from "../ui/components/renderContext";

const SWAP_RELOAD_MS = 2520; // Server expeditionSwap cooldown: 63 ticks @ 25 TPS = 2.52 s

interface GearCard {
    readonly btn: HTMLButtonElement;
    readonly tank: TankCanvas;
    readonly key: HTMLElement;
    readonly spacer: HTMLElement;
    readonly active: HTMLElement;
    readonly note: HTMLElement;
    readonly name: HTMLElement;
    readonly meta: HTMLElement;
    readonly cooldownFill: HTMLElement;
    readonly cooldownBadge: HTMLElement;
    /** Core and weapons on the tank picture. */
    drawn: string;
}

interface ActiveFieldGear {
    readonly root: HTMLElement;
    readonly editing: boolean;
    close: () => void;
    applyLocale: () => void;
    tick: (now: number) => void;
}

let activeGear: ActiveFieldGear | null = null;
const changeListeners = new Set<() => void>();
let lastSwapLoadoutId = "";
let swapCooldownUntilMs = 0;

export function isFieldGearOpen(): boolean {
    return activeGear !== null;
}

/** Called when the panel has opened, been laid out again or closed. */
export function onFieldGearChange(fn: () => void): () => void {
    changeListeners.add(fn);
    return () => changeListeners.delete(fn);
}

/** The weapon editor takes over input; the loadout bar leaves movement, aiming and firing to the game. */
export function isFieldEditorOpen(): boolean {
    return activeGear?.editing ?? false;
}

export function closeFieldGear(): void {
    activeGear?.close();
}

export function refreshFieldGearLocale(): void {
    activeGear?.applyLocale();
}

export function tickFieldGear(now: number): void {
    activeGear?.tick(now);
}

export function getSwapCooldownState(now = performance.now()): { loadoutId: string; remainingMs: number; ratio: number } {
    const remainingMs = Math.max(0, swapCooldownUntilMs - now);
    return {
        loadoutId: lastSwapLoadoutId,
        remainingMs,
        ratio: remainingMs > 0 ? Math.min(1, remainingMs / SWAP_RELOAD_MS) : 0,
    };
}

function triggerSwapCooldown(loadoutId: string): void {
    lastSwapLoadoutId = loadoutId;
    swapCooldownUntilMs = performance.now() + SWAP_RELOAD_MS;
}

function groupInventoryStacks(barrels: readonly BarrelStack[]): Array<{ kind: BarrelStack["kind"]; stacks: BarrelStack[] }> {
    const map = new Map<BarrelStack["kind"], BarrelStack[]>();
    for (const s of barrels) {
        if (s.count <= 0) continue;
        let list = map.get(s.kind);
        if (!list) map.set(s.kind, (list = []));
        list.push(s);
    }
    const groups: Array<{ kind: BarrelStack["kind"]; stacks: BarrelStack[] }> = [];
    for (const w of WEAPONS) {
        const list = map.get(w.id);
        if (!list?.length) continue;
        list.sort((a, b) => a.rarity - b.rarity);
        groups.push({ kind: w.id, stacks: list });
    }
    return groups;
}

/** Opens at once with the account the client already has; what the server knows better follows in the background. */
export function fieldGear(net: DiepNetClient, inventory: boolean): void {
    if (inventory && isInventoryOverlayOpen()) {
        closeInventoryOverlay();
        return;
    }
    if (activeGear && !inventory) {
        activeGear.close();
        return;
    }
    if (isInventoryOverlayOpen() || !account || !net.state.zone || !net.state.getPlayer()) return;

    if (inventory) {
        closeFieldGear();
        openInventoryOverlay(
            account,
            async (action, body) => {
                const result = await submit(action, body);
                net.refreshGear();
                return result;
            },
            errorText,
            "inventory",
            true
        );
        // Without an answer the panel keeps what it has, and the next action reports the problem
        refreshAccount().then(() => updateInventoryOverlay(account!), () => {});
        return;
    }

    let editing = false;
    let busy = false;
    let errorMsg = "";
    let selectedStack: BarrelStack | null = null;
    let canvasEditor: HangarCanvasEditor | null = null;
    let editorModel: WeaponEditorModel | null = null;

    const root = el("section", "field-gear fg-host", {
        id: "field-gear",
        role: "dialog",
        "aria-modal": "false",
        "aria-label": t("gear.title"),
    });

    const cards = new Map<string, GearCard>();
    let cardsRow: HTMLElement | null = null;
    let editBtn: HTMLButtonElement | null = null;
    /** What the bar shows now; `tick` compares it with the game each frame. */
    let shown: { account?: Account; zone?: ZoneState; here: boolean } = { here: false };

    const cleanupEditor = () => {
        if (canvasEditor) {
            canvasEditor.destroy();
            canvasEditor = null;
        }
        editorModel = null;
    };

    const close = () => {
        if (activeGear?.root !== root) return;
        window.removeEventListener("keydown", onKeyDown, true);
        cleanupEditor();
        const active = document.activeElement;
        if (active instanceof HTMLElement && root.contains(active)) active.blur();
        root.remove();
        activeGear = null;
        for (const fn of changeListeners) fn();
    };

    const onKeyDown = (e: KeyboardEvent) => {
        if (activeGear?.root !== root) return;
        if (e.isComposing || e.keyCode === 229 || e.target instanceof HTMLInputElement) return;
        if (e.code === "Escape" || e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            close();
            return;
        }
        if (e.code === "KeyL" && !e.repeat) {
            e.preventDefault();
            e.stopPropagation();
            close();
            return;
        }
        if (!editing && /^[1-9]$/.test(e.key) && !e.repeat) {
            e.preventDefault();
            e.stopPropagation();
            root.querySelector<HTMLButtonElement>(`[data-switch="${e.key}"]`)?.click();
        }
    };

    const atCheckpoint = (): boolean => {
        const p = net.state.getPlayer();
        if (!p) return false;
        return zoneMap(net.state.serverGamemode).checkpoints.some(
            (c) => Math.hypot(p.x - c.x, p.y - c.y) <= checkpointRadius
        );
    };

    const saveCurrentWeapons = async (nextWeapons: LoadoutWeapon[]) => {
        const zone = net.state.zone;
        if (!zone || busy) return;
        const current = account!.loadouts.find((l) => l.id === zone.loadout && l.unit === zone.unit.id);
        if (!current) return;
        const draft = { ...current, weapons: nextWeapons };
        const validation = validateOwned(draft, account!);
        if (!validation.valid) {
            errorMsg = formatValidationError(validation.errors[0]);
            render();
            return;
        }
        busy = true;
        errorMsg = "";
        root.inert = true;
        try {
            await updateAccount("save-loadout", draft);
            net.sendSetLoadout(current.id);
            triggerSwapCooldown(current.id);
            render();
        } catch (err) {
            errorMsg = errorText(err);
            render();
        } finally {
            busy = false;
            root.inert = false;
        }
    };

    /** The account with the deployed unit as the zone reports it, which is ahead of the last account read. */
    const liveAccount = (unit: CoreUnit): Account => ({
        ...account!,
        cores: account!.cores.map((u) => (u.id === unit.id ? unit : u)),
    });

    const createCard = (id: string): GearCard => {
        const { sprites } = getUiRenderContext();
        const tank = new TankCanvas(sprites);
        tank.el.className = "fg-card-tank";
        const key = el("kbd", "fg-card-key");
        const spacer = el("span", "fg-card-key-spacer");
        const active = el("span", "hg-pill hg-pill-active ol-thin", {}, [t("gear.activeBadge")]);
        const note = el("span", "hg-pill ol-thin");
        const name = el("span", "fg-card-name ol-thin");
        const meta = el("span", "fg-card-meta");
        const cooldownFill = el("div", "fg-card-cd-fill");
        const cooldownBadge = el("span", "fg-card-cd-badge ol-thin", { hidden: true });
        const btn = el("button", "fg-card", { type: "button", "data-loadout-id": id }, [
            cooldownFill,
            el("div", "fg-card-top", {}, [key, spacer, active, note, cooldownBadge]),
            el("div", "fg-card-mid", {}, [tank.el, el("div", "fg-card-info", {}, [name, meta])]),
        ]);
        noFocus(btn);
        btn.addEventListener("click", () => {
            net.sendSetLoadout(id);
            triggerSwapCooldown(id);
            close();
        });
        return { btn, tank, key, spacer, active, note, name, meta, cooldownFill, cooldownBadge, drawn: "" };
    };

    /** Brings the open bar in line with the account and the zone, touching only what differs. */
    const syncQuickbar = () => {
        const zone = net.state.zone;
        if (!zone || !cardsRow) return;
        shown = { account, zone, here: atCheckpoint() };
        const owned = liveAccount(zone.unit);

        for (const id of cards.keys()) {
            if (owned.loadouts.some((l) => l.id === id)) continue;
            cards.get(id)!.btn.remove();
            cards.delete(id);
        }
        for (const [idx, item] of owned.loadouts.entries()) {
            let card = cards.get(item.id);
            if (!card) cards.set(item.id, (card = createCard(item.id)));
            const { btn } = card;
            if (cardsRow.children[idx] !== btn) cardsRow.insertBefore(btn, cardsRow.children[idx] ?? null);

            const look = JSON.stringify([item.core, item.weapons]);
            if (card.drawn !== look) {
                card.drawn = look;
                const { palette } = getUiRenderContext();
                const dpr = window.devicePixelRatio || 1;
                const build = loadoutToPreviewBuild(item, -7200 - idx);
                card.tank.draw(build, palette, 44, dpr, 0.24, -Math.PI / 6, 0.5, true, 44, ColorId.Tank);
                const best = Math.max(-1, ...item.weapons.map((w) => w.rarity));
                if (RARITIES[best]) btn.style.setProperty("--rarity", RARITIES[best].color);
                else btn.style.removeProperty("--rarity");
            }

            const { fpCap, valid } = validateOwned(item, owned);
            const locked = !shown.here && item.unit !== zone.unit.id;
            setShown(card.key, idx < 9);
            setShown(card.spacer, idx >= 9);
            setText(card.key, String(idx + 1));
            if (btn.dataset.switch !== String(idx + 1)) btn.dataset.switch = String(idx + 1);
            setText(card.name, item.name);
            setText(
                card.meta,
                t("home.loadoutMeta", {
                    core: localizeText(CORE_BY_ID[item.core].name),
                    used: loadoutFP(item.weapons),
                    cap: fpCap,
                })
            );
            const isActive = item.id === zone.loadout;
            toggleClass(btn, "is-active", isActive);
            setShown(card.active, isActive);
            setShown(card.note, locked || !valid);
            toggleClass(card.note, "hg-pill-ro", locked);
            toggleClass(card.note, "hg-pill-warn", !locked && !valid);
            setText(card.note, t(locked ? "gear.checkpointOnly" : "home.needsAdjustment"));
            const disabled = locked || !valid;
            toggleClass(btn, "is-disabled", disabled);
            if (btn.disabled !== disabled) btn.disabled = disabled;
        }

        const canEdit = owned.loadouts.some((l) => l.id === zone.loadout && l.unit === zone.unit.id);
        if (editBtn && editBtn.disabled === canEdit) editBtn.disabled = !canEdit;
        syncMore();
    };

    // Fades the edge where more cards wait, on both the desktop row and the phone list
    const syncMore = () => {
        if (!cardsRow) return;
        const { scrollTop, scrollHeight, clientHeight, scrollLeft, scrollWidth, clientWidth } = cardsRow;
        toggleClass(cardsRow, "has-more-below", scrollHeight - clientHeight - scrollTop > 4);
        toggleClass(cardsRow, "has-more-right", scrollWidth - clientWidth - scrollLeft > 4);
    };

    const renderQuickbar = () => {
        cleanupEditor();
        cards.clear();
        if (!net.state.zone) {
            close();
            return;
        }

        editBtn = withIcon(
            el("button", "ab ab-blue inv-tab fg-edit-btn", { type: "button" }, [t("gear.editWeapons")]),
            ICONS.wrench
        );
        noFocus(editBtn);
        editBtn.addEventListener("click", () => {
            editing = true;
            errorMsg = "";
            render();
        });

        const closeBtn = el("button", "ab ab-gray inv-tab fg-close-btn", { type: "button" }, [
            t("inventory.close"),
        ]);
        noFocus(closeBtn);
        closeBtn.addEventListener("click", close);

        const head = el("div", "fg-bar-head", {}, [
            el("div", "fg-bar-title-wrap", {}, [
                el("span", "fg-bar-title ol-thin", {}, [t("gear.title")]),
                el("span", "fg-bar-hint ol-thin", {}, [
                    t(isTouch() ? "gear.quickHintTouch" : "gear.quickHint"),
                ]),
            ]),
            el("div", "fg-bar-head-actions", {}, [editBtn, closeBtn]),
        ]);

        cardsRow = el("div", "fg-cards-row");
        cardsRow.addEventListener("scroll", syncMore, { passive: true });
        root.className = "field-gear fg-host is-quickbar";
        root.replaceChildren(el("div", "ap fg-bar-shell", {}, [head, cardsRow]));
        syncQuickbar();
        updateCooldownUi(performance.now());
    };

    const renderFieldEditor = () => {
        cleanupEditor();
        cards.clear();
        const zone = net.state.zone;
        if (!zone) {
            close();
            return;
        }
        const current = account!.loadouts.find((l) => l.id === zone.loadout && l.unit === zone.unit.id);
        if (!current) {
            editing = false;
            renderQuickbar();
            return;
        }

        const { palette } = getUiRenderContext();
        const dpr = window.devicePixelRatio || 1;
        const fpCap = levelCap(CORE_BY_ID[current.core].fpCap, zone.unit.level);
        const fpUsed = loadoutFP(current.weapons);
        const budget = `${fpUsed}/${fpCap}`;

        const closeBtn = el("button", "ab ab-gray inv-tab fg-close-btn", { type: "button" }, [
            t("inventory.close"),
        ]);
        noFocus(closeBtn);
        closeBtn.addEventListener("click", close);

        const topBar = el("header", "hg-top inv-top fg-ed-top", {}, [
            closeBtn,
            el("h2", "hg-title ol", {}, [t("gear.editorTitle")]),
            el("span", `fg-fp-pill ${fpUsed > fpCap ? "is-err" : ""} ol-thin`, {}, [
                t("hangar.firepower", { used: fpUsed, cap: fpCap }),
            ]),
        ]);

        const errEl = el("div", "inv-error-bar inventory-error ol-thin", {
            role: "alert",
            hidden: !errorMsg,
        }, [errorMsg]);

        // Reused HangarCanvasEditor + WeaponEditorModel (matches Hangar editing canvas look!)
        editorModel = new WeaponEditorModel();
        editorModel.setSymmetry(false); // single-weapon edits in the field so players can place exact single barrels
        editorModel.load(current.weapons.map((w) => ({ ...w })));

        const syncEditorCanvas = () => {
            if (!canvasEditor || !editorModel) return;
            const weapons = editorModel.getWeapons();
            const validation = validateOwned({ ...current, weapons: editorModel.cloneWeapons() }, account!);
            const overlapIndices = new Set<number>();
            for (const err of validation.errors) {
                if (err.code === "WEAPON_OVERLAP") {
                    if (err.weaponIndex !== undefined) overlapIndices.add(err.weaponIndex);
                    if (err.otherWeaponIndex !== undefined) overlapIndices.add(err.otherWeaponIndex);
                }
            }
            canvasEditor.render({
                coreId: current.core,
                weapons,
                selectedIndex: editorModel.getSelectedIndex(),
                partnerIndex: null,
                overlapIndices,
                readonly: false,
                symmetry: false,
                dpr,
            });
        };

        canvasEditor = new HangarCanvasEditor(palette, {
            onSelect: (index) => {
                editorModel?.select(index);
                syncEditorCanvas();
            },
            onDragStart: (index) => {
                editorModel?.beginDrag(index);
            },
            onDragMove: (index, mode, rawAngle, fine) => {
                if (mode === "mount") editorModel?.dragMount(index, rawAngle, fine);
                else editorModel?.dragAim(index, rawAngle, fine);
                syncEditorCanvas();
            },
            onDragEnd: () => {
                if (!editorModel) return;
                editorModel.endDrag();
                void saveCurrentWeapons(editorModel.cloneWeapons());
            },
            onDragCancel: () => {
                editorModel?.cancelDrag();
                syncEditorCanvas();
            },
        });
        canvasEditor.el.className = "hg-canvas fg-ed-canvas";

        // Drop target: drag a barrel cell directly onto the Hangar canvas to mount at drop angle
        const mountAtAngle = (stack: BarrelStack, angleDeg: number) => {
            const norm = ((Math.round(angleDeg / 5) * 5) % 360 + 360) % 360;
            const next = current.weapons.filter((w) =>
                stack.kind === "spikes" ? WEAPON_BY_ID[w.kind].mountType !== "body" : (w.mount ?? -1) !== norm
            );
            const weapon: LoadoutWeapon =
                stack.kind === "spikes"
                    ? { kind: stack.kind, rarity: stack.rarity }
                    : WEAPON_BY_ID[stack.kind].mountType === "turret"
                      ? { kind: stack.kind, rarity: stack.rarity, mount: norm }
                      : { kind: stack.kind, rarity: stack.rarity, mount: norm, aim: norm };
            next.push(weapon);
            void saveCurrentWeapons(next);
        };

        const addToNearestFreeSlot = (stack: BarrelStack) => {
            if (!editorModel) return;
            const res = editorModel.addWeapon(stack.kind, stack.rarity);
            if (!res.added) {
                errorMsg = t("hangar.mountedLimitFeedback", { max: MAX_MOUNTED_WEAPONS });
                render();
                return;
            }
            void saveCurrentWeapons(editorModel.cloneWeapons());
        };

        // Quick 30-degree mount ring chips (also serves as precise touch/keyboard drop targets with data-mount)
        const mountSlots = el("div", "fg-mount-slots");
        const slotAngles = Array.from(
            new Set([0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330, ...current.weapons.map((w) => w.mount ?? -1)])
        ).sort((a, b) => a - b);

        for (const angle of slotAngles) {
            const equipped = current.weapons.find((w) => (w.mount ?? -1) === angle);
            const label = equipped
                ? `${angle < 0 ? "" : `${angle}° `}${localizeText(WEAPON_BY_ID[equipped.kind].name)}`
                : `${angle}° +`;
            const slotBtn = el(
                "button",
                `ab ${equipped ? "ab-blue" : "ab-gray"} fg-mount-chip`,
                {
                    type: "button",
                    "data-mount": String(angle),
                    title: equipped ? t("gear.removeWeapon") : t("gear.mountSlotHint", { angle }),
                },
                [label]
            );
            if (equipped) {
                slotBtn.style.borderColor = RARITIES[equipped.rarity].color;
            }
            noFocus(slotBtn);
            slotBtn.addEventListener("click", () => {
                if (selectedStack) {
                    const stack = selectedStack;
                    selectedStack = null;
                    if (stack.kind === "spikes" || angle >= 0) {
                        mountAtAngle(stack, Math.max(0, angle));
                    }
                    return;
                }
                if (equipped) {
                    const next = current.weapons.filter((w) => w !== equipped);
                    void saveCurrentWeapons(next);
                }
            });
            mountSlots.append(slotBtn);
        }

        const canvasPane = el("section", "inv-pane fg-ed-canvas-pane", {}, [
            el("div", "fg-ed-canvas-wrap", {}, [canvasEditor.el]),
            el("div", "fg-ed-help", {}, [
                t(isTouch() ? "gear.helpTouch" : "gear.help", { budget }),
            ]),
            mountSlots,
        ]);

        // Right pane: florr-style barrel item cells from player's inventory (drag onto canvas or mount slot, or click to select/equip)
        const groups = groupInventoryStacks(account!.barrels);
        const barrelRows: HTMLElement[] = [];
        for (const group of groups) {
            const cellsWrap = el("div", "inv-barrel-cells");
            for (const stack of group.stacks) {
                const isSel = selectedStack?.kind === stack.kind && selectedStack?.rarity === stack.rarity;
                const cell = createBarrelCell({
                    kind: stack.kind,
                    rarity: stack.rarity,
                    count: stack.count,
                    bottomLabel: localizeText(RARITIES[stack.rarity].name),
                    size: "sm",
                    selected: isSel,
                    extraClass: "fg-drag-cell",
                    title: `${formatBarrelName(stack.kind, stack.rarity)} ×${stack.count}`,
                    onClick: () => {
                        if (selectedStack?.kind === stack.kind && selectedStack?.rarity === stack.rarity) {
                            selectedStack = null;
                            addToNearestFreeSlot(stack);
                        } else {
                            selectedStack = stack;
                            render();
                        }
                    },
                });
                cell.setAttribute("data-drag", stack.kind);
                cell.setAttribute("aria-pressed", String(isSel));

                // Pointer drag from barrel cell onto either the circular Hangar canvas OR any [data-mount] slot
                cell.addEventListener("pointerdown", (start) => {
                    if (start.button !== 0 || !start.isPrimary) return;
                    let dragged = false;
                    const startX = start.clientX;
                    const startY = start.clientY;
                    cell.setPointerCapture(start.pointerId);

                    const onMove = (ev: PointerEvent) => {
                        const dx = ev.clientX - startX;
                        const dy = ev.clientY - startY;
                        if (!dragged && Math.hypot(dx, dy) > 6) dragged = true;
                        if (dragged) {
                            cell.style.transform = `translate(${dx}px, ${dy}px)`;
                            cell.style.zIndex = "5";
                        }
                    };
                    const cleanup = () => {
                        cell.style.transform = "";
                        cell.style.zIndex = "";
                        cell.removeEventListener("pointermove", onMove);
                        cell.removeEventListener("pointerup", onUp);
                        cell.removeEventListener("pointercancel", cleanup);
                    };
                    const onUp = (ev: PointerEvent) => {
                        cleanup();
                        if (!dragged) return;
                        const hit = document.elementFromPoint(ev.clientX, ev.clientY);
                        const mountTarget = hit?.closest<HTMLElement>("[data-mount]");
                        if (mountTarget && root.contains(mountTarget)) {
                            const angle = Number(mountTarget.dataset.mount);
                            if (stack.kind === "spikes" || angle >= 0) {
                                mountAtAngle(stack, Math.max(0, angle));
                            }
                            return;
                        }
                        if (canvasEditor && (hit === canvasEditor.el || hit?.closest(".fg-ed-canvas-wrap"))) {
                            const rect = canvasEditor.el.getBoundingClientRect();
                            const cx = rect.left + rect.width * 0.5;
                            const cy = rect.top + rect.height * 0.5;
                            const deg = (Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180) / Math.PI;
                            mountAtAngle(stack, deg);
                        }
                    };
                    cell.addEventListener("pointermove", onMove);
                    cell.addEventListener("pointerup", onUp);
                    cell.addEventListener("pointercancel", cleanup);
                });

                cellsWrap.append(cell);
            }
            barrelRows.push(
                el("div", "inv-barrel-row", {}, [
                    el("div", "inv-barrel-row-name ol-thin", {}, [localizeText(WEAPON_BY_ID[group.kind].name)]),
                    cellsWrap,
                ])
            );
        }

        const barrelsPane = el("section", "inv-pane fg-ed-barrels-pane", {}, [
            el("div", "inv-sec-head", {}, [
                el("h3", "inv-sec-title ol-thin", {}, [t("inventory.barrels")]),
                ...(selectedStack
                    ? [
                          (() => {
                              const st = selectedStack!;
                              const equipBtn = el("button", "ab ab-green hg-btn-xs", { type: "button" }, [
                                  t("gear.addBarrel"),
                              ]);
                              noFocus(equipBtn);
                              equipBtn.addEventListener("click", () => {
                                  selectedStack = null;
                                  addToNearestFreeSlot(st);
                              });
                              return equipBtn;
                          })(),
                      ]
                    : []),
            ]),
            el("div", "inv-pane-scroll", {}, barrelRows.length ? barrelRows : [el("div", "bk-empty-note", {}, [t("gear.noBarrels")])]),
        ]);

        const shell = el("div", "ap hg-shell inv-shell fg-ed-shell", {}, [
            topBar,
            errEl,
            el("div", "inv-body fg-ed-body", {}, [
                el("div", "fg-ed-split", {}, [canvasPane, barrelsPane]),
            ]),
        ]);

        root.className = "field-gear fg-host inv-overlay is-live is-on";
        root.replaceChildren(shell);
        requestAnimationFrame(() => syncEditorCanvas());
    };

    const updateCooldownUi = (now: number) => {
        const cd = getSwapCooldownState(now);
        for (const [id, { cooldownFill, cooldownBadge }] of cards) {
            const active = cd.remainingMs > 0 && id === cd.loadoutId;
            setStyle(cooldownFill, "transform", `scaleX(${active ? cd.ratio.toFixed(3) : "0"})`);
            toggleClass(cooldownFill, "is-cooling", active);
            setShown(cooldownBadge, active);
            if (active) setText(cooldownBadge, t("gear.reloading", { sec: (cd.remainingMs / 1000).toFixed(1) }));
        }
    };

    const tick = (now: number) => {
        if (editing) return;
        if (shown.account !== account || shown.zone !== net.state.zone || shown.here !== atCheckpoint()) syncQuickbar();
        updateCooldownUi(now);
    };

    const render = () => {
        root.setAttribute("aria-label", t("gear.title"));
        if (editing) renderFieldEditor();
        else renderQuickbar();
        for (const fn of changeListeners) fn();
    };

    activeGear = {
        root,
        get editing() {
            return editing;
        },
        close,
        applyLocale: render,
        tick,
    };

    document.querySelector("#arena-hud")!.append(root);
    window.addEventListener("keydown", onKeyDown, true);
    render();

    // The bar follows the new account by itself; the weapon editor is only drawn again for different items
    const items = () => JSON.stringify([account!.cores, account!.barrels, account!.loadouts]);
    const before = items();
    refreshAccount().then(
        () => {
            if (activeGear?.root === root && editing && items() !== before) render();
        },
        () => {}
    );
}
