import { CORE_BY_ID, RARITIES, type BestiaryEntry } from "../../../../shared/src";
import { EXPEDITION, type Species } from "../../../../shared/src/catalog/expedition";
import { account, readBestiary } from "../../account";
import { shownRarity, zoneCreatures } from "../../bestiary";
import { localizeText, t, type MessageKey } from "../../i18n";
import { ZONE_THEMES, drawMobPortrait, getZoneMapCanvas, type ZoneId } from "../../render/zoneTheme";
import { el, noFocus, setText, withIcon } from "../arena/dom";
import { ICONS } from "../arena/icons";
import { rarityTextColor } from "../components/barrelCell";
import { getUiRenderContext } from "../components/renderContext";

export interface ZonePickerOptions {
    readZoneCounts: () => Promise<Record<string, number>>;
    currentGamemode: string;
    selectedUnitId?: string | null;
    onSelect: (zoneId: ZoneId) => void;
    onOpenChange?: (open: boolean) => void;
}

const PORTRAIT_PX = 44;
const ONLINE_REFRESH_MS = 5000;

const ROUTE_ARROW =
    '<svg viewBox="0 0 26 20" aria-hidden="true" focusable="false">' +
    '<path fill="none" stroke="#1c222a" stroke-width="8" stroke-linecap="round" d="M4 10h10"/>' +
    '<path fill="#ffe869" stroke="#1c222a" stroke-width="2.4" stroke-linejoin="round" d="M13 2.5 24 10 13 17.5z"/>' +
    '<path fill="none" stroke="#ffe869" stroke-width="4" stroke-linecap="round" d="M4 10h11"/></svg>';

/** Joins the end of the first row (02) to the start of the second (03). */
const ROUTE_TURN =
    '<svg class="zp-turn-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">' +
    '<path class="is-edge" d="M75.5 6V46H24.5V66"/><path d="M75.5 6V46H24.5V66"/></svg>';

let knownMobs = new Map<Species, BestiaryEntry>();

interface ActiveZonePicker {
    readonly root: HTMLElement;
    close: () => void;
    applyLocale: () => void;
}

let activePicker: ActiveZonePicker | null = null;
const pickerListeners = new Set<(open: boolean) => void>();

export function isZonePickerOpen(): boolean {
    return activePicker !== null;
}

export function onZonePickerChange(fn: (open: boolean) => void): () => void {
    pickerListeners.add(fn);
    return () => pickerListeners.delete(fn);
}

export function closeZonePicker(): void {
    activePicker?.close();
}

export function refreshZonePickerLocale(): void {
    activePicker?.applyLocale();
}

function emitOpen(open: boolean): void {
    for (const fn of pickerListeners) fn(open);
}

