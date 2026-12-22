import { CORE_BY_ID, RARITIES, loadoutFP, validateOwned, type Account, type CoreUnit } from "../../../shared/src";
import { checkpointRadius, type ZoneState } from "../../../shared/src/expedition";
import { zoneMap } from "../../../shared/src/zoneMap";
import { account, errorText, refreshAccount, submit } from "../account";
import { loadoutToPreviewBuild } from "../hangar/store";
import { localizeText, t } from "../i18n";
import {
    closeInventoryOverlay,
    isInventoryOverlayOpen,
    openInventoryOverlay,
    updateInventoryOverlay,
} from "../inventory";
import type { DiepNetClient } from "../net/client";
import { ColorId } from "../protocol/constants";
import { el, isTouch, noFocus, setShown, setText, toggleClass, withIcon } from "../ui/arena/dom";
import { ICONS } from "../ui/arena/icons";
import { TankCanvas } from "../ui/arena/tankCanvas";
import { BarFill } from "../ui/components/bar";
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
    readonly cooldown: BarFill;
    readonly cooldownBadge: HTMLElement;
    /** Core and weapons on the tank picture. */
    drawn: string;
}

interface ActiveFieldGear {
    readonly root: HTMLElement;
    close: () => void;
    applyLocale: () => void;
    tick: (now: number) => void;
}

let activeGear: ActiveFieldGear | null = null;
let openEditor = () => {};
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

/** What "Edit weapons" opens. */
export function onEditWeapons(open: () => void): void {
    openEditor = open;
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

/** Puts an owned loadout on the tank in the zone. Weapons it did not have reload first. */
export function fieldLoadout(net: DiepNetClient, id: string): void {
    net.sendSetLoadout(id);
    lastSwapLoadoutId = id;
    swapCooldownUntilMs = performance.now() + SWAP_RELOAD_MS;
}

/** Only there may the tank in the zone take another core unit. */
export function isAtCheckpoint(net: DiepNetClient): boolean {
    const p = net.state.getPlayer();
    return Boolean(p) && zoneMap(net.state.serverGamemode).checkpoints.some(
        (c) => Math.hypot(p!.x - c.x, p!.y - c.y) <= checkpointRadius
    );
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

    const root = el("section", "field-gear fg-host", {
        id: "field-gear",
        role: "dialog",
        "aria-modal": "false",
        "aria-label": t("gear.title"),
    });

    const cards = new Map<string, GearCard>();
    let cardsRow: HTMLElement | null = null;
    /** What the bar shows now; `tick` compares it with the game each frame. */
    let shown: { account?: Account; zone?: ZoneState; here: boolean } = { here: false };

    const close = () => {
        if (activeGear?.root !== root) return;
        window.removeEventListener("keydown", onKeyDown, true);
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
        if (/^[1-9]$/.test(e.key) && !e.repeat) {
            e.preventDefault();
            e.stopPropagation();
            root.querySelector<HTMLButtonElement>(`[data-switch="${e.key}"]`)?.click();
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
        const cooldown = new BarFill(0, "#ffd640");
        const cooldownBadge = el("span", "fg-card-cd-badge ol-thin", { hidden: true });
        const btn = el("button", "fg-card", { type: "button", "data-loadout-id": id }, [
            el("div", "fg-card-top", {}, [key, spacer, active, note, cooldownBadge]),
            el("div", "fg-card-mid", {}, [tank.el, el("div", "fg-card-info", {}, [name, meta])]),
            el("div", "fg-card-cd", {}, [cooldown.root]),
        ]);
        noFocus(btn);
        btn.addEventListener("click", () => {
            fieldLoadout(net, id);
            close();
        });
        return { btn, tank, key, spacer, active, note, name, meta, cooldown, cooldownBadge, drawn: "" };
    };

    /** Brings the open bar in line with the account and the zone, touching only what differs. */
    const syncQuickbar = () => {
        const zone = net.state.zone;
        if (!zone || !cardsRow) return;
        shown = { account, zone, here: isAtCheckpoint(net) };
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

        syncMore();
    };

    // Fades the edge where more cards wait, on both the desktop row and the phone list
    const syncMore = () => {
        if (!cardsRow) return;
        const { scrollTop, scrollHeight, clientHeight, scrollLeft, scrollWidth, clientWidth } = cardsRow;
        toggleClass(cardsRow, "has-more-below", scrollHeight - clientHeight - scrollTop > 4);
        toggleClass(cardsRow, "has-more-right", scrollWidth - clientWidth - scrollLeft > 4);
    };

    const render = () => {
        root.setAttribute("aria-label", t("gear.title"));
        cards.clear();
        if (!net.state.zone) {
            close();
            return;
        }

        const editBtn = withIcon(
            el("button", "ab ab-blue inv-tab fg-edit-btn", { type: "button" }, [t("gear.editWeapons")]),
            ICONS.wrench
        );
        noFocus(editBtn);
        editBtn.addEventListener("click", () => openEditor());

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
        for (const fn of changeListeners) fn();
    };

    const updateCooldownUi = (now: number) => {
        const cd = getSwapCooldownState(now);
        for (const [id, { cooldown, cooldownBadge }] of cards) {
            const active = cd.remainingMs > 0 && id === cd.loadoutId;
            cooldown.set(active ? cd.ratio : 0);
            setShown(cooldownBadge, active);
            if (active) setText(cooldownBadge, t("gear.reloading", { sec: (cd.remainingMs / 1000).toFixed(1) }));
        }
    };

    const tick = (now: number) => {
        if (shown.account !== account || shown.zone !== net.state.zone || shown.here !== isAtCheckpoint(net)) syncQuickbar();
        updateCooldownUi(now);
    };

    activeGear = {
        root,
        close,
        applyLocale: render,
        tick,
    };

    document.querySelector("#arena-hud")!.append(root);
    window.addEventListener("keydown", onKeyDown, true);
    render();

    // The bar follows the new account by itself
    refreshAccount().catch(() => {});
}
