import { RARITIES, WEAPON_BY_ID, type Rarity, type WeaponId } from "../../../shared/src";
import { EXPEDITION, type Species } from "../../../shared/src/catalog/expedition";
import { localizeText, t, type MessageKey } from "../i18n";
import type { ClientEntity, WorldState } from "../protocol/state";
import { rarityTextColor } from "../ui/components/barrelCell";
import { mobBody } from "./mobBodies";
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
    "venomShot", "shell", "stone", "mine", "drone", "cube", "ward", "missile", "minion",
]);
const tags = new Map<string, MobTag | null>();

export function mobTag(e: ClientEntity): MobTag | null {
    const { name } = e;
    if (!name?.startsWith("mob:") || (e.nameFlags & 1) === 0) return null;
    let tag = tags.get(name);
    if (tag === undefined) {
        const [, kind, index, action = ""] = name.split(":");
        const known = RARITIES[Number(index)] && Object.prototype.hasOwnProperty.call(EXPEDITION.species, kind);
        tag = known
            ? { kind: kind as Species, rarity: Number(index), action, isBoss: kind in EXPEDITION.bosses, isMinor: MINOR_KINDS.has(kind) || action === "small",
                ...(kind === "mimic" && action in WEAPON_BY_ID ? { disguise: action as WeaponId } : {}) }
            : null;
        tags.set(name, tag);
    }
    return tag;
}

export const bodyRadius = (e: ClientEntity): number => (e.sides >= 3 ? e.renderSize * Math.SQRT2 : e.renderSize);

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
    const bottom = Math.max(bodyRadius(e), e.renderSize * (mobBody(tag.kind)?.reach ?? 0)) * scale;
    return { half, thickness, dy: bottom + 4 * dpr + nameRow + thickness * 0.5 };
}

// Even sizes, because the text cache rasterises at even sizes and scales the rest
const nameSize = (tag: MobTag): number => (tag.isBoss ? 18 : 14);
const raritySize = (tag: MobTag): number => (tag.isBoss ? 14 : 12);

interface LabelBox { l: number; r: number; t: number; b: number }

const overlaps = (a: LabelBox, b: LabelBox): boolean => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;

/** Sand Wyrms arrive as separate segments; find one head per chain so its name shows once. */
function findWyrmHeads(segments: readonly ClientEntity[]): Set<number> {
    const heads = new Set<number>();
    const visited = new Uint8Array(segments.length);
    for (let i = 0; i < segments.length; i++) {
        if (visited[i]) continue;
        const queue = [i];
        visited[i] = 1;
        let head = segments[i];
        while (queue.length > 0) {
            const cur = segments[queue.pop()!];
            // Tail segments keep angle 0, the head turns towards its target; otherwise take the leftmost
            const curTurned = Math.abs(cur.worldAngle) > 1e-4;
            const headTurned = Math.abs(head.worldAngle) > 1e-4;
            const dx = cur.worldX - head.worldX;
            if (curTurned !== headTurned ? curTurned : dx < -1 || (Math.abs(dx) <= 1 && cur.key < head.key)) head = cur;
            for (let j = 0; j < segments.length; j++) {
                const other = segments[j];
                if (visited[j] || other.name.split(":")[2] !== cur.name.split(":")[2]) continue;
                const maxGap = Math.max(120, (cur.renderSize + other.renderSize) * 3.1);
                if (Math.hypot(cur.worldX - other.worldX, cur.worldY - other.worldY) <= maxGap) {
                    visited[j] = 1;
                    queue.push(j);
                }
            }
        }
        heads.add(head.key);
    }
    return heads;
}

/** Expedition labels, placed like florr's: bar below the mob, name above its left end, rarity below its right end. */
export class MobLabels {
    /** Entities whose health bar shows even when undamaged: named mobs and squad mates. */
    public readonly pinnedBars = new Set<number>();
    private readonly named: ClientEntity[] = [];
    /** Squad mates without a visible tank here; only their marker is known. */
    private readonly looseMates: { name: string; x: number; y: number; health: number }[] = [];

    public constructor(private readonly text: TextCache) {}

    public clear(): void {
        this.pinnedBars.clear();
        this.named.length = this.looseMates.length = 0;
    }

    public prepare(roots: readonly ClientEntity[], state: WorldState): void {
        this.clear();
        const wyrms: ClientEntity[] = [];
        for (const e of roots) {
            if (e.renderOpacity <= 0.02) continue;
            const tag = mobTag(e);
            if (!tag || tag.isMinor || tag.disguise) continue;
            if (tag.kind === "sandWyrm") wyrms.push(e);
            else this.named.push(e);
        }
        if (wyrms.length > 0) {
            const heads = findWyrmHeads(wyrms);
            for (const e of wyrms) if (heads.has(e.key)) this.named.push(e);
        }
        for (const e of this.named) this.pinnedBars.add(e.key);

        for (const mate of state.squad?.markers ?? []) {
            const tank = roots.find(
                (r) => r.name === mate.name && r.renderOpacity > 0.02 && Math.hypot(r.worldX - mate.x, r.worldY - mate.y) < 220
            );
            if (tank) this.pinnedBars.add(tank.key);
            else this.looseMates.push(mate);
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
        showBars: boolean
    ): void {
        const { scale, dpr, width, height } = camera;
        const toX = (worldX: number) => (worldX - camera.x) * scale + width * 0.5;
        const toY = (worldY: number) => (worldY - camera.y) * scale + height * 0.5;

        if (showNames && this.named.length > 0) {
            const self = state.getPlayer();
            const refX = self?.worldX ?? camera.x;
            const refY = self?.worldY ?? camera.y;
            const rank = (e: ClientEntity): number => {
                const tag = mobTag(e)!;
                return (tag.isBoss ? 100 : 0) + tag.rarity;
            };
            const distance = (e: ClientEntity): number => Math.hypot(e.worldX - refX, e.worldY - refY);
            this.named.sort((a, b) => rank(b) - rank(a) || distance(a) - distance(b));

            const taken: LabelBox[] = [];
            for (const e of this.named) {
                const x = toX(e.worldX);
                const y = toY(e.worldY);
                const reach = bodyRadius(e) * scale + 130 * dpr;
                if (x < -reach || x > width + reach || y < -reach || y > height + reach) continue;

                const tag = mobTag(e)!;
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
            if (showBars) drawBar(ctx, x, y + reach + 8 * dpr, 30 * dpr, 7 * dpr, clamp(mate.health, 0, 1), "#85e37d");
        }
        ctx.globalAlpha = 1;
    }
}

const LABEL_OUTLINE = "#181d24";
export const BAR_TRACK = "#232730";

/** Rounded dark track with the fill inset by the same margin on every side. */
function drawBar(ctx: CanvasRenderingContext2D, x: number, y: number, half: number, thickness: number, ratio: number, fill: string): void {
    ctx.lineCap = "round";
    const reach = half - thickness * 0.5;
    ctx.strokeStyle = BAR_TRACK;
    ctx.lineWidth = thickness;
    ctx.beginPath();
    ctx.moveTo(x - reach, y);
    ctx.lineTo(x + reach, y);
    ctx.stroke();
    if (ratio <= 0) return;
    ctx.strokeStyle = fill;
    ctx.lineWidth = thickness * 0.6;
    ctx.beginPath();
    ctx.moveTo(x - reach, y);
    ctx.lineTo(x - reach + reach * 2 * ratio, y);
    ctx.stroke();
}