export function openZonePicker(opts: ZonePickerOptions): void {
    activePicker?.close();

    const overlay = el("section", "ah-layer inv-overlay zp-overlay is-on", {
        id: "zone-picker-overlay",
        role: "dialog",
        "aria-modal": "true",
        "aria-label": t("zone.pickerTitle"),
    });
    const shell = el("div", "ap hg-shell inv-shell zp-shell");
    overlay.append(shell);

    const close = () => {
        if (activePicker?.root !== overlay) return;
        window.removeEventListener("keydown", onKeyDown, true);
        window.clearInterval(onlineTimer);
        thumbObserver.disconnect();
        const active = document.activeElement;
        if (active instanceof HTMLElement && overlay.contains(active)) active.blur();
        overlay.remove();
        activePicker = null;
        opts.onOpenChange?.(false);
        emitOpen(false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
        if (activePicker?.root !== overlay) return;
        if (e.isComposing || e.keyCode === 229) return;
        if (e.code === "Escape" || e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            close();
            return;
        }
        if (e.code !== "Home") e.stopPropagation();
    };

    const resolvePlayerCore = () => {
        const unit =
            (opts.selectedUnitId && account?.cores.find((c) => c.id === opts.selectedUnitId)) ||
            account?.cores[0];
        if (!unit) return null;
        return {
            level: unit.level,
            name: localizeText(CORE_BY_ID[unit.core].name),
        };
    };

    // A zone without a count did not answer: show nothing rather than 0
    let zoneCounts: Record<string, number> = {};
    const onlinePills = new Map<ZoneId, HTMLElement>();
    const renderOnline = () => {
        for (const [id, pill] of onlinePills) {
            const count = zoneCounts[id] as number | undefined;
            pill.hidden = count === undefined;
            if (count !== undefined) setText(pill, count === 1 ? t("zone.onlineOne") : t("zone.online", { count }));
        }
    };
    const refreshOnline = async () => {
        zoneCounts = await opts.readZoneCounts();
        if (activePicker?.root === overlay) renderOnline();
    };
    const onlineTimer = window.setInterval(() => void refreshOnline(), ONLINE_REFRESH_MS);

    // Thumbnails are drawn at the size the layout gives them, so walls stay sharp and checkpoint dots round
    const thumbs = new Map<Element, ZoneId>();
    const thumbObserver = new ResizeObserver((sizes) => {
        const dpr = window.devicePixelRatio || 1;
        for (const { target, contentRect } of sizes) {
            const id = thumbs.get(target);
            const w = Math.round(contentRect.width * dpr);
            const h = Math.round(contentRect.height * dpr);
            if (!id || w <= 0 || h <= 0) continue;
            const canvas = target as HTMLCanvasElement;
            canvas.width = w;
            canvas.height = h;
            canvas
                .getContext("2d")!
                .drawImage(getZoneMapCanvas(id, w, h, { showCheckpoints: true, showGrid: true }), 0, 0);
        }
    });

    const mobTile = (creature: ReturnType<typeof zoneCreatures>[number]): HTMLElement => {
        const entry = knownMobs.get(creature.kind);
        const px = Math.round(PORTRAIT_PX * (window.devicePixelRatio || 1));
        const canvas = el("canvas", "", { width: px, height: px, "aria-hidden": "true" });
        drawMobPortrait(canvas, creature.kind, shownRarity(creature, entry), !entry, getUiRenderContext().palette);
        const name = entry || creature.isBoss ? t(`mob.${creature.kind}` as MessageKey) : "???";
        return el(
            "span",
            `zp-mob${creature.isBoss ? " is-boss" : ""}`,
            { role: "img", "aria-label": name, title: name, "data-mob-kind": creature.kind, "data-known": String(Boolean(entry)) },
            [canvas]
        );
    };

    const render = () => {
        overlay.setAttribute("aria-label", t("zone.pickerTitle"));
        thumbObserver.disconnect();
        thumbs.clear();
        const playerCore = resolvePlayerCore();

        const backBtn = el(
            "button",
            "ab ab-gray inv-tab zp-close",
            { type: "button" },
            [t("inventory.close")]
        );
        noFocus(backBtn);
        backBtn.addEventListener("click", close);

        const headerChildren: HTMLElement[] = [
            backBtn,
            el("h2", "hg-title ol", {}, [t("zone.pickerTitle")]),
            el("span", "zp-header-sub ol-thin", {}, [t("zone.pickerSub")]),
        ];
        if (playerCore) {
            headerChildren.push(
                el("span", "zp-player-pill ol-thin", {}, [
                    t("zone.xpLabel", { level: playerCore.level, core: playerCore.name }),
                ])
            );
        }
        const topBar = el("header", "hg-top inv-top zp-top", {}, headerChildren);

        // Wide cards suit the 80 x 24 maps; the drawn route leads 01 → 02, back down to 03, then 04
        const routeGrid = el("div", "zp-grid");

        EXPEDITION.zones.forEach((zone, idx) => {
            const id = zone.id as ZoneId;
            const theme = ZONE_THEMES[id];
            const enabled = EXPEDITION.enabled.some((z) => z === id);
            const [minLv, maxLv] = zone.levels;
            const [lowR, highR] = zone.rarities;
            const underLeveled = Boolean(playerCore && minLv >= 10 && playerCore.level < minLv);
            const isCurrent = opts.currentGamemode === `expedition/${id}`;

            const headChildren: HTMLElement[] = [
                el("span", "zp-stage-badge ol-thin", {}, [`0${idx + 1}`]),
                el("span", "zp-card-title ol", {}, [t(`mode.${id}` as MessageKey)]),
            ];
            if (!enabled) {
                headChildren.push(el("span", "zp-notice is-locked ol-thin", {}, [t("mode.soon")]));
            } else if (underLeveled && playerCore) {
                headChildren.push(
                    withIcon(
                        el("span", "zp-notice is-warn ol-thin", {}, [
                            el("span", "zp-notice-text", {}, [
                                t("zone.underLevelWarn", { min: minLv, level: playerCore.level }),
                            ]),
                        ]),
                        ICONS.warn
                    )
                );
            }
            const rarityLowSpan = el("span", "ol-thin", {}, [localizeText(RARITIES[lowR].name)]);
            rarityLowSpan.style.color = rarityTextColor(lowR);
            const rarityHighSpan = el("span", "ol-thin", {}, [localizeText(RARITIES[highR].name)]);
            rarityHighSpan.style.color = rarityTextColor(highR);
            headChildren.push(
                el("span", "zp-card-pills", {}, [
                    el("span", "zp-meta-pill zp-lv-pill ol-thin", {}, [t("zone.recLevels", { min: minLv, max: maxLv })]),
                    el("span", "zp-meta-pill zp-rarity-pill", {}, [
                        rarityLowSpan,
                        el("span", "zp-sep", {}, [" – "]),
                        rarityHighSpan,
                    ]),
                ])
            );
            const head = el("span", "zp-card-head", {}, headChildren);

            const thumbCanvas = el("canvas", "zp-thumb-canvas", { "aria-hidden": "true" });
            thumbs.set(thumbCanvas, id);
            const onlinePill = el("span", "zp-online-pill ol-thin", { hidden: true });
            onlinePills.set(id, onlinePill);
            const thumbWrap = el("span", "zp-thumb-wrap", {}, [thumbCanvas, onlinePill]);

            const desc = el("span", "zp-card-desc", {}, [t(`zone.theme.${id}` as MessageKey)]);

            const creatures = zoneCreatures(id);
            const bosses = creatures.filter((c) => c.isBoss);
            const foot = el("span", "zp-card-foot", {}, [
                el("span", "zp-mobs", {}, creatures.filter((c) => !c.isBoss).map(mobTile)),
                el("span", "zp-boss", {}, [
                    ...bosses.map(mobTile),
                    el("span", "zp-boss-text ol-thin", {}, [
                        el("span", "zp-boss-kicker", {}, [t("book.bossBadge")]),
                        ...bosses.map((c) => el("span", "zp-boss-name", {}, [t(`mob.${c.kind}` as MessageKey)])),
                    ]),
                ]),
                el("span", `zp-enter-chip ol-thin${enabled ? "" : " is-disabled"}`, {}, [
                    enabled ? t("zone.enter") : t("mode.soon"),
                ]),
            ]);

            const card = el(
                "button",
                `zp-card${enabled ? "" : " is-disabled"}${isCurrent ? " is-current" : ""}`,
                {
                    type: "button",
                    "data-zone-id": id,
                    disabled: !enabled,
                },
                [head, thumbWrap, desc, foot]
            );
            card.style.setProperty("--zc", theme.accent);
            card.style.setProperty("--zd", theme.accentDark);
            card.style.setProperty("--zg", theme.ground);
            noFocus(card);
            card.addEventListener("click", () => {
                if (!enabled) return;
                close();
                opts.onSelect(id);
            });
            routeGrid.append(card);

            if (idx < EXPEDITION.zones.length - 1) {
                const link = el("span", `zp-route-link${idx % 2 ? " is-turn" : ""}`, { "aria-hidden": "true" });
                link.innerHTML = (idx % 2 ? ROUTE_TURN : "") + ROUTE_ARROW;
                routeGrid.append(link);
            }
        });

        const body = el("div", "inv-body zp-body", {}, [routeGrid]);
        shell.replaceChildren(topBar, body);
        renderOnline();
        for (const canvas of thumbs.keys()) thumbObserver.observe(canvas);
    };

    activePicker = {
        root: overlay,
        close,
        applyLocale: render,
    };

    document.querySelector("#arena-hud")!.append(overlay);
    window.addEventListener("keydown", onKeyDown, true);
    render();
    void refreshOnline();
    opts.onOpenChange?.(true);
    emitOpen(true);

    // Portraits start from the last known bestiary, so reopening the picker does not flash silhouettes
    void readBestiary()
        .then((records) => {
            const changed =
                records.length !== knownMobs.size ||
                records.some((r) => knownMobs.get(r.kind)?.counts.join() !== r.counts.join());
            knownMobs = new Map(records.map((r) => [r.kind, r]));
            if (changed && activePicker?.root === overlay) render();
        })
        .catch(() => {});
}
