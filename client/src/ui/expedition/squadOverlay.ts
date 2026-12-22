import { CORE_BY_ID, type Loadout, type Rarity } from "../../../../shared/src";
import type { Account, SquadMember } from "../../../../shared/src/account";
import { loadoutToPreviewBuild } from "../../hangar/store";
import { copyTextWithFallback } from "../../hud/sandboxToolbar";
import { formatBarrelName, localizeText, t } from "../../i18n";
import { ColorId } from "../../protocol/constants";
import { el, noFocus, withIcon } from "../arena/dom";
import { ICONS } from "../arena/icons";
import { TankCanvas } from "../arena/tankCanvas";
import { createBarrelCell } from "../components/barrelCell";
import { getUiRenderContext } from "../components/renderContext";

export interface SquadOverlayDeps {
    readAccount: () => Promise<Account>;
    submitSquad: (action: "create" | "join" | "kick" | "leave", value: string, name: string) => Promise<Account>;
    describeError: (err: unknown) => string;
    getPlayerName: () => string;
    getActiveUnitId?: () => string | null;
    getSelectedLoadout?: () => Loadout | null;
}

interface ActiveSquadOverlay {
    readonly root: HTMLElement;
    close: () => void;
    applyLocale: () => void;
}

const SQUAD_POLL_MS = 3000;

let activeSquad: ActiveSquadOverlay | null = null;
const squadListeners = new Set<(open: boolean) => void>();

export function isSquadOverlayOpen(): boolean {
    return activeSquad !== null;
}

export function onSquadOverlayChange(fn: (open: boolean) => void): () => void {
    squadListeners.add(fn);
    return () => squadListeners.delete(fn);
}

export function closeSquadOverlay(): void {
    activeSquad?.close();
}

export function refreshSquadOverlayLocale(): void {
    activeSquad?.applyLocale();
}

function emitOpen(open: boolean): void {
    for (const fn of squadListeners) fn(open);
}

type MemberGear = Pick<Loadout, "core" | "weapons">;

/** Members who have not chosen a loadout, or whose loadout cannot be deployed, show a plain grey tank. */
const NEUTRAL_GEAR: MemberGear = { core: "tick", weapons: [{ kind: "cannon", rarity: 0, mount: 0, aim: 0 }] };

function resolveSelfLoadout(acc: Account, deps: SquadOverlayDeps): { loadout: MemberGear; level: number | null } {
    const selected = deps.getSelectedLoadout?.();
    const matchedOwned =
        (selected && acc.loadouts.find((l) => l.id === selected.id)) ||
        (deps.getActiveUnitId?.() && acc.loadouts.find((l) => l.unit === deps.getActiveUnitId!())) ||
        acc.loadouts[0];
    if (matchedOwned) {
        const unit = acc.cores.find((u) => u.id === matchedOwned.unit);
        return { loadout: matchedOwned, level: unit?.level ?? null };
    }
    const unit = acc.cores[0];
    return {
        loadout: selected ?? { ...NEUTRAL_GEAR, core: unit?.core ?? NEUTRAL_GEAR.core },
        level: unit?.level ?? null,
    };
}

