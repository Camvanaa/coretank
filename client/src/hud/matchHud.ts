import {
    CORE_BY_ID,
    MatchEndReason,
    MatchPhase,
    MatchTeam,
    MatchWinner,
    loadoutFP,
    type MatchEndReasonValue,
    type MatchPhaseValue,
    type MatchPlayerEntry,
} from "../../../shared/src";
import type { PvpReward } from "../../../shared/src/account";
import { LoadoutStore, loadoutToPreviewBuild } from "../hangar/store";
import { localizeText, t } from "../i18n";
import type { DiepNetClient } from "../net/client";
import { ColorId } from "../protocol/constants";
import type { MatchClientState, WorldState } from "../protocol/state";
import type { ColorPalette } from "../render/colors";
import type { TankSpriteCache } from "../render/geometry";
import { el, formatNumber, noFocus, setShown, setText, toggleClass } from "../ui/arena/dom";
import { TankCanvas } from "../ui/arena/tankCanvas";
import { createPowerTag, powerTag, setPower } from "../ui/components/powerTag";
import { createRewardPill } from "../ui/components/rewardPill";

function formatClockMmSs(ms: number): string {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function phaseNameAttr(phase: MatchPhaseValue): string {
    switch (phase) {
        case MatchPhase.Waiting:
            return "waiting";
        case MatchPhase.Countdown:
            return "countdown";
        case MatchPhase.Active:
            return "active";
        case MatchPhase.Overtime:
            return "overtime";
        case MatchPhase.Result:
            return "result";
        default:
            return "waiting";
    }
}

function formatEndReason(reason: MatchEndReasonValue, targetKills: number): string {
    switch (reason) {
        case MatchEndReason.TargetKills:
            return t("match.reasonTargetKills", { target: targetKills });
        case MatchEndReason.TimeUp:
            return t("match.reasonTimeUp");
        case MatchEndReason.OvertimeKill:
            return t("match.reasonOvertimeKill");
        case MatchEndReason.OvertimeDraw:
            return t("match.reasonOvertimeDraw");
        case MatchEndReason.Forfeit:
            return t("match.reasonForfeit");
        default:
            return "";
    }
}

/**
 * DOM HUD elements for 3v3 Team Deathmatch (docs/plan/05-modes.md & 06-ui.md):
 * - Top-center score / timer / phase bar (`#match-bar`)
 * - 10s Countdown preparation overlay (`#match-prep`) with team rosters & "Next Spawn" loadout picker
 * - 10s Result overlay (`#match-result`) with Victory/Defeat/Draw banner, MVP highlight, and stats table
 */
export class MatchHud {
    public readonly barRoot: HTMLElement;
    public readonly prepRoot: HTMLElement;
    public readonly resultRoot: HTMLElement;

    // Top-center bar elements
    private readonly barPill: HTMLElement;
    private readonly waitBlock: HTMLElement;
    private readonly waitMain: HTMLElement;
    private readonly waitSub: HTMLElement;
    private readonly waitPower: HTMLElement;
    private readonly waitPowerLabel: HTMLElement;
    private readonly waitBluePower: HTMLElement;
    private readonly waitRedPower: HTMLElement;
    private readonly scoreBlock: HTMLElement;
    private readonly otBadge: HTMLElement;
    private readonly blueLabel: HTMLElement;
    private readonly blueScoreEl: HTMLElement;
    private readonly redScoreEl: HTMLElement;
    private readonly redLabel: HTMLElement;
    private readonly timerEl: HTMLElement;
    private readonly targetEl: HTMLElement;
    private readonly forfeitBanner: HTMLElement;

    // Prep overlay elements
    private readonly prepTitleEl: HTMLElement;
    private readonly prepCountdownEl: HTMLElement;
    private readonly prepBlueHead: HTMLElement;
    private readonly prepRedHead: HTMLElement;
    private readonly prepBluePower = createPowerTag("ah-mp-power", true);
    private readonly prepRedPower = createPowerTag("ah-mp-power", true);
    private readonly prepBlueList: HTMLElement;
    private readonly prepRedList: HTMLElement;
    private readonly prepLoadoutsSection: HTMLElement;
    private readonly prepLoadoutsTitleEl: HTMLElement;
    private readonly prepLoadoutStatus: HTMLElement;
    private readonly prepLoadoutList: HTMLElement;
    private readonly prepLoadoutCanvases = new Map<string, TankCanvas>();

    // Result overlay elements
    private readonly resultOutcomeEl: HTMLElement;
    private readonly resultSubEl: HTMLElement;
    private readonly resultBlueLabelEl: HTMLElement;
    private readonly resultRedLabelEl: HTMLElement;
    private readonly resultBlueScoreEl: HTMLElement;
    private readonly resultRedScoreEl: HTMLElement;
    private readonly resultMvpBadgeEl: HTMLElement;
    private readonly resultMvpBox: HTMLElement;
    private readonly resultRewards = el("div", "ah-mr-rewards");
    private rewards: PvpReward[] = [];
    private readonly resultMvpText: HTMLElement;
    private readonly resultBlueHeadEl: HTMLElement;
    private readonly resultRedHeadEl: HTMLElement;
    private readonly resultColHeaders: { name: HTMLElement; kills: HTMLElement; assists: HTMLElement; damage: HTMLElement }[] = [];
    private readonly resultBlueBody: HTMLElement;
    private readonly resultRedBody: HTMLElement;
    private readonly resultNextRoundEl: HTMLElement;

    private lastPrepRevision = -1;
    private lastPrepBuildsCount = -1;
    private lastResultRevision = -1;
    private lastResultBuildsCount = -1;
    private lastDpr = 1;
    private prepShown = false;
    private resultShown = false;
    private prepFeedback = "";
    private prepTone: "ok" | "bad" | "" = "";

    public constructor(
        private readonly net: DiepNetClient,
        private readonly loadouts: LoadoutStore,
        private readonly sprites: TankSpriteCache,
        private readonly palette: ColorPalette,
        private readonly onSelectLoadout: (id: string) => Promise<{ ok: boolean; message: string }>,
    ) {
        // 1. Top-center score bar
        this.waitMain = el("div", "ah-mb-wait-main ol");
        this.waitSub = el("div", "ah-mb-wait-sub ol-thin", {}, [t("match.waitingHint")]);
        this.waitPowerLabel = el("span", "ah-mb-power-lbl", {}, [t("power.total")]);
        this.waitBluePower = createPowerTag("ah-mb-blue");
        this.waitRedPower = createPowerTag("ah-mb-red");
        this.waitPower = el("div", "ah-mb-power ol-thin", {}, [this.waitBluePower, this.waitPowerLabel, this.waitRedPower]);
        this.waitBlock = el("div", "ah-mb-wait", {}, [this.waitMain, this.waitPower, this.waitSub]);

        this.otBadge = el("span", "ah-mb-ot ol", {}, [t("match.overtime")]);
        this.blueLabel = el("span", "ah-mb-side ah-mb-blue ol", {}, [t("match.scoreBlue")]);
        this.blueScoreEl = el("span", "ah-mb-num ah-mb-blue ol", {}, ["0"]);
        this.redScoreEl = el("span", "ah-mb-num ah-mb-red ol", {}, ["0"]);
        this.redLabel = el("span", "ah-mb-side ah-mb-red ol", {}, [t("match.scoreRed")]);
        this.timerEl = el("span", "ah-mb-timer ol");
        this.targetEl = el("span", "ah-mb-target ol-thin");
        this.scoreBlock = el("div", "ah-mb-score-row", {}, [
            this.otBadge,
            el("span", "ah-mb-score-group", {}, [
                this.blueLabel,
                this.blueScoreEl,
                el("span", "ah-mb-colon ol", {}, [":"]),
                this.redScoreEl,
                this.redLabel,
            ]),
            el("span", "ah-mb-sep"),
            this.timerEl,
            this.targetEl,
        ]);

        this.barPill = el("div", "ah-mb-pill", {}, [this.waitBlock, this.scoreBlock]);
        this.forfeitBanner = el("div", "ah-mb-forfeit ol-thin", { role: "status", "aria-live": "polite" });
        this.forfeitBanner.hidden = true;
        this.barRoot = el("div", "ah-match-bar", { id: "match-bar", role: "status", "aria-label": t("match.barAria") }, [
            this.barPill,
            this.forfeitBanner,
        ]);
        this.barRoot.hidden = true;

        // 2. Countdown preparation overlay
        this.prepTitleEl = el("h2", "ah-mp-title ol", {}, [t("match.prepTitle")]);
        this.prepCountdownEl = el("div", "ah-mp-countdown ol", { "data-prep-secs": "10" });
        this.prepBlueHead = el("div", "ah-mp-team-head ah-mb-blue ol", {}, [t("match.teamBlue")]);
        this.prepRedHead = el("div", "ah-mp-team-head ah-mb-red ol", {}, [t("match.teamRed")]);
        this.prepBlueList = el("div", "ah-mp-team-list");
        this.prepRedList = el("div", "ah-mp-team-list");
        this.prepLoadoutsTitleEl = el("span", "ah-mp-loadouts-title ol", {}, [t("death.nextLoadoutTitle")]);
        this.prepLoadoutStatus = el("span", "ah-mp-loadouts-status ol-thin", { role: "status", "aria-live": "polite" });
        this.prepLoadoutList = el("div", "ah-mp-loadouts-list", {
            role: "listbox",
            "aria-label": t("death.nextLoadoutTitle"),
        });
        this.prepLoadoutsSection = el("section", "adark ah-mp-loadouts", { "aria-label": t("death.nextLoadoutTitle") }, [
            el("div", "ah-mp-loadouts-head", {}, [
                this.prepLoadoutsTitleEl,
                this.prepLoadoutStatus,
            ]),
            this.prepLoadoutList,
        ]);

        this.prepRoot = el(
            "section",
            "ah-layer ah-match-prep",
            { id: "match-prep", "aria-label": t("match.prepAria") },
            [
                el("div", "ah-mp-head", {}, [
                    this.prepTitleEl,
                    this.prepCountdownEl,
                ]),
                el("div", "adark ah-mp-rosters", {}, [
                    el("div", "ah-mp-team ah-mp-team-blue", {}, [
                        el("div", "ah-mp-team-top", {}, [this.prepBlueHead, this.prepBluePower]),
                        this.prepBlueList,
                    ]),
                    el("div", "ah-mp-team ah-mp-team-red", {}, [
                        el("div", "ah-mp-team-top", {}, [this.prepRedHead, this.prepRedPower]),
                        this.prepRedList,
                    ]),
                ]),
                this.prepLoadoutsSection,
            ]
        );
        this.prepRoot.inert = true;

        // 3. Result overlay
        this.resultOutcomeEl = el("h2", "ah-mr-outcome ol");
        this.resultSubEl = el("div", "ah-mr-sub ol-thin");
        this.resultBlueLabelEl = el("span", "ah-mb-blue ol", {}, [t("match.scoreBlue")]);
        this.resultRedLabelEl = el("span", "ah-mb-red ol", {}, [t("match.scoreRed")]);
        this.resultBlueScoreEl = el("span", "ah-mr-score-num ah-mb-blue ol", {}, ["0"]);
        this.resultRedScoreEl = el("span", "ah-mr-score-num ah-mb-red ol", {}, ["0"]);
        this.resultMvpBadgeEl = el("span", "ah-mr-mvp-pill ol-thin", {}, [t("match.mvpBadge")]);
        this.resultMvpText = el("span", "ah-mr-mvp-text ol-thin");
        this.resultMvpBox = el("div", "ah-mr-mvp", {}, [
            this.resultMvpBadgeEl,
            this.resultMvpText,
        ]);
        this.resultBlueHeadEl = el("div", "ah-mr-team-head ol", {}, [t("match.teamBlue")]);
        this.resultRedHeadEl = el("div", "ah-mr-team-head ol", {}, [t("match.teamRed")]);
        this.resultBlueBody = el("div", "ah-mr-rows");
        this.resultRedBody = el("div", "ah-mr-rows");
        this.resultNextRoundEl = el("div", "ah-mr-next ol", { "data-result-secs": "10" });

        const makeTeamTable = (teamClass: string, headEl: HTMLElement, body: HTMLElement) => {
            const cols = {
                name: el("span", "ah-mr-c-name", {}, [t("match.colPlayer")]),
                kills: el("span", "ah-mr-c-num", {}, [t("match.colKills")]),
                assists: el("span", "ah-mr-c-num", {}, [t("match.colAssists")]),
                damage: el("span", "ah-mr-c-num", {}, [t("match.colDamage")]),
            };
            this.resultColHeaders.push(cols);
            return el("div", `ah-mr-team ${teamClass}`, {}, [
                headEl,
                el("div", "ah-mr-table-head ol-thin", {}, [cols.name, cols.kills, cols.assists, cols.damage]),
                body,
            ]);
        };

        this.resultRoot = el(
            "section",
            "ah-layer ah-match-result",
            { id: "match-result", "aria-label": t("match.resultAria") },
            [
                el("div", "ah-mr-banner", {}, [
                    this.resultOutcomeEl,
                    this.resultSubEl,
                    el("div", "ah-mr-scoreline", {}, [
                        this.resultBlueLabelEl,
                        this.resultBlueScoreEl,
                        el("span", "ah-mb-colon ol", {}, [":"]),
                        this.resultRedScoreEl,
                        this.resultRedLabelEl,
                    ]),
                ]),
                this.resultRewards,
                this.resultMvpBox,
                el("div", "adark ah-mr-board", {}, [
                    makeTeamTable("ah-mr-team-blue", this.resultBlueHeadEl, this.resultBlueBody),
                    makeTeamTable("ah-mr-team-red", this.resultRedHeadEl, this.resultRedBody),
                ]),
                this.resultNextRoundEl,
            ]
        );
        this.resultRoot.inert = true;
    }

    public applyLocale(): void {
        setText(this.waitSub, t("match.waitingHint"));
        setText(this.waitPowerLabel, t("power.total"));
        this.renderRewards();
        setText(this.otBadge, t("match.overtime"));
        setText(this.blueLabel, t("match.scoreBlue"));
        setText(this.redLabel, t("match.scoreRed"));
        this.barRoot.setAttribute("aria-label", t("match.barAria"));
        setText(this.prepTitleEl, t("match.prepTitle"));
        setText(this.prepBlueHead, t("match.teamBlue"));
        setText(this.prepRedHead, t("match.teamRed"));
        setText(this.prepLoadoutsTitleEl, t("death.nextLoadoutTitle"));
        this.prepLoadoutList.setAttribute("aria-label", t("death.nextLoadoutTitle"));
        this.prepLoadoutsSection.setAttribute("aria-label", t("death.nextLoadoutTitle"));
        this.prepRoot.setAttribute("aria-label", t("match.prepAria"));
        setText(this.resultBlueLabelEl, t("match.scoreBlue"));
        setText(this.resultRedLabelEl, t("match.scoreRed"));
        setText(this.resultMvpBadgeEl, t("match.mvpBadge"));
        setText(this.resultBlueHeadEl, t("match.teamBlue"));
        setText(this.resultRedHeadEl, t("match.teamRed"));
        for (const cols of this.resultColHeaders) {
            setText(cols.name, t("match.colPlayer"));
            setText(cols.kills, t("match.colKills"));
            setText(cols.assists, t("match.colAssists"));
            setText(cols.damage, t("match.colDamage"));
        }
        this.resultRoot.setAttribute("aria-label", t("match.resultAria"));
        this.lastPrepRevision = -1;
        this.lastResultRevision = -1;
    }

    /** Alloy for the win, shown under the score until the next round starts. */
    public addReward(reward: PvpReward): void {
        this.rewards.push(reward);
        this.renderRewards();
    }

    private renderRewards(): void {
        this.resultRewards.replaceChildren(...this.rewards.map(createRewardPill));
    }

    public setPrepLoadoutFeedback(message: string, tone: "ok" | "bad" | ""): void {
        this.prepFeedback = message;
        this.prepTone = tone;
        this.syncPrepLoadoutStatus(this.net.state);
    }

    public refreshPrepLoadouts(dpr: number = this.lastDpr): void {
        this.lastDpr = dpr;
        const records = this.loadouts.getRecords();
        const selectedId = this.loadouts.getSelectedId();

        const validIds = new Set(records.map((r) => r.loadout.id));
        for (const id of this.prepLoadoutCanvases.keys()) {
            if (!validIds.has(id)) this.prepLoadoutCanvases.delete(id);
        }

        if (records.length === 0) {
            this.prepLoadoutList.replaceChildren(
                el("div", "ah-death-next-empty ol-thin", {}, [t("death.nextLoadoutEmpty")])
            );
            return;
        }

        const selfTeam = this.net.state.match?.selfTeam;
        const bodyColor =
            selfTeam === MatchTeam.Blue
                ? ColorId.TeamBlue
                : selfTeam === MatchTeam.Red
                  ? ColorId.TeamRed
                  : ColorId.Tank;

        const items = records.map((rec, idx) => {
            const { loadout, needsAdjustment } = rec;
            const core = CORE_BY_ID[loadout.core];
            const fp = loadoutFP(loadout.weapons);
            const cap = this.loadouts.cap(loadout);
            const fpOver = cap > 0 && fp > cap;
            const isActive = loadout.id === selectedId;

            let mini = this.prepLoadoutCanvases.get(loadout.id);
            if (!mini) {
                mini = new TankCanvas(this.sprites);
                mini.el.className = "ah-dn-icon";
                this.prepLoadoutCanvases.set(loadout.id, mini);
            }
            mini.draw(
                loadoutToPreviewBuild(loadout, -7000 - idx),
                this.palette,
                34,
                dpr,
                0.21,
                0,
                0.5,
                true,
                34,
                bodyColor
            );

            const badges: HTMLElement[] = [];
            if (isActive) badges.push(el("span", "hg-pill hg-pill-active ol-thin", {}, [t("hangar.badgeCurrent")]));
            if (needsAdjustment) {
                badges.push(el("span", "hg-pill hg-pill-warn ol-thin", {}, [t("hangar.badgeNeedsAdjustment")]));
            }

            const btn = el(
                "button",
                `ah-dn-item${isActive ? " is-active" : ""}${needsAdjustment ? " is-invalid" : ""}`,
                {
                    type: "button",
                    role: "option",
                    "aria-selected": String(isActive),
                    "aria-disabled": String(needsAdjustment),
                    "data-loadout-id": loadout.id,
                    title: needsAdjustment ? t("death.nextLoadoutInvalidHint", { name: loadout.name }) : loadout.name,
                },
                [
                    mini.el,
                    el("span", "ah-dn-info", {}, [
                        el("span", "ah-dn-head", {}, [
                            el("span", "ah-dn-name ol-thin", {}, [loadout.name]),
                            ...(badges.length ? [el("span", "ah-dn-badges", {}, badges)] : []),
                        ]),
                        el("span", "ah-dn-line", {}, [
                            el("span", `ah-dn-meta ol-thin${fpOver ? " is-over" : ""}`, {}, [
                                t("home.loadoutMeta", { core: core ? localizeText(core.name) : loadout.core, used: fp, cap }),
                            ]),
                            ...powerTag(this.loadouts.power(loadout.weapons, loadout.unit)),
                        ]),
                    ]),
                ]
            );
            noFocus(btn);
            btn.addEventListener("click", () => {
                void this.onSelectLoadout(loadout.id).then((res) => {
                    this.prepFeedback = res.message;
                    this.prepTone = res.ok ? "ok" : "bad";
                    this.refreshPrepLoadouts(this.lastDpr);
                    this.syncPrepLoadoutStatus(this.net.state);
                });
            });
            return btn;
        });

        this.prepLoadoutList.replaceChildren(...items);
    }

    private syncPrepLoadoutStatus(state: WorldState): void {
        const text = state.lastLoadoutError || this.prepFeedback;
        const tone = state.lastLoadoutError ? "bad" : this.prepTone;
        setText(this.prepLoadoutStatus, text);
        if (this.prepLoadoutStatus.dataset.tone !== tone) this.prepLoadoutStatus.dataset.tone = tone;
    }

    public update(state: WorldState, now: number, dpr: number): { barVisible: boolean; showPrep: boolean; showResult: boolean } {
        this.lastDpr = dpr;
        const match = state.match;
        if (!match) {
            setShown(this.barRoot, false);
            this.setPrepVisible(false);
            this.setResultVisible(false);
            this.lastPrepRevision = -1;
            this.lastResultRevision = -1;
            return { barVisible: false, showPrep: false, showResult: false };
        }

        const elapsed = Math.max(0, now - match.receivedAtMs);
        const remainMs = Math.max(0, match.remainingMs - elapsed);
        const remainSecs = Math.max(0, Math.ceil(remainMs / 1000));
        const forfeitRemainMs =
            match.forfeitTeam !== MatchTeam.None ? Math.max(0, match.forfeitRemainingMs - elapsed) : 0;

        // 1. Update top-center score bar
        setShown(this.barRoot, true);
        const phaseAttr = phaseNameAttr(match.phase);
        if (this.barRoot.dataset.phase !== phaseAttr) this.barRoot.dataset.phase = phaseAttr;

        const isWaiting = match.phase === MatchPhase.Waiting;
        const isOvertime = match.phase === MatchPhase.Overtime;
        setShown(this.waitBlock, isWaiting);
        setShown(this.scoreBlock, !isWaiting);
        toggleClass(this.barPill, "is-overtime", isOvertime);

        if (isWaiting) {
            setText(this.waitMain, t("match.waiting", { online: match.onlineCount, max: match.maxPlayers }));
            const { blue, red } = state.pvpPower ?? {};
            setShown(this.waitPower, blue !== undefined && red !== undefined);
            setPower(this.waitBluePower, blue);
            setPower(this.waitRedPower, red);
        } else {
            setText(this.blueScoreEl, String(match.blueScore));
            setText(this.redScoreEl, String(match.redScore));
            setShown(this.otBadge, isOvertime);

            if (match.phase === MatchPhase.Countdown) {
                setText(this.timerEl, t("match.countdownBar", { secs: remainSecs }));
                setShown(this.targetEl, false);
            } else if (match.phase === MatchPhase.Active) {
                setText(this.timerEl, formatClockMmSs(remainMs));
                setText(this.targetEl, t("match.targetKills", { target: match.targetKills }));
                setShown(this.targetEl, true);
            } else if (match.phase === MatchPhase.Overtime) {
                setText(this.timerEl, t("match.overtimeSub", { secs: remainSecs }));
                setShown(this.targetEl, false);
            } else {
                setText(this.timerEl, t("match.resultBar", { secs: remainSecs }));
                setShown(this.targetEl, false);
            }
        }

        const showForfeit =
            (match.phase === MatchPhase.Active || match.phase === MatchPhase.Overtime) &&
            match.forfeitTeam !== MatchTeam.None &&
            forfeitRemainMs > 0;
        setShown(this.forfeitBanner, showForfeit);
        if (showForfeit) {
            const ffSecs = Math.max(1, Math.ceil(forfeitRemainMs / 1000));
            setText(
                this.forfeitBanner,
                match.forfeitTeam === MatchTeam.Blue
                    ? t("match.forfeitWarnBlue", { secs: ffSecs })
                    : t("match.forfeitWarnRed", { secs: ffSecs })
            );
        }

        // 2. Countdown prep overlay
        const showPrep = match.phase === MatchPhase.Countdown;
        this.setPrepVisible(showPrep);
        if (showPrep) {
            setPower(this.prepBluePower, state.pvpPower?.blue);
            setPower(this.prepRedPower, state.pvpPower?.red);
            if (this.rewards.length) {
                this.rewards = [];
                this.renderRewards();
            }
            setText(this.prepCountdownEl, t("match.prepCountdown", { secs: remainSecs }));
            if (this.prepCountdownEl.dataset.prepSecs !== String(remainSecs)) {
                this.prepCountdownEl.dataset.prepSecs = String(remainSecs);
            }
            if (state.matchRevision !== this.lastPrepRevision || state.builds.size !== this.lastPrepBuildsCount) {
                this.lastPrepRevision = state.matchRevision;
                this.lastPrepBuildsCount = state.builds.size;
                this.renderPrepRosters(match, dpr);
                this.refreshPrepLoadouts(dpr);
            }
            this.syncPrepLoadoutStatus(state);
        } else {
            this.lastPrepRevision = -1;
            this.prepFeedback = "";
            this.prepTone = "";
        }

        // 3. Result overlay
        const showResult = match.phase === MatchPhase.Result;
        this.setResultVisible(showResult);
        if (showResult) {
            setText(this.resultNextRoundEl, t("match.nextRoundIn", { secs: remainSecs }));
            if (this.resultNextRoundEl.dataset.resultSecs !== String(remainSecs)) {
                this.resultNextRoundEl.dataset.resultSecs = String(remainSecs);
            }
            if (state.matchRevision !== this.lastResultRevision || state.builds.size !== this.lastResultBuildsCount) {
                this.lastResultRevision = state.matchRevision;
                this.lastResultBuildsCount = state.builds.size;
                this.renderResultOverlay(match, dpr);
            }
        } else {
            this.lastResultRevision = -1;
        }

        return { barVisible: true, showPrep, showResult };
    }

    private setPrepVisible(visible: boolean): void {
        if (visible === this.prepShown) return;
        this.prepShown = visible;
        toggleClass(this.prepRoot, "is-on", visible);
        this.prepRoot.inert = !visible;
    }

    private setResultVisible(visible: boolean): void {
        if (visible === this.resultShown) return;
        this.resultShown = visible;
        toggleClass(this.resultRoot, "is-on", visible);
        this.resultRoot.inert = !visible;
    }

    private renderPrepRosters(match: MatchClientState, dpr: number): void {
        const bluePlayers = match.players.filter((p) => p.team === MatchTeam.Blue);
        const redPlayers = match.players.filter((p) => p.team === MatchTeam.Red);
        this.renderPrepTeamList(this.prepBlueList, bluePlayers, ColorId.TeamBlue, dpr);
        this.renderPrepTeamList(this.prepRedList, redPlayers, ColorId.TeamRed, dpr);
    }

    private renderPrepTeamList(
        container: HTMLElement,
        players: readonly MatchPlayerEntry[],
        bodyColor: number,
        dpr: number
    ): void {
        if (players.length === 0) {
            container.replaceChildren(el("div", "ah-mp-empty ol-thin", {}, [t("match.teamEmpty")]));
            return;
        }
        const rows = players.map((p) => {
            const icon = new TankCanvas(this.sprites);
            icon.el.className = "ah-mp-icon";
            icon.draw(this.net.getTankPreview(p.buildId), this.palette, 30, dpr, 0.2, 0, 0.5, true, 30, bodyColor);

            const tags: HTMLElement[] = [];
            if (p.isSelf) tags.push(el("span", "ah-mp-tag ah-mp-tag-self ol-thin", {}, [t("match.youTag")]));
            if (p.isDisconnected) {
                tags.push(el("span", "ah-mp-tag ah-mp-tag-disc ol-thin", {}, [t("match.disconnectedTag")]));
            }
            return el(
                "div",
                `ah-mp-row${p.isSelf ? " is-self" : ""}${p.isDisconnected ? " is-disc" : ""}`,
                {},
                [
                    icon.el,
                    el("span", "ah-mp-name ol-thin", {}, [p.name || t("hud.unnamed")]),
                    ...(tags.length ? [el("span", "ah-mp-tags", {}, tags)] : []),
                ]
            );
        });
        container.replaceChildren(...rows);
    }

    private renderResultOverlay(match: MatchClientState, dpr: number): void {
        let outcomeText = t("match.resultDraw");
        let outcomeAttr = "draw";
        if (match.winner === MatchWinner.Draw) {
            outcomeText = t("match.resultDraw");
            outcomeAttr = "draw";
        } else if (
            (match.winner === MatchWinner.Blue && match.selfTeam === MatchTeam.Blue) ||
            (match.winner === MatchWinner.Red && match.selfTeam === MatchTeam.Red)
        ) {
            outcomeText = t("match.resultVictory");
            outcomeAttr = "victory";
        } else if (match.winner === MatchWinner.Blue || match.winner === MatchWinner.Red) {
            outcomeText = t("match.resultDefeat");
            outcomeAttr = "defeat";
        }

        const winnerLabel =
            match.winner === MatchWinner.Blue
                ? t("match.winnerBlue")
                : match.winner === MatchWinner.Red
                  ? t("match.winnerRed")
                  : t("match.winnerDraw");
        const reasonLabel = formatEndReason(match.endReason, match.targetKills);
        const subLine = reasonLabel ? `${winnerLabel} · ${reasonLabel}` : winnerLabel;

        setText(this.resultOutcomeEl, outcomeText);
        this.resultRoot.dataset.outcome = outcomeAttr;
        setText(this.resultSubEl, subLine);
        setText(this.resultBlueScoreEl, String(match.blueScore));
        setText(this.resultRedScoreEl, String(match.redScore));

        const mvp = match.players.find((p) => p.isMvp) ?? null;
        setShown(this.resultMvpBox, mvp !== null);
        if (mvp) {
            setText(
                this.resultMvpText,
                t("match.mvpSummary", {
                    name: mvp.name || t("hud.unnamed"),
                    kills: mvp.kills,
                    assists: mvp.assists,
                    damage: formatNumber(mvp.damage),
                })
            );
        }

        const bluePlayers = match.players.filter((p) => p.team === MatchTeam.Blue);
        const redPlayers = match.players.filter((p) => p.team === MatchTeam.Red);
        this.renderResultTeamRows(this.resultBlueBody, bluePlayers, ColorId.TeamBlue, dpr);
        this.renderResultTeamRows(this.resultRedBody, redPlayers, ColorId.TeamRed, dpr);
    }

    private renderResultTeamRows(
        container: HTMLElement,
        players: readonly MatchPlayerEntry[],
        bodyColor: number,
        dpr: number
    ): void {
        if (players.length === 0) {
            container.replaceChildren(el("div", "ah-mp-empty ol-thin", {}, [t("match.teamEmpty")]));
            return;
        }
        const rows = players.map((p) => {
            const icon = new TankCanvas(this.sprites);
            icon.el.className = "ah-mr-icon";
            icon.draw(this.net.getTankPreview(p.buildId), this.palette, 26, dpr, 0.18, 0, 0.5, true, 26, bodyColor);

            const badges: HTMLElement[] = [];
            if (p.isMvp) badges.push(el("span", "ah-mr-row-mvp ol-thin", {}, [t("match.mvpBadge")]));
            if (p.isSelf) badges.push(el("span", "ah-mp-tag ah-mp-tag-self ol-thin", {}, [t("match.youTag")]));
            if (p.isDisconnected) {
                badges.push(el("span", "ah-mp-tag ah-mp-tag-disc ol-thin", {}, [t("match.disconnectedTag")]));
            }

            return el(
                "div",
                `ah-mr-row${p.isMvp ? " is-mvp" : ""}${p.isSelf ? " is-self" : ""}`,
                { "data-mvp": p.isMvp ? "true" : "false", "data-self": p.isSelf ? "true" : "false" },
                [
                    el("span", "ah-mr-c-name", {}, [
                        icon.el,
                        el("span", "ah-mr-pname ol-thin", {}, [p.name || t("hud.unnamed")]),
                        ...badges,
                    ]),
                    el("span", "ah-mr-c-num ol-thin", {}, [String(p.kills)]),
                    el("span", "ah-mr-c-num ol-thin", {}, [String(p.assists)]),
                    el("span", "ah-mr-c-num ol-thin", {}, [formatNumber(p.damage)]),
                ]
            );
        });
        container.replaceChildren(...rows);
    }
}
