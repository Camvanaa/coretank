import { RARITIES, WEAPON_BY_ID, type Rarity, type WeaponId } from "../../../shared/src";
import { EXPEDITION, type Species } from "../../../shared/src/catalog/expedition";
import { localizeText, t, type MessageKey } from "../i18n";
import type { ClientEntity, SquadMarker, WorldState } from "../protocol/state";
import { rarityTextColor } from "../ui/components/barrelCell";
import type { ColorPalette } from "./colors";
import { drawHealthBar, fullHealth, shareParts } from "./health";
import { florrMobUnitBorder, mobBody } from "./mobBodies";
import type { TextCache } from "./textCache";

/** What the server packs into a mob's hidden name: `mob:<kind>:<rarity>[:<action>]`. */
export interface MobTag {
    readonly kind: Species;
    readonly rarity: number;
    readonly action: string;
    readonly isBoss: boolean;
    /** Shots, summoned helpers and the pieces of a mob that split: no name, and a bar only once damaged. */
    readonly isMinor: boolean;
    /** The weapon that a Mimic pretends to be. It is drawn among the drops, and nothing else may give it away. */
    readonly disguise?: WeaponId;
}

const MINOR_KINDS: ReadonlySet<string> = new Set([
    "egg", "rod", "relay", "vent", "icePillar", "torpedo",
    "venomShot", "shell", "stone", "mine", "drone", "cube", "ward", "missile", "minion", "bolt", "blade", "beast",
]);
const tags = new Map<string, MobTag | null>();

export function mobTag(e: ClientEntity): MobTag | null {
    const { name } = e;
    if (!name || (e.nameFlags & 1) === 0 || name.charCodeAt(0) !== 109 /* 'm' */ || !name.startsWith("mob:")) return null;
    let tag = tags.get(name);
    if (tag === undefined) {
        const [, kind, index, action = ""] = name.split(":");
        const known = RARITIES[Number(index)] && Object.prototype.hasOwnProperty.call(EXPEDITION.species, kind);
        tag = known
            ? { kind: kind as Species, rarity: Number(index), action, isBoss: kind in EXPEDITION.bosses,
                isMinor: MINOR_KINDS.has(kind) || action === "small" || (kind === "sandWyrm" && (action === "body" || action === "tail")),
                ...(kind === "mimic" && action in WEAPON_BY_ID ? { disguise: action as WeaponId } : {}) }
            : null;
        tags.set(name, tag);
    }
    return tag;
}

/** The drawing can extend beyond the collision circle, whatever the server's side count. */
export const bodyRadius = (e: ClientEntity, tag: MobTag): number => e.renderSize * mobBody(tag.kind, tag.action, tag.rarity).reach;

export interface MobBar {
    /** Half of the track's width, its thickness, and its centre line below the mob's centre; all in device pixels. */
    readonly half: number;
    readonly thickness: number;
    readonly dy: number;
}

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

/** As wide as the mob, within limits that stay readable for the smallest and tidy for the largest. */
export function mobBar(e: ClientEntity, tag: MobTag, scale: number, dpr: number): MobBar {
    const size = e.renderSize * scale;
    const half = tag.isMinor ? Math.max(size, 12 * dpr) : clamp(size * 1.1, 30 * dpr, 84 * dpr);
    const thickness = tag.isMinor ? 5 * dpr : clamp(half * 0.2, 7 * dpr, 12 * dpr);
    const nameRow = tag.isMinor ? 4 * dpr : nameSize(tag) * 1.05 * dpr;
    const ring = tag.action === "exposed" ? Math.max(11 * dpr, 22 * scale) : 0;
    const worldBorder = florrMobUnitBorder(e.renderBorderWidth, e.renderSize) * e.renderSize;
    const bottom = (bodyRadius(e, tag) + worldBorder / 2) * scale + ring;
    return { half, thickness, dy: bottom + 4 * dpr + nameRow + thickness * 0.5 };
}

// Even sizes, because the text cache rasterises at even sizes and scales the rest
const nameSize = (tag: MobTag): number => (tag.isBoss ? 18 : 14);
const raritySize = (tag: MobTag): number => (tag.isBoss ? 14 : 12);

interface LabelBox { l: number; r: number; t: number; b: number }
interface NamedMobEntry { e: ClientEntity; tag: MobTag; rank: number; distSq: number }

const overlaps = (a: LabelBox, b: LabelBox): boolean => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;

/** Expedition labels, placed like florr's: bar below the mob, name above its left end, rarity below its right end. */
export class MobLabels {
    /** Entities whose health bar shows even when undamaged: named mobs and squad mates. */
    public readonly pinnedBars = new Set<number>();
    private readonly named: NamedMobEntry[] = [];
    /** Squad mates without a visible tank here; only their marker is known. */
    private readonly looseMates: SquadMarker[] = [];
    private readonly mateParts = fullHealth();

    public constructor(private readonly text: TextCache, private readonly palette: ColorPalette) {}

    public clear(): void {
        this.pinnedBars.clear();
        this.named.length = this.looseMates.length = 0;
    }