export function openSquadOverlay(deps: SquadOverlayDeps): void {
    activeSquad?.close();

    let latestAccount: Account | null = null;
    let busy = false;
    let errorMsg = "";
    let copyTimer: number | null = null;
    let copied = false;
    let codeDraft = "";

    const overlay = el("section", "ah-layer inv-overlay sq-overlay is-on", {
        id: "squad-overlay",
        role: "dialog",
        "aria-modal": "true",
        "aria-label": t("squad.title"),
    });
    const shell = el("div", "ap hg-shell sq-shell");
    overlay.append(shell);

    const topBar = el("header", "hg-top inv-top sq-top");
    const errorBar = el("div", "inv-error-bar inventory-error ol-thin", { role: "alert", hidden: true });
    const body = el("div", "inv-body sq-body squad-body");
    shell.append(topBar, errorBar, body);

    let pollTimer: number | null = null;

    const close = () => {
        if (activeSquad?.root !== overlay) return;
        if (pollTimer !== null) window.clearInterval(pollTimer);
        if (copyTimer !== null) window.clearTimeout(copyTimer);
        window.removeEventListener("keydown", onKeyDown, true);
        const active = document.activeElement;
        if (active instanceof HTMLElement && overlay.contains(active)) active.blur();
        overlay.remove();
        activeSquad = null;
        emitOpen(false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
        if (activeSquad?.root !== overlay) return;
        if (e.isComposing || e.keyCode === 229) return;
        if (e.code === "Escape" || e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            close();
            return;
        }
        const target = e.target;
        const inInput = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
        if (!inInput && e.code !== "Home") e.stopPropagation();
    };

    const renderHeader = () => {
        overlay.setAttribute("aria-label", t("squad.title"));
        const titleWrap = withIcon(
            el("h2", "hg-title sq-title ol", {}, [el("span", "", {}, [t("squad.title")])]),
            ICONS.squad
        );
        // Classic florr-style square × close button
        const closeBtn = el(
            "button",
            "ab ab-red sq-close-x squad-close",
            { type: "button", "aria-label": t("mode.exitZonePicker"), title: t("mode.exitZonePicker") },
            ["×"]
        );
        noFocus(closeBtn);
        closeBtn.addEventListener("click", close);

        topBar.replaceChildren(titleWrap, closeBtn);
    };

    const renderBody = () => {
        errorBar.textContent = errorMsg;
        errorBar.hidden = !errorMsg;

        const acc = latestAccount;
        if (!acc) {
            body.replaceChildren(el("div", "sq-loading ol-thin", {}, [t("app.loading")]));
            return;
        }

        const squad = acc.squad;
        const isLeader = Boolean(squad && squad.members[0]?.id === acc.id);
        const { palette, sprites } = getUiRenderContext();
        const dpr = Math.min(2, window.devicePixelRatio || 1);

        // 1. Action row directly under header: "New" when not in a squad, "Leave" when in a squad
        const actionRowChildren: HTMLElement[] = [];
        if (!squad) {
            const newBtn = el("button", "ab ab-green sq-top-action squad-create", { type: "button" }, [
                t("squad.create"),
            ]);
            noFocus(newBtn);
            newBtn.addEventListener("click", () => void run("create", ""));
            actionRowChildren.push(
                newBtn,
                el("span", "sq-action-hint ol-thin", {}, [t("squad.subtitle")])
            );
        } else {
            const leaveBtn = el("button", "ab ab-red sq-top-action squad-leave", { type: "button" }, [
                t("squad.leave"),
            ]);
            noFocus(leaveBtn);
            leaveBtn.addEventListener("click", () => void run("leave", ""));
            actionRowChildren.push(
                leaveBtn,
                el("span", "sq-count-pill ol-thin", {}, [
                    t("squad.membersHeader", { count: squad.members.length, max: 4 }),
                ])
            );
        }
        const actionsBar = el("div", "sq-actions-bar", {}, actionRowChildren);

        // 2. Middle: 4 side-by-side member slots (when not in a squad, show yourself in slot 1 + 3 Empty slots)
        const slotsRow = el("div", "sq-slots-row");
        const selfGear = resolveSelfLoadout(acc, deps);
        const displayMembers: Array<SquadMember | undefined> = squad
            ? [squad.members[0], squad.members[1], squad.members[2], squad.members[3]]
            : [{ id: acc.id, name: deps.getPlayerName().trim() || t("hud.unnamed") }, undefined, undefined, undefined];

        for (let slot = 0; slot < 4; slot++) {
            const member = displayMembers[slot];
            if (!member) {
                slotsRow.append(
                    el("div", "sq-slot is-empty", { "data-squad-slot": String(slot) }, [
                        el("span", "sq-empty-label ol-thin", {}, [t("squad.emptySlot")]),
                    ])
                );
                continue;
            }

            const isSelf = member.id === acc.id;
            const memberIsLeader = Boolean(squad) && slot === 0;

            const nameItems: HTMLElement[] = [];
            if (memberIsLeader) {
                const crown = withIcon(
                    el("span", "sq-leader-icon", { title: t("squad.leaderBadge"), "aria-label": t("squad.leaderBadge") }),
                    ICONS.crown
                );
                nameItems.push(crown);
            }
            nameItems.push(el("span", "sq-member-name ol-thin", {}, [member.name || t("hud.unnamed")]));
            if (isSelf) {
                nameItems.push(el("span", "sq-you-tag ol-thin", {}, [t("squad.youBadge")]));
            }

            const slotHeadChildren: HTMLElement[] = [el("div", "sq-slot-identity", {}, nameItems)];
            if (isLeader && !memberIsLeader) {
                const kickBtn = el("button", "ab ab-red sq-kick-btn squad-kick", { type: "button" }, [
                    t("squad.kick"),
                ]);
                noFocus(kickBtn);
                kickBtn.addEventListener("click", () => void run("kick", member.id));
                slotHeadChildren.push(kickBtn);
            }
            const slotHead = el("div", "sq-slot-head", {}, slotHeadChildren);

            const gear = isSelf ? selfGear : member.loadout && { loadout: member.loadout, level: member.loadout.level };
            const tankPreview = new TankCanvas(sprites);
            tankPreview.el.className = "sq-tank-canvas";
            const build = loadoutToPreviewBuild(gear?.loadout ?? NEUTRAL_GEAR);
            tankPreview.draw(
                build,
                palette,
                84,
                dpr,
                0.38,
                -Math.PI / 6,
                0.52,
                true,
                84,
                gear ? ColorId.Tank : ColorId.Barrel
            );
            const tankStage = el("div", `sq-tank-stage${gear ? "" : " is-remote"}`, {}, [tankPreview.el]);

            const metaText =
                gear && gear.level !== null
                    ? t("squad.memberUnit", {
                          core: localizeText(CORE_BY_ID[gear.loadout.core].name),
                          level: gear.level,
                      })
                    : t("squad.memberReady");
            const metaLine = el("div", "sq-slot-meta ol-thin", {}, [metaText]);

            const loadoutArea = el("div", `sq-slot-loadout${gear ? "" : " is-pending"}`);
            if (gear) {
                const { weapons } = gear.loadout;
                if (weapons.length > 0) {
                    const cellsGrid = el("div", "sq-barrel-grid");
                    for (const w of weapons) {
                        const cell = createBarrelCell({
                            kind: w.kind,
                            rarity: w.rarity as Rarity,
                            size: "sm",
                            interactive: false,
                            title: formatBarrelName(w.kind, w.rarity),
                            extraClass: "sq-barrel-cell",
                        });
                        cellsGrid.append(cell);
                    }
                    loadoutArea.append(cellsGrid);
                } else {
                    loadoutArea.append(el("span", "sq-no-weapons", {}, [t("squad.noWeapons")]));
                }
            }

            const slotCard = el(
                "div",
                `sq-slot is-filled unit-card${memberIsLeader ? " is-leader" : ""}${isSelf ? " is-self" : ""}`,
                { "data-squad-slot": String(slot) },
                [slotHead, tankStage, metaLine, loadoutArea]
            );
            slotsRow.append(slotCard);
        }

        // 3. Bottom bar: Squad code + Copy on the left ONLY when a squad exists; Code input + Join on the right
        const bottomChildren: HTMLElement[] = [];
        if (squad) {
            const codeValue = el("span", "squad-code sq-bottom-code ol-thin", {}, [squad.code]);
            const copyBtn = withIcon(
                el(
                    "button",
                    `ab ${copied ? "ab-green" : "ab-blue"} sq-copy-btn`,
                    { type: "button" },
                    [t(copied ? "squad.copiedCode" : "squad.copyCode")]
                ),
                copied ? ICONS.check : ICONS.copy
            );
            noFocus(copyBtn);
            copyBtn.addEventListener("click", () => {
                void copyTextWithFallback(squad.code).then(() => {
                    copied = true;
                    renderBody();
                    if (copyTimer !== null) window.clearTimeout(copyTimer);
                    copyTimer = window.setTimeout(() => {
                        copied = false;
                        copyTimer = null;
                        if (activeSquad?.root === overlay) renderBody();
                    }, 1800);
                });
            });

            bottomChildren.push(
                el("div", "sq-bottom-left", {}, [
                    el("span", "sq-code-label ol-thin", {}, [t("squad.code")]),
                    codeValue,
                    copyBtn,
                ])
            );
        } else {
            bottomChildren.push(
                el("span", "sq-join-hint ol-thin", {}, [t("squad.joinHint")])
            );
        }

        const codeInput = el("input", "sq-code-input squad-input", {
            type: "text",
            maxlength: 6,
            value: codeDraft,
            placeholder: t("squad.codePlaceholder"),
            "aria-label": t("squad.code"),
            autocomplete: "off",
            autocapitalize: "characters",
            spellcheck: "false",
            disabled: Boolean(squad),
        });
        codeInput.addEventListener("input", () => {
            codeDraft = codeInput.value.toUpperCase();
            codeInput.value = codeDraft;
        });

        const joinBtn = el(
            "button",
            "ab ab-blue sq-join-btn squad-join",
            { type: "button", disabled: Boolean(squad) },
            [t("squad.join")]
        );
        noFocus(joinBtn);
        const triggerJoin = () => {
            if (squad) return;
            void run("join", codeInput.value.trim());
        };
        joinBtn.addEventListener("click", triggerJoin);
        codeInput.addEventListener("keydown", (e) => {
            if (e.code === "Enter" && !e.isComposing && e.keyCode !== 229) {
                e.preventDefault();
                triggerJoin();
            }
        });

        bottomChildren.push(el("div", "sq-bottom-right", {}, [codeInput, joinBtn]));
        const bottomBar = el("div", `sq-bottom-bar${squad ? " has-squad" : ""}`, {}, bottomChildren);

        body.replaceChildren(actionsBar, slotsRow, bottomBar);
    };

    const render = () => {
        renderHeader();
        renderBody();
    };

    async function run(action?: "create" | "join" | "kick" | "leave", value = ""): Promise<void> {
        if (busy) return;
        busy = true;
        errorMsg = "";
        body.inert = true;
        try {
            const name = deps.getPlayerName();
            latestAccount = action ? await deps.submitSquad(action, value, name) : await deps.readAccount();
            if (activeSquad?.root !== overlay) return;
            if (action === "join") codeDraft = "";
            renderBody();
        } catch (err) {
            errorMsg = deps.describeError(err);
            renderBody();
        } finally {
            busy = false;
            body.inert = false;
        }
    }

    activeSquad = {
        root: overlay,
        close,
        applyLocale: render,
    };

    document.querySelector("#arena-hud")!.append(overlay);
    window.addEventListener("keydown", onKeyDown, true);
    render();
    emitOpen(true);
    void run();

    // Nothing is pushed, so read the squad again and again; redraw only what changed, or buttons would lose their hover
    pollTimer = window.setInterval(async () => {
        if (busy || !latestAccount?.squad) return;
        const next = await deps.readAccount().catch(() => null);
        if (!next || busy || activeSquad?.root !== overlay) return;
        const changed = JSON.stringify(next.squad) !== JSON.stringify(latestAccount.squad);
        latestAccount = next;
        if (changed) renderBody();
    }, SQUAD_POLL_MS);
}
