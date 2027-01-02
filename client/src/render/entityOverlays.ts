import {
    CONDOR_RESONANCE_MARK_COLOR,
    EFFECT_HIDDEN_ON_ENEMIES_MASK,
    EFFECT_ID_BY_INDEX,
    TetherKind,
    type EffectId,
} from "../../../shared/src";
import { drawEntityAuraBadges, drawReactionPopups } from "../elements/render";
import { drawEffectBadgeCanvas } from "../hud/effectIcons";
import { bountyScoreColor, isColosseum } from "../hud/colosseum";
import { formatCombat, t } from "../i18n";
import { ArenaFlags, ComponentBit, HealthFlags, NameFlags, StyleFlags } from "../protocol/constants";
import { ClientEntity, WorldState } from "../protocol/state";
import { isReducedEffects } from "../ui/components/alloyFly";
import { ColorPalette } from "./colors";
import { drawCondorResonanceBadge } from "./coreEffects";
import { dummyTag, formatDummyDps, formatDummyExtras } from "./dummyLook";
import { EntityBounds, EntityDrawTarget } from "./entitySurfaces";
import { drawHealthBar, fullHealth, healthParts } from "./health";
import { BAR_TRACK, mobBar, mobTag } from "./mobLabels";
import { CANVAS_FONT, TextCache } from "./textCache";
import { activeBubbles, drawBubble } from "./chatBubbles";
import { rarityTextColor } from "../ui/components/barrelCell";

export interface ScreenExclusionRect {
    readonly left: number;
    readonly bottom: number;
}

interface OverlayConfig {
    showNames: boolean;
    chatBubbles: boolean;
    showHealthBars: boolean;
    rawHealthValues: boolean;
}

const f32 = Math.fround;
const DUMMY_OUTLINE = "#181d24";

const enum TextFlags {
    Transient = 1 << 0,
    SnapAnchor = 1 << 1,
}

function oneDecimal(value: number): string {
    // printf rounds halfway to even. At one decimal place only .25 and .75
    // are exact binary halfway cases; toFixed already rounds .75 up to .8.
    if (Math.abs(value % 1) === .25) value -= Math.sign(value) * .05;
    return value.toFixed(1);
}

function formatScore(score: number): string {
    if (score >= 1_000_000) return `${oneDecimal(score / 1_000_000)}m`;
    if (score >= 1_000) return `${oneDecimal(score / 1_000)}k`;
    const whole = Math.floor(score);
    return score - whole === .5 && whole % 2 === 0 ? String(whole) : score.toFixed(0);
}

/** f804 and f807 are separate world passes, not children of an entity's composited body. */
export class EntityOverlays {
    private readonly names: ClientEntity[] = [];
    private readonly health: ClientEntity[] = [];
    private readonly parts = fullHealth();
    private readonly effectRoots: ClientEntity[] = [];
    private readonly godRoots: ClientEntity[] = [];
    private readonly resonantKeys = new Set<number>();
    private readonly nameTopY = new Map<number, number>();
    private readonly bounds = new EntityBounds();

    public constructor(private readonly palette: ColorPalette, private readonly text: TextCache, private readonly config: OverlayConfig) {}

    public beginFrame(): void {
        this.names.length = this.health.length = this.effectRoots.length = this.godRoots.length = 0;
        this.nameTopY.clear();
    }

    /** Gather during the existing entity traversal, including child and renderFirst parts. */
    public include(e: ClientEntity): void {
        const hasName = e.name.length > 0;
        const isDummy = hasName && dummyTag(e) !== null;
        if (this.config.showNames && (e.mask & ComponentBit.Name) && (isDummy || !(e.nameFlags & NameFlags.hiddenName)) && e.sides !== 2 && e.sides > 0) this.names.push(e);
        if (this.config.showHealthBars && !isDummy && (e.mask & ComponentBit.Health) && !(e.healthFlags & HealthFlags.hiddenHealthbar)) this.health.push(e);
        if (e.parentKey === 0 && e.sides > 0 && e.sides !== 2) {
            // Skip plain unnamed projectiles (bullets) that never carry status effects, auras, or chat bubbles.
            if (hasName || (e.styleFlags & StyleFlags.hasNoDmgIndicator) === 0) {
                this.effectRoots.push(e);
            }
            if ((e.mask & ComponentBit.Name) !== 0 && (e.nameFlags & NameFlags.godMode) !== 0) {
                this.godRoots.push(e);
            }
        }
    }