    public prepare(roots: readonly ClientEntity[], state: WorldState): void {
        this.clear();
        for (let i = 0; i < roots.length; i++) {
            const e = roots[i];
            if (e.renderOpacity < 0.5 || !e.name) continue;
            const tag = mobTag(e);
            if (!tag || tag.isMinor || tag.disguise) continue;
            this.named.push({ e, tag, rank: (tag.isBoss ? 100 : 0) + tag.rarity, distSq: 0 });
            this.pinnedBars.add(e.key);
        }

        const markers = state.squad?.markers;
        if (markers && markers.length > 0) {
            for (let m = 0; m < markers.length; m++) {
                const mate = markers[m];
                let tank: ClientEntity | undefined;
                for (let i = 0; i < roots.length; i++) {
                    const r = roots[i];
                    if (r.name === mate.name && r.renderOpacity > 0.02 && Math.hypot(r.worldX - mate.x, r.worldY - mate.y) < 220) {
                        tank = r;
                        break;
                    }
                }
                if (tank) this.pinnedBars.add(tank.key);
                else this.looseMates.push(mate);
            }
        }
    }

    /**
     * Names and rarities, drawn after all bars. `ctx` works in device pixels here.
     * Where texts would overlap, a Boss wins, then the higher rarity, then the mob closer to the player.
     */
    public draw(
        ctx: CanvasRenderingContext2D,
        state: WorldState,
        camera: { x: number; y: number; scale: number; dpr: number; width: number; height: number },
        showNames: boolean,
        showBars: boolean,
        now: number,
        skipLooseMates = false
    ): void {
        const { scale, dpr, width, height } = camera;
        const toX = (worldX: number) => (worldX - camera.x) * scale + width * 0.5;
        const toY = (worldY: number) => (worldY - camera.y) * scale + height * 0.5;

        if (showNames && this.named.length > 0) {
            const self = state.getPlayer();
            const refX = self?.worldX ?? camera.x;
            const refY = self?.worldY ?? camera.y;
            for (let i = 0; i < this.named.length; i++) {
                const item = this.named[i];
                const dx = item.e.worldX - refX, dy = item.e.worldY - refY;
                item.distSq = dx * dx + dy * dy;
            }
            this.named.sort((a, b) => b.rank - a.rank || a.distSq - b.distSq);

            const taken: LabelBox[] = [];
            for (let i = 0; i < this.named.length; i++) {
                const { e, tag } = this.named[i];
                const x = toX(e.worldX);
                const y = toY(e.worldY);
                const reach = bodyRadius(e, tag) * scale + 130 * dpr;
                if (x < -reach || x > width + reach || y < -reach || y > height + reach) continue;

                const { half, thickness, dy } = mobBar(e, tag, scale, dpr);
                const barTop = y + dy - thickness * 0.5;
                const barBottom = barTop + thickness;
                const nameFont = nameSize(tag) * dpr;
                const rarityFont = raritySize(tag) * dpr;
                const name = this.text.getOutlined(t(`mob.${tag.kind}` as MessageKey), nameFont, "#ffffff", LABEL_OUTLINE);
                const rarity = this.text.getOutlined(localizeText(RARITIES[tag.rarity].name), rarityFont, rarityTextColor(tag.rarity as Rarity), LABEL_OUTLINE);

                const nameBox = { l: x - half, r: x - half + name.width, t: barTop - nameFont, b: barTop + 1 };
                const rarityBox = { l: x + half - rarity.width, r: x + half, t: barBottom - 1, b: barBottom + rarityFont };
                if (taken.some((box) => overlaps(box, nameBox) || overlaps(box, rarityBox))) continue;
                taken.push(nameBox, rarityBox);

                ctx.globalAlpha = clamp(e.renderOpacity, 0, 1);
                ctx.drawImage(name.canvas, Math.round(nameBox.l - name.pad * 0.6), Math.round(barTop - nameFont * 0.44 - name.baselineY));
                ctx.drawImage(
                    rarity.canvas,
                    Math.round(rarityBox.l + rarity.pad * 0.6),
                    Math.round(barBottom + rarityFont * 0.5 - rarity.baselineY)
                );
            }
        }

        if (!skipLooseMates) this.drawLooseMates(ctx, camera, showNames, showBars, now);
        ctx.globalAlpha = 1;
    }

    /** Squad mates without a live tank entity in view (drawn above border weather when near a seam). */
    public drawLooseMates(
        ctx: CanvasRenderingContext2D,
        camera: { x: number; y: number; scale: number; dpr: number; width: number; height: number },
        showNames: boolean,
        showBars: boolean,
        now: number
    ): void {
        if (this.looseMates.length === 0) return;
        const { scale, dpr, width, height } = camera;
        const toX = (worldX: number) => (worldX - camera.x) * scale + width * 0.5;
        const toY = (worldY: number) => (worldY - camera.y) * scale + height * 0.5;
        for (const mate of this.looseMates) {
            const x = toX(mate.x);
            const y = toY(mate.y);
            if (x < -80 * dpr || x > width + 80 * dpr || y < -80 * dpr || y > height + 80 * dpr) continue;
            const reach = Math.max(30 * dpr, 50 * scale);
            ctx.globalAlpha = 1;
            if (showNames) {
                const name = this.text.getOutlined(mate.name || t("hud.unnamed"), 14 * dpr, "#ffffff", LABEL_OUTLINE);
                ctx.drawImage(name.canvas, Math.round(x - name.width * 0.5), Math.round(y - reach - 12 * dpr - name.baselineY));
            }
            if (showBars) {
                const parts = shareParts(mate.health, mate.remainder, now, this.mateParts);
                const thickness = 7 * dpr, half = 30 * dpr - thickness * 0.5, sy = y + reach + 8 * dpr;
                ctx.lineCap = "round";
                drawHealthBar(ctx, parts, x - half, x + half, sy, thickness, thickness * 0.6, this.palette.healthBarBg, this.palette.healthBarFg);
            }
        }
        ctx.globalAlpha = 1;
    }
}

const LABEL_OUTLINE = "#181d24";
export const BAR_TRACK = "#232730";