    public draw(
        target: EntityDrawTarget,
        width: number,
        height: number,
        state: WorldState,
        now: number,
        dtMs: number,
        dpr = 1,
        avoidTopRight?: ScreenExclusionRect | null,
        pinnedBars?: ReadonlySet<number>,
        filter?: { readonly set: ReadonlySet<number>; readonly include: boolean },
        crowdLevel: 0 | 1 | 2 = 0
    ): void {
        const allow = (key: number): boolean => !filter || filter.set.has(key) === filter.include;
        state.pruneImmunePopups(now);
        state.pruneDamagePopups(now);
        state.elements.prune(now, state.entities);
        this.resonantKeys.clear();
        for (let i = 0; i < state.tethers.length; i++) {
            const tether = state.tethers[i];
            if (tether.kind === TetherKind.Duel && tether.color === CONDOR_RESONANCE_MARK_COLOR) {
                this.resonantKeys.add(tether.targetKey);
            }
        }
        const hasEffects = state.entityEffects.size > 0;
        const hasResonant = this.resonantKeys.size > 0;
        const hasElemAuras = state.elements.hasAnyPersistent;
        const hasElemPopups = state.elements.popups.length > 0;
        const hasImmunes = state.immunePopups.length > 0;
        const hasDamagePopups = state.damagePopups.length > 0;
        const hasGods = this.godRoots.length > 0;
        const latest = state.chatMessages[state.chatMessages.length - 1];
        const hasChat = this.config.chatBubbles && latest && now - latest.receivedAtMs < 4000;
        if (this.names.length === 0 && this.health.length === 0 && !hasEffects && !hasResonant && !hasElemAuras && !hasElemPopups && !hasImmunes && !hasDamagePopups && !hasGods && !hasChat) return;
        const { ctx, originX, originY } = target;
        const scale = f32(target.scale);
        const self = state.camera?.playerKey ?? 0;
        const colosseum = isColosseum(state.serverGamemode);
        const hideScores = ((state.arena?.arenaFlags ?? 0) & ArenaFlags.hiddenScores) !== 0;
        const minX = -originX / scale, maxX = (width - originX) / scale;
        const minY = -originY / scale, maxY = (height - originY) / scale;
        const base = Math.max(f32(width / 1920), f32(height / 1080));
        const rasterScale = f32(Math.ceil(f32(base * 10)) / 10);
        ctx.setTransform(1, 0, 0, 1, 0, 0);

        // Keep world text/healthbars out of the top-right minimap + player count box.
        // Apply the non-rectangular evenodd clip lazily only when an item intersects the exclusion zone.
        const clipTopRight = Boolean(avoidTopRight && avoidTopRight.left > 0 && avoidTopRight.bottom > 0);
        const exL = clipTopRight && avoidTopRight ? Math.max(0, Math.floor((avoidTopRight.left - 8) * dpr)) : width;
        const exB = clipTopRight && avoidTopRight ? Math.min(height, Math.ceil((avoidTopRight.bottom + 8) * dpr)) : 0;
        let clipApplied = false;
        if (clipTopRight) ctx.save();
        const ensureTopRightClip = () => {
            if (!clipTopRight || clipApplied) return;
            clipApplied = true;
            ctx.beginPath();
            ctx.rect(0, 0, width, height);
            ctx.rect(exL, 0, width - exL, exB);
            ctx.clip("evenodd");
        };
        const checkTopRight = (rightPx: number, topPx: number) => {
            if (clipTopRight && !clipApplied && rightPx > exL && topPx < exB) ensureTopRightClip();
        };

        const frames60 = Math.max(0, dtMs) / (1000 / 60);
        const nameInAlpha = 1 - Math.pow(0.8, frames60);
        const nameOutDecay = Math.pow(0.9, frames60);
        for (const e of this.names) {
            if (e.key === self || !allow(e.key)) continue;
            let inside = e.worldX >= minX && e.worldX <= maxX && e.worldY >= minY && e.worldY <= maxY;
            if (!inside) {
                const b = this.bounds.measure(e);
                inside = b.right >= minX && b.left <= maxX && b.bottom >= minY && b.top <= maxY;
            }
            e.nameplateAlpha = f32(inside ? e.nameplateAlpha + (1 - e.nameplateAlpha) * nameInAlpha : e.nameplateAlpha * nameOutDecay);
            const alpha = f32(e.nameplateAlpha * e.overlayOpacity);
            if (alpha < .01) continue;

            const dummy = dummyTag(e);
            if (dummy) {
                const sx = this.project(e.worldX, scale, originX);
                const dummyTopPx = this.project(e.worldY, scale, originY) - (e.renderSize + e.renderBorderWidth * 0.5) * scale;
                const dps = state.dummyDps.get(e.key) ?? 0;
                const dpsText = formatDummyDps(dps);
                const dpsFont = Math.max(12, Math.round(16 * dpr));
                const titleFont = Math.max(11, Math.round(14 * dpr));
                const dpsY = dummyTopPx - 12 * dpr;
                const titleY = dpsY - 19 * dpr;

                const titleTex = this.text.getOutlined(t("dummy.name"), titleFont, rarityTextColor(dummy.rarity), DUMMY_OUTLINE, 0.24);
                const extrasText = dummy.extras.length > 0
                    ? formatDummyExtras(dummy.extras, {
                        nofx: t("sandbox.dummyFxOff"),
                        strafe: t("sandbox.dummyMoveStrafe"),
                        orbit: t("sandbox.dummyMoveOrbit"),
                    })
                    : "";
                const dpsFill = dps >= 0.05 ? "#ffe869" : "#e2e8f0";
                const dpsTex = dps < 0.05
                    ? this.text.getOutlined(dpsText, dpsFont, dpsFill, DUMMY_OUTLINE, 0.24)
                    : this.text.getTransientOutlined(e.key, dpsText, dpsFont, dpsFill, DUMMY_OUTLINE, 0.24);
                if (extrasText) {
                    const extraFont = Math.max(10, Math.round(12 * dpr));
                    const extraTex = this.text.getOutlined(extrasText, extraFont, "#d6e2eb", DUMMY_OUTLINE, 0.24);
                    const nameW = titleTex.width - titleTex.pad * 2;
                    const extraW = extraTex.width - extraTex.pad * 2;
                    const gap = 6 * dpr;
                    const leftX = sx - (nameW + gap + extraW) * 0.5;
                    checkTopRight(Math.max(leftX + nameW + gap + extraW + extraTex.pad, sx + dpsTex.width * 0.5), titleY - titleTex.baselineY);
                    ctx.globalAlpha = alpha;
                    ctx.drawImage(titleTex.canvas, Math.round(leftX - titleTex.pad), Math.round(titleY - titleTex.baselineY));
                    ctx.drawImage(extraTex.canvas, Math.round(leftX + nameW + gap - extraTex.pad), Math.round(titleY + 1 * dpr - extraTex.baselineY));
                } else {
                    checkTopRight(sx + Math.max(titleTex.width, dpsTex.width) * 0.5, titleY - titleTex.baselineY);
                    ctx.globalAlpha = alpha;
                    ctx.drawImage(titleTex.canvas, Math.round(sx - titleTex.width * 0.5), Math.round(titleY - titleTex.baselineY));
                }
                ctx.drawImage(dpsTex.canvas, Math.round(sx - dpsTex.width * 0.5), Math.round(dpsY - dpsTex.baselineY));

                this.nameTopY.set(e.key, f32((titleY - 11 * dpr - originY) / scale));
                continue;
            }

            const radius = e.sides === 1 ? e.renderSize : f32(e.renderSize * Math.SQRT2);
            const fontScale = f32(e.renderSize / 50);
            if (!(fontScale > 0)) continue;
            const fill = (e.nameFlags & NameFlags.highlightedName) ? "#ffff90" : "#ffffff";
            let y = f32(e.worldY - 1.5 * radius);
            if (clipTopRight && !clipApplied) {
                const approxRight = this.project(e.worldX, scale, originX) + Math.max(160 * dpr, 480 * fontScale * scale);
                const approxTop = this.project(y, scale, originY) - 96 * fontScale * scale;
                checkTopRight(approxRight, approxTop);
            }
            ctx.globalAlpha = alpha;
            const score = !hideScores && (e.mask & ComponentBit.Score) ? e.evalScore(now) : 0;
            const resizing = e.renderSize !== e.size;
            if (score > 0) {
                const scoreFill = colosseum ? bountyScoreColor(score) : fill;
                const scoreStroke = colosseum ? "#181d24" : "#555555";
                const flags = resizing || score !== e.score ? TextFlags.Transient : 0;
                y = f32(y - this.drawText(target, scale, formatScore(score), e.worldX, y, 25 * fontScale, rasterScale, scoreFill, scoreStroke, flags));
            }
            if (e.name) {
                const dummyDps = state.dummyDps.get(e.key);
                if (dummyDps !== undefined) {
                    const dpsText = dummyDps >= 100 ? `DPS ${Math.round(dummyDps)}` : dummyDps >= 0.05 ? `DPS ${dummyDps.toFixed(1)}` : "DPS 0";
                    const nameTex = this.text.getWorldText(e.name, 40 * fontScale, rasterScale, fill, "#555555", resizing);
                    const dpsFill = dummyDps >= 0.05 ? "#ffe869" : "#d8e4ec";
                    const dpsTex = this.text.getWorldText(dpsText, 30 * fontScale, rasterScale, dpsFill, "#333333", true);
                    const nameW = Math.trunc(nameTex.width / rasterScale);
                    const nameH = Math.trunc(nameTex.height / rasterScale);
                    const dpsW = Math.trunc(dpsTex.width / rasterScale);
                    const dpsH = Math.trunc(dpsTex.height / rasterScale);
                    const gap = Math.round(14 * fontScale);
                    const totalW = nameW + gap + dpsW;
                    const startX = f32(e.worldX - totalW * 0.5);
                    ctx.drawImage(
                        nameTex.canvas,
                        this.project(startX, scale, originX),
                        this.project(f32(y - nameH * 0.5), scale, originY),
                        f32(nameW * scale),
                        f32(nameH * scale)
                    );
                    ctx.drawImage(
                        dpsTex.canvas,
                        this.project(f32(startX + nameW + gap), scale, originX),
                        this.project(f32(y - dpsH * 0.5), scale, originY),
                        f32(dpsW * scale),
                        f32(dpsH * scale)
                    );
                    this.nameTopY.set(e.key, f32(y - Math.max(nameH, dpsH) * 0.5));
                } else {
                    const nameH = this.drawText(target, scale, e.name, e.worldX, y, 40 * fontScale, rasterScale, fill, "#555555", resizing ? TextFlags.Transient : 0);
                    this.nameTopY.set(e.key, f32(y - nameH * 0.5));
                }
            } else if (score > 0) {
                this.nameTopY.set(e.key, y);
            }
        }

        // Enemy overhead status effect markers (geometric icons matching bottom-left status bar + Condor Sonic Resonance)
        if (hasEffects || hasResonant) {
            const activeIds: EffectId[] = [];
            for (const e of this.effectRoots) {
                if (e.key === self || !allow(e.key)) continue;
                const mask = (state.entityEffects.get(e.key) ?? 0) & ~EFFECT_HIDDEN_ON_ENEMIES_MASK;
                const resonant = hasResonant && this.resonantKeys.has(e.key);
                if (mask === 0 && !resonant) continue;
                const alpha = e.overlayOpacity;
                if (alpha < 0.01) continue;
                const reach = e.renderSize * 2.4;
                if (e.worldX + reach < minX || e.worldX - reach > maxX || e.worldY + reach < minY || e.worldY - reach > maxY) continue;
                const b = this.bounds.measure(e);
                if (b.right < minX || b.left > maxX || b.bottom < minY || b.top > maxY) continue;

                activeIds.length = 0;
                for (let idx = 0; idx < EFFECT_ID_BY_INDEX.length; idx++) {
                    if ((mask & (1 << idx)) !== 0 && EFFECT_ID_BY_INDEX[idx] !== "frenzy") activeIds.push(EFFECT_ID_BY_INDEX[idx]);
                }
                const badgeCount = activeIds.length + (resonant ? 1 : 0);
                if (badgeCount === 0) continue;

                const radius = e.sides === 1 ? e.renderSize : f32(e.renderSize * Math.SQRT2);
                const anchorWorldY = (this.nameTopY.get(e.key) ?? f32(e.worldY - 1.35 * radius)) - 22;
                const badgeSize = Math.max(16, Math.min(34, Math.round(34 * scale)));
                const gap = Math.max(3, Math.round(badgeSize * 0.18));
                const totalW = badgeCount * badgeSize + (badgeCount - 1) * gap;
                const centerX = this.project(e.worldX, scale, originX);
                const centerY = this.project(anchorWorldY, scale, originY) - badgeSize * 0.5;
                this.nameTopY.set(e.key, anchorWorldY - badgeSize / scale);
                let curX = centerX - totalW * 0.5 + badgeSize * 0.5;

                checkTopRight(centerX + totalW * 0.5 + badgeSize * 0.2, centerY - badgeSize);
                ctx.globalAlpha = alpha;
                if (resonant) {
                    drawCondorResonanceBadge(ctx, curX, centerY, badgeSize);
                    curX += badgeSize + gap;
                }
                for (let i = 0; i < activeIds.length; i++) {
                    drawEffectBadgeCanvas(ctx, activeIds[i], curX, centerY, badgeSize);
                    const cracks = activeIds[i] === "cracked" && state.entityCracks.get(e.key);
                    if (cracks && cracks.until > now) {
                        const stackFont = Math.max(11, Math.round(badgeSize * 0.48));
                        const label = t("effect.stacks", { count: cracks.stacks });
                        const stackTex = this.text.getOutlined(label, stackFont, "#ffffff", "#27384a", 3 / stackFont);
                        ctx.drawImage(
                            stackTex.canvas,
                            Math.round(curX - stackTex.width * 0.5),
                            Math.round(centerY - badgeSize * 0.6 - stackTex.baselineY)
                        );
                    }
                    curX += badgeSize + gap;
                }
            }
        }

        // Overhead elemental aura badges for visible enemies and mobs (self auras live in EffectsBar)
        if (hasElemAuras) {
            ensureTopRightClip();
            drawEntityAuraBadges(target, this.effectRoots, state, self, this.nameTopY, this.bounds, minX, maxX, minY, maxY, allow, dpr);
        }

        // Sandbox ct_god overhead marker visible to self AND all other players in the room
        if (hasGods) {
            const godLabel = t("sandbox.godBadge");
            for (const e of this.godRoots) {
                if (!allow(e.key)) continue;
                const alpha = e.key === self ? 1 : e.overlayOpacity;
                if (alpha < 0.01) continue;
                const b = this.bounds.measure(e);
                if (b.right < minX || b.left > maxX || b.bottom < minY || b.top > maxY) continue;

                const radius = e.sides === 1 ? e.renderSize : f32(e.renderSize * Math.SQRT2);
                const baseTop = this.nameTopY.get(e.key) ?? f32(e.worldY - 1.45 * radius);
                const badgeWorldY = f32(baseTop - 26);
                const sx = this.project(e.worldX, scale, originX);
                const sy = this.project(badgeWorldY, scale, originY);
                const pillH = Math.max(18, Math.min(30, Math.round(28 * scale)));
                this.nameTopY.set(e.key, badgeWorldY - pillH * .5 / scale);
                const fontPx = Math.max(11, Math.round(pillH * 0.56));
                const godTex = this.text.getOutlined(
                    godLabel,
                    fontPx,
                    "#ffffff",
                    "#4d3200",
                    Math.max(2.5, fontPx * 0.22) / fontPx
                );
                const textW = godTex.width - godTex.pad * 2;
                const pillW = Math.max(pillH * 1.9, textW + pillH * 0.7);
                const rx = sx - pillW * 0.5;
                const ry = sy - pillH * 0.5;
                const r = pillH * 0.45;
                checkTopRight(rx + pillW + 4, ry - 4);

                ctx.save();
                ctx.globalAlpha = alpha;
                ctx.beginPath();
                ctx.roundRect(rx, ry, pillW, pillH, r);
                ctx.fillStyle = "rgba(255, 214, 64, 0.94)";
                ctx.fill();
                ctx.lineWidth = Math.max(2, pillH * 0.11);
                ctx.strokeStyle = "#5c3d00";
                ctx.stroke();

                ctx.drawImage(
                    godTex.canvas,
                    Math.round(sx - godTex.width * 0.5),
                    Math.round(sy + 0.5 - godTex.baselineY)
                );
                ctx.restore();
            }
        }

        if (hasChat) {
            const bubbles = activeBubbles(state.chatMessages, now);
            for (const e of this.effectRoots) {
                if (!allow(e.key)) continue;
                const text = bubbles.get(e.key);
                if (!text || (e.nameFlags & NameFlags.hiddenName) || e.opacity < .99) continue;
                const top = this.nameTopY.get(e.key) ?? e.worldY - 1.45 * e.renderSize;
                ensureTopRightClip();
                drawBubble(ctx, text, this.project(e.worldX, scale, originX), this.project(top, scale, originY), dpr);
            }
        }

        // Floating "免疫" pop-up text above entities that blocked a debuff via immunity window or Phase
        if (hasImmunes) {
            const immuneLabel = t("effect.immune");
            const immuneCap = crowdLevel >= 2 ? 4 : crowdLevel >= 1 ? 8 : Infinity;
            let drawnImmunes = 0;
            for (let i = state.immunePopups.length - 1; i >= 0 && drawnImmunes < immuneCap; i--) {
                const pop = state.immunePopups[i];
                if (!allow(pop.entityKey)) continue;
                const e = state.entities.get(pop.entityKey);
                if (!e || e.sides === 0) continue;
                const dur = Math.max(1, pop.expiresAt - pop.createdAt);
                const progress = Math.max(0, Math.min(1, (now - pop.createdAt) / dur));
                const alpha = progress > 0.65 ? Math.max(0, (1 - progress) / 0.35) : 1;
                if (alpha < 0.01) continue;

                const radius = e.sides === 1 ? e.renderSize : f32(e.renderSize * Math.SQRT2);
                const baseTop = this.nameTopY.get(e.key) ?? f32(e.worldY - 1.55 * radius);
                const y = f32(baseTop - 36 - progress * 68);
                const sx = this.project(e.worldX, scale, originX);
                const sy = this.project(y, scale, originY);
                if (sx < -120 * dpr || sx > width + 120 * dpr || sy < -60 * dpr || sy > height + 60 * dpr) continue;
                const fontScale = Math.max(0.8, f32(e.renderSize / 50));
                const fontPx = Math.max(10, Math.round((34 * fontScale * scale) / 2) * 2);
                const tex = this.text.getOutlined(immuneLabel, fontPx, "#aef4ff", "#222222", 0.2);
                checkTopRight(sx + tex.width * 0.5, sy - tex.baselineY);
                ctx.globalAlpha = alpha;
                ctx.drawImage(tex.canvas, Math.round(sx - tex.width * 0.5), Math.round(sy - tex.baselineY));
                drawnImmunes++;
            }
        }

        // Instant floating elemental reaction labels (coalesced & capped, low-effects aware)
        if (hasElemPopups) {
            const maxRxPopups = crowdLevel >= 2 ? 6 : crowdLevel >= 1 ? 12 : undefined;
            ensureTopRightClip();
            drawReactionPopups(target, this.text, state, now, dpr, this.nameTopY, width, height, allow, isReducedEffects(), maxRxPopups);
        }

        // Floating merged per-tick damage numbers above Sandbox TargetDummies (0x12)
        if (hasDamagePopups) {
            const dmgCap = crowdLevel >= 2 ? 8 : crowdLevel >= 1 ? 16 : Infinity;
            let drawnDmg = 0;
            for (let i = state.damagePopups.length - 1; i >= 0 && drawnDmg < dmgCap; i--) {
                const pop = state.damagePopups[i];
                if (!allow(pop.entityKey)) continue;
                const dur = Math.max(1, pop.expiresAt - pop.createdAt);
                const progress = Math.max(0, Math.min(1, (now - pop.createdAt) / dur));
                const alpha = progress > 0.65 ? Math.max(0, (1 - progress) / 0.35) : 1;
                if (alpha < 0.01) continue;

                const e = state.entities.get(pop.entityKey);
                const baseX = e ? e.worldX : pop.x;
                const radius = e ? (e.sides === 1 ? e.renderSize : f32(e.renderSize * Math.SQRT2)) : 77;
                const baseTop = (e ? this.nameTopY.get(e.key) : undefined) ?? f32((e ? e.worldY : pop.y) - radius - (e ? e.renderBorderWidth * 0.5 : 0) - 42);
                const spreadX = ((pop.seq % 7) - 3) * 20;
                const staggerY = (pop.seq % 3) * 14;
                const y = f32(baseTop - (pop.crit ? 42 : 30) - staggerY - progress * (pop.crit ? 102 : 92));
                const sx = this.project(f32(baseX + spreadX), scale, originX);
                const sy = this.project(y, scale, originY);
                if (sx < -120 * dpr || sx > width + 120 * dpr || sy < -60 * dpr || sy > height + 60 * dpr) continue;
                const rawLabel = pop.amount >= 10 ? formatCombat(pop.amount, 0) : pop.amount.toFixed(1);
                const label = pop.crit ? `${rawLabel}!` : rawLabel;
                const numFill = pop.crit
                    ? "#ff5a36"
                    : pop.amount >= 60 ? "#ffcf4d" : pop.amount < 5 ? "#d8ff96" : "#fff49c";
                const baseFont = pop.crit
                    ? (pop.amount < 5 ? 32 : 40)
                    : (pop.amount < 5 ? 24 : 30);
                const fontScale = e ? Math.min(1.8, Math.max(0.9, f32(e.renderSize / 50))) : 1.4;
                const fontPx = Math.max(10, Math.round((baseFont * fontScale * scale) / 2) * 2);
                const tex = this.text.getTransientSharedOutlined(
                    label,
                    fontPx,
                    numFill,
                    "#222222",
                    pop.crit ? 0.22 : 0.2
                );

                checkTopRight(sx + tex.width * 0.5, sy - tex.baselineY);
                ctx.globalAlpha = alpha;
                ctx.drawImage(tex.canvas, Math.round(sx - tex.width * 0.5), Math.round(sy - tex.baselineY));
                drawnDmg++;
            }
        }

        ctx.lineCap = "round";
        for (const e of this.health) {
            if (!allow(e.key)) continue;
            // Skip off-screen health bars before computing bar layout or stroking.
            const cullR = (e.sides > 0 ? Math.max(e.renderSize, e.renderWidth) : 50) * 2.2 + 120;
            if (e.key !== self && (e.worldX + cullR < minX || e.worldX - cullR > maxX || e.worldY + cullR < minY || e.worldY - cullR > maxY)) {
                continue;
            }
            const isShield = (e.styleFlags & StyleFlags.isShield) !== 0;
            const mob = e.name.length > 0 ? mobTag(e) : null;
            // Under heavy crowd load, hide health bars on small summons/minions; never hide player, mates, Bosses, named mobs, or shields.
            if (
                crowdLevel >= 1 &&
                e.key !== self &&
                !isShield &&
                !pinnedBars?.has(e.key) &&
                !mob?.isBoss &&
                ((e.mask & ComponentBit.Name) === 0 ? e.renderSize < 38 : mob?.isMinor === true)
            ) {
                continue;
            }
            const hp = e.renderHealth;
            const parts = healthParts(e, state, now, this.parts);
            const { health, safe, remainder } = parts, full = 1 - parts.locked;
            // f807 compares floats. A full authoritative pair cannot start a new damage bar
            // if the two tracks briefly disagree; an existing bar still animates on healing.
            const drum = e.styleFlags & StyleFlags.underDrum;
            const damaged = drum || pinnedBars?.has(e.key) || safe < health || remainder > health ||
                (health > 0 && health < full - 1e-6 && (e.health < e.maxHealth || e.healthBarAlpha > 0));
            if (!damaged && e.healthBarAlpha === 0) continue;
            e.healthBarAlpha = f32(damaged ? Math.min(1, e.healthBarAlpha + dtMs / 50) : Math.max(0, e.healthBarAlpha - dtMs / 300));
            const alpha = f32(e.healthBarAlpha * (e.key === self ? 1 : e.overlayOpacity));
            if (alpha < .01) continue;

            const isPlateShield = isShield && e.sides === 2 && e.name !== "ground:forge:slab";
            const isQuadArcShield = isShield && e.sides === 1 && e.renderWidth <= Math.PI * 0.45;
            const isRadialShield = isPlateShield || isQuadArcShield;
            const bar = mob && mobBar(e, mob, scale, dpr);
            // The track's round caps reach half its thickness past both ends
            const half = bar ? (bar.half - bar.thickness * 0.5) / scale : isRadialShield
                ? Math.min(26, e.renderSize * (isPlateShield ? 0.27 : 0.34))
                : isShield
                    ? (e.sides === 2 ? e.renderSize * 0.38 : Math.min(70, e.renderSize * 0.55))
                    : (e.sides > 0 ? e.renderSize : 50);
            const bgWidth = bar ? bar.thickness : (isRadialShield ? 9.5 : isShield ? 12 : 16) * scale;
            const fgWidth = bar ? bar.thickness * 0.6 : (isRadialShield ? 5.5 : isShield ? 7.5 : 10) * scale;
            let barX = e.worldX;
            let y: number;
            if (isRadialShield) {
                // Place damaged plate & quadrant-arc shield bars radially outward so segments stay clear of the hull and each other.
                const nx = isPlateShield ? Math.sin(e.worldAngle) : Math.cos(e.worldAngle);
                const ny = isPlateShield ? -Math.cos(e.worldAngle) : Math.sin(e.worldAngle);
                const clearOut = isPlateShield ? e.renderWidth * 0.5 + 14 : e.renderSize + 18;
                barX = f32(e.worldX + nx * (clearOut + half * 0.85));
                y = f32(e.worldY + ny * (clearOut + 8));
                // Keep bottom shield bars clear of the owning tank's HP bar when it is visible
                const owner = e.ownerKey ? state.entities.get(e.ownerKey) : undefined;
                if (owner && owner.healthBarAlpha > 0.01) {
                    const ownerR = owner.sides > 0 ? owner.renderSize : 50;
                    const ownerBarY = f32(owner.worldY + ownerR + 35);
                    if (Math.abs(barX - owner.worldX) < ownerR + half + 12 && Math.abs(y - ownerBarY) < 20) {
                        y = f32(y >= ownerBarY - 4 ? ownerBarY + 20 : ownerBarY - 20);
                    }
                }
            } else {
                // A billet can stand upright, and its bar stays below it
                const drop = e.name === "ground:forge:slab" ? (e.renderSize * Math.abs(Math.sin(e.worldAngle)) + e.renderWidth * Math.abs(Math.cos(e.worldAngle))) / 2 : 0;
                const dy = bar ? bar.dy / scale : isShield
                    ? (e.sides === 2 ? Math.max(e.renderWidth, 22, drop) + 20 : e.renderSize + 24)
                    : (e.sides === 2 ? e.renderWidth + 25 : e.sides > 0 ? half + 35 : 75);
                y = f32(e.worldY + dy);
            }
            const px0 = this.project(barX - half, scale, originX);
            const px1 = this.project(barX + half, scale, originX);
            const py = this.project(y, scale, originY);
            checkTopRight(px1 + bgWidth + (this.config.rawHealthValues ? 60 : 8) * dpr, py - bgWidth - 16 * dpr);
            ctx.lineCap = "round";
            ctx.globalAlpha = alpha;
            drawHealthBar(ctx, parts, px0, px1, py, bgWidth, fgWidth, bar ? BAR_TRACK : this.palette.healthBarBg, isShield ? "#66e6ff" : this.palette.healthBarFg);
            if (drum && bar) {
                const top = py - bgWidth / 2 - 4 * dpr;
                ctx.strokeStyle = "#d19a3f";
                ctx.lineWidth = 3 * dpr;
                ctx.beginPath();
                ctx.moveTo(px1 - 5*dpr, top);
                ctx.lineTo(px1, top - 5*dpr);
                ctx.lineTo(px1 + 5*dpr, top);
                ctx.stroke();
            }
            if (this.config.rawHealthValues) {
                const flags = TextFlags.SnapAnchor | (hp !== e.health ? TextFlags.Transient : 0);
                this.drawText(target, scale, hp >= 10_000 ? formatCombat(hp) : oneDecimal(hp), barX, y, 15, 1, "#ffffff", "#000000", flags);
            }
        }
        ctx.globalAlpha = 1;
        if (clipTopRight) ctx.restore();
    }

    private project(pos: number, scale: number, origin: number): number {
        return f32(f32(f32(pos) * scale) + f32(origin));
    }

    private drawText(target: EntityDrawTarget, scale: number, text: string, x: number, y: number,
        size: number, rasterScale: number, fill: string, stroke: string, flags: TextFlags | 0): number {
        const { canvas, width, height } = this.text.getWorldText(text, size, rasterScale, fill, stroke, (flags & TextFlags.Transient) !== 0);
        const w = Math.trunc(width / rasterScale), h = Math.trunc(height / rasterScale);
        let left = f32(x - Math.trunc(w / 2)), top = f32(y - Math.trunc(h / 2));
        if (flags & TextFlags.SnapAnchor) {
            left = Math.round(left);
            top = Math.round(top);
        }
        target.ctx.drawImage(canvas, this.project(left, scale, target.originX), this.project(top, scale, target.originY), f32(w * scale), f32(h * scale));
        return h;
    }
}
