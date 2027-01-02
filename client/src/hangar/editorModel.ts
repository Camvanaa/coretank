import {
    MAX_AIM_DEVIATION_DEG,
    MAX_FIRE_DELAY_PCT,
    MAX_MOUNTED_WEAPONS,
    isFunctionPiece,
    WEAPON_BY_ID,
    angularDistanceDeg,
    normalizeSignedAngleDeg,
    normalizeUnsignedAngleDeg,
    type EtchedBarrel,
    type LoadoutWeapon,
    type OwnedEtchedBarrel,
    type WeaponId,
    type Rarity,
} from "../../../shared/src";
import { cloneEtchedBarrel, etchedBarrelsEqual } from "../program/helpers";

export const MAX_UNDO_HISTORY = 100;

export interface EditorSnapshot {
    readonly weapons: LoadoutWeapon[];
    readonly selectedIndex: number | null;
}

export interface NearestSlotResult {
    readonly mount: number;
    readonly pair: boolean;
    readonly free: boolean;
}

export interface WeaponAttachMeta {
    readonly instanceId?: string;
    readonly wear?: number;
    readonly etched?: EtchedBarrel;
}

export function cloneWeapons(weapons: readonly LoadoutWeapon[]): LoadoutWeapon[] {
    return weapons.map((w) => {
        const copy: LoadoutWeapon = { kind: w.kind, rarity: w.rarity };
        if (w.mount !== undefined) copy.mount = w.mount;
        if (w.aim !== undefined) copy.aim = w.aim;
        if (w.delay) copy.delay = w.delay;
        if (w.instanceId) copy.instanceId = w.instanceId;
        if (w.wear !== undefined) copy.wear = w.wear;
        if (w.etched !== undefined) copy.etched = cloneEtchedBarrel(w.etched);
        return copy;
    });
}

export function weaponsEqual(a: readonly LoadoutWeapon[], b: readonly LoadoutWeapon[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        if (
            a[i].kind !== b[i].kind ||
            a[i].rarity !== b[i].rarity ||
            a[i].mount !== b[i].mount ||
            a[i].aim !== b[i].aim ||
            (a[i].delay ?? 0) !== (b[i].delay ?? 0) ||
            (a[i].instanceId ?? "") !== (b[i].instanceId ?? "") ||
            (!a[i].instanceId && !etchedBarrelsEqual(a[i].etched, b[i].etched))
        ) {
            return false;
        }
    }
    return true;
}

/** Snap an angle in degrees to 5° (default) or 1° (`fine = true`), normalized to 0..359. */
export function snapAngle(deg: number, fine = false): number {
    const step = fine ? 1 : 5;
    return normalizeUnsignedAngleDeg(Math.round(deg / step) * step);
}

/** Mirror an angle horizontally across the 0°–180° tank axis (`θ -> -θ mod 360`). */
export function mirrorAngle(deg: number): number {
    return normalizeUnsignedAngleDeg(-deg);
}

/** True for 0° (front) and 180° (rear), which have no distinct mirror partner. */
export function isSelfSymmetricAngle(deg: number): boolean {
    const u = normalizeUnsignedAngleDeg(deg);
    return u === 0 || u === 180;
}

/** Clamp a target aim angle within `mountDeg ± maxDev°` (integer degree in 0..359). */
export function clampAimToMount(mountDeg: number, targetAimDeg: number, maxDev: number = MAX_AIM_DEVIATION_DEG): number {
    const diff = normalizeSignedAngleDeg(targetAimDeg - mountDeg);
    const clamped = Math.max(-maxDev, Math.min(maxDev, Math.round(diff)));
    return normalizeUnsignedAngleDeg(mountDeg + clamped);
}

/** Snap an aim angle (5° default, 1° fine) while clamping smoothly to `mountDeg ± maxDev°`. */
export function snapAndClampAim(mountDeg: number, rawAimDeg: number, fine = false, maxDev: number = MAX_AIM_DEVIATION_DEG): number {
    const rawDiff = normalizeSignedAngleDeg(rawAimDeg - mountDeg);
    if (Math.abs(rawDiff) >= maxDev) {
        const edge = rawDiff >= 0 ? maxDev : -maxDev;
        return normalizeUnsignedAngleDeg(mountDeg + edge);
    }
    const snapped = snapAngle(rawAimDeg, fine);
    const snappedDiff = normalizeSignedAngleDeg(snapped - mountDeg);
    if (Math.abs(snappedDiff) <= maxDev) {
        return snapped;
    }
    const edge = rawDiff >= 0 ? maxDev : -maxDev;
    return normalizeUnsignedAngleDeg(mountDeg + edge);
}

/** Find the mirrored symmetric partner index of `weapons[index]`, or null if none / self-symmetric. */
export function findSymmetricPartner(weapons: readonly LoadoutWeapon[], index: number): number | null {
    const w = weapons[index];
    if (!w || w.mount === undefined || w.kind === "etched") return null;
    const def = WEAPON_BY_ID[w.kind];
    if (!def || def.mountType === "body") return null;
    if (isSelfSymmetricAngle(w.mount)) return null;

    const targetMount = mirrorAngle(w.mount);
    const targetAim = w.aim !== undefined ? mirrorAngle(w.aim) : undefined;

    for (let j = 0; j < weapons.length; j++) {
        if (j === index) continue;
        const other = weapons[j];
        if (other.kind !== w.kind || other.rarity !== w.rarity) continue;
        if (other.mount === undefined || normalizeUnsignedAngleDeg(other.mount) !== targetMount) continue;
        if (def.mountType === "barrel") {
            if (other.aim === undefined || normalizeUnsignedAngleDeg(other.aim) !== targetAim) continue;
        }
        return j;
    }
    return null;
}

interface MountedFootprint {
    readonly mount: number;
    readonly footprint: number;
}

function collectMountedFootprints(weapons: readonly LoadoutWeapon[]): MountedFootprint[] {
    const list: MountedFootprint[] = [];
    for (const w of weapons) {
        const def = WEAPON_BY_ID[w.kind];
        if (!def || def.mountType === "body" || w.mount === undefined) continue;
        const rarityDef = def.rarities[w.rarity];
        if (!rarityDef) continue;
        list.push({ mount: normalizeUnsignedAngleDeg(w.mount), footprint: rarityDef.footprint });
    }
    return list;
}

function overlapsAny(existing: readonly MountedFootprint[], mount: number, footprint: number): boolean {
    for (const item of existing) {
        const minDist = (footprint + item.footprint) / 2;
        if (angularDistanceDeg(mount, item.mount) < minDist) {
            return true;
        }
    }
    return false;
}

function minClearance(existing: readonly MountedFootprint[], mount: number, footprint: number): number {
    if (existing.length === 0) return 180;
    let worst = Infinity;
    for (const item of existing) {
        const margin = angularDistanceDeg(mount, item.mount) - (footprint + item.footprint) / 2;
        if (margin < worst) worst = margin;
    }
    return worst;
}

function buildSearchAngles(preferredMount: number, step: number): number[] {
    const start = normalizeUnsignedAngleDeg(Math.round(preferredMount / step) * step);
    const seen = new Set<number>();
    const out: number[] = [];
    const add = (deg: number) => {
        const u = normalizeUnsignedAngleDeg(deg);
        if (!seen.has(u)) {
            seen.add(u);
            out.push(u);
        }
    };
    add(start);
    for (let offset = step; offset <= 180; offset += step) {
        add(start + offset);
        add(start - offset);
    }
    return out;
}

/**
 * Find the nearest non-overlapping mount angle for a new weapon, radiating outward from `preferredMount`
 * (preferring 5° grid steps before falling back to 1° steps).
 * When `symmetry` is enabled and the chosen slot is not 0°/180°, ensures the mirrored partner also fits.
 */
export function findNearestFreeMount(
    weapons: readonly LoadoutWeapon[],
    kind: WeaponId,
    rarity: Rarity,
    preferredMount = 0,
    symmetry = true
): NearestSlotResult {
    const def = WEAPON_BY_ID[kind];
    const footprint = def?.rarities[rarity]?.footprint ?? 13;
    const existing = collectMountedFootprints(weapons);
    const mountedCount = weapons.filter(w => !isFunctionPiece(w.kind)).length;

    const searchSteps = [5, 1];
    if (symmetry) {
        for (const step of searchSteps) {
            for (const cand of buildSearchAngles(preferredMount, step)) {
                if (overlapsAny(existing, cand, footprint)) continue;
                if (isSelfSymmetricAngle(cand)) {
                    return { mount: cand, pair: false, free: true };
                }
                if (isFunctionPiece(kind) ? weapons.some(w => w.kind === kind) : mountedCount + 2 > MAX_MOUNTED_WEAPONS) continue;
                const mirrored = mirrorAngle(cand);
                if (angularDistanceDeg(cand, mirrored) < footprint) continue;
                if (overlapsAny(existing, mirrored, footprint)) continue;
                return { mount: cand, pair: true, free: true };
            }
        }
    }

    // Single-weapon search (symmetry off, or fallback when only 1 slot remains / asymmetric gap)
    for (const step of searchSteps) {
        for (const cand of buildSearchAngles(preferredMount, step)) {
            if (!overlapsAny(existing, cand, footprint)) {
                return { mount: cand, pair: false, free: true };
            }
        }
    }

    // Ring completely packed: pick angle with largest clearance so placement stays responsive and surfaces overlap
    let bestMount = normalizeUnsignedAngleDeg(Math.round(preferredMount));
    let bestMargin = -Infinity;
    for (let a = 0; a < 360; a += 5) {
        const m = minClearance(existing, a, footprint);
        if (m > bestMargin) {
            bestMargin = m;
            bestMount = a;
        }
    }
    return { mount: bestMount, pair: false, free: false };
}

/** The weapon whose span on the ring covers an angle, so that a drop need not hit its barrel. */
export function weaponAtAngle(weapons: readonly LoadoutWeapon[], angleDeg: number): number | null {
    const index = weapons.findIndex(({ kind, rarity, mount }) => {
        const def = WEAPON_BY_ID[kind];
        return def && def.mountType !== "body" && mount !== undefined &&
            angularDistanceDeg(angleDeg, mount) <= def.rarities[rarity].footprint / 2;
    });
    return index < 0 ? null : index;
}

export function checkRingPlacement(
    weapons: readonly LoadoutWeapon[],
    kind: WeaponId,
    rarity: Rarity,
    mountDeg: number,
    opts: {
        readonly replaceIndex?: number | null;
        readonly functionCap: number;
        readonly symmetry: boolean;
        readonly maxCopies?: number;
    }
): { readonly valid: boolean; readonly pairMountDeg?: number } {
    const def = WEAPON_BY_ID[kind];
    if (!def) return { valid: false };
    const replaceIdx = opts.replaceIndex ?? null;
    const isFunc = isFunctionPiece(kind);
    const maxCopies = opts.maxCopies ?? Infinity;

    if (def.mountType === "body") {
        if (kind === "spikes" || kind === "crest") {
            if (weapons.some(w => w.kind === kind)) return { valid: maxCopies >= 1 };
        } else {
            const sameKind = weapons.filter((w) => w.kind === kind).length;
            if (sameKind >= 2) return { valid: false };
        }
        const funcsUsed = weapons.filter((w) => isFunctionPiece(w.kind)).length;
        return { valid: maxCopies >= 1 && funcsUsed + 1 <= opts.functionCap };
    }

    const footprint = def.rarities[rarity]?.footprint ?? 13;
    const normMount = normalizeUnsignedAngleDeg(Math.round(mountDeg));

    const partnerReplaceIdx =
        replaceIdx !== null && opts.symmetry ? findSymmetricPartner(weapons, replaceIdx) : null;

    const excludeSet = new Set<number>();
    if (replaceIdx !== null) excludeSet.add(replaceIdx);

    const checkWith = (extraExcludes: ReadonlySet<number>, mountsToPlace: readonly number[]): boolean => {
        if (maxCopies < mountsToPlace.length) return false;
        const remaining = weapons.filter((_, i) => !extraExcludes.has(i));
        const mountedCount = remaining.filter((w) => !isFunctionPiece(w.kind)).length;
        const funcsUsed = remaining.filter((w) => isFunctionPiece(w.kind)).length;
        if (isFunc) {
            if (funcsUsed + mountsToPlace.length > opts.functionCap) return false;
            const sameKind = remaining.filter((w) => w.kind === kind).length;
            if (sameKind + mountsToPlace.length > 2) return false;
        } else {
            if (mountedCount + mountsToPlace.length > MAX_MOUNTED_WEAPONS) return false;
        }
        const existing = collectMountedFootprints(remaining);
        for (let i = 0; i < mountsToPlace.length; i++) {
            const m = mountsToPlace[i];
            if (overlapsAny(existing, m, footprint)) return false;
            for (let j = i + 1; j < mountsToPlace.length; j++) {
                if (angularDistanceDeg(m, mountsToPlace[j]) < footprint) return false;
            }
        }
        return true;
    };

    if (replaceIdx !== null) {
        if (partnerReplaceIdx !== null && !isSelfSymmetricAngle(normMount)) {
            const pairExclude = new Set<number>([replaceIdx, partnerReplaceIdx]);
            const mirrored = mirrorAngle(normMount);
            if (checkWith(pairExclude, [normMount, mirrored])) {
                return { valid: true, pairMountDeg: mirrored };
            }
        }
        return { valid: checkWith(excludeSet, [normMount]) };
    }

    if (opts.symmetry && !isSelfSymmetricAngle(normMount)) {
        const mirrored = mirrorAngle(normMount);
        if (checkWith(excludeSet, [normMount, mirrored])) {
            return { valid: true, pairMountDeg: mirrored };
        }
    }
    return { valid: checkWith(excludeSet, [normMount]) };
}

export type LayerDirection = 1 | -1;

export interface WeaponLayerInfo {
    /** 1-based draw layer among drawn weapons (body modules excluded); higher layers draw on top. */
    readonly layer: number;
    readonly total: number;
}

/** Indices of weapons that draw on the hull (everything except body modules), in draw order. */
function layeredIndices(weapons: readonly LoadoutWeapon[]): number[] {
    const out: number[] = [];
    for (let i = 0; i < weapons.length; i++) {
        const def = WEAPON_BY_ID[weapons[i].kind];
        if (def && def.mountType !== "body") out.push(i);
    }
    return out;
}

export function getWeaponLayer(weapons: readonly LoadoutWeapon[], index: number): WeaponLayerInfo | null {
    const slots = layeredIndices(weapons);
    const pos = slots.indexOf(index);
    return pos < 0 ? null : { layer: pos + 1, total: slots.length };
}

/**
 * Move `weapons[index]` one layer up (`1`, drawn later / on top) or down (`-1`). Array order is draw order.
 * With symmetry on, mirrored pairs move as one unit past one neighbouring unit, so both sides keep the
 * same stacking. Body modules keep their array slots. Returns the reordered array (same objects) and the
 * moved weapon's new index, or null when it is already at the top/bottom.
 */
export function moveWeaponLayer(
    weapons: readonly LoadoutWeapon[],
    index: number,
    direction: LayerDirection,
    symmetry: boolean
): { weapons: LoadoutWeapon[]; index: number } | null {
    const slots = layeredIndices(weapons);
    if (!slots.includes(index)) return null;

    const units: number[][] = [];
    const assigned = new Set<number>();
    for (const i of slots) {
        if (assigned.has(i)) continue;
        assigned.add(i);
        const unit = [i];
        const partner = symmetry ? findSymmetricPartner(weapons, i) : null;
        if (partner !== null && !assigned.has(partner) && slots.includes(partner)) {
            assigned.add(partner);
            unit.push(partner);
            unit.sort((a, b) => a - b);
        }
        units.push(unit);
    }

    const from = units.findIndex((unit) => unit.includes(index));
    const to = from + direction;
    if (to < 0 || to >= units.length) return null;
    [units[from], units[to]] = [units[to], units[from]];

    const order = units.flat();
    const out = weapons.slice();
    slots.forEach((slot, p) => {
        out[slot] = weapons[order[p]];
    });
    return { weapons: out, index: out.indexOf(weapons[index]) };
}

/**
 * Pure state model for the Hangar weapon-mounting canvas editor:
 * - Weapon list draft & selection
 * - Symmetry mode (default ON, mirrors across 0°–180° axis)
 * - Mount drag (preserves mount-aim delta) & Aim drag (±45° clamp) with 5° / 1° snap
 * - Undo / Redo history with continuous drag transaction coalescing
 */
export class WeaponEditorModel {
    private weapons: LoadoutWeapon[] = [];
    private selectedIndex: number | null = null;
    private symmetry = true;
    private maxAimDeg: number = MAX_AIM_DEVIATION_DEG;
    private undoStack: EditorSnapshot[] = [];
    private redoStack: EditorSnapshot[] = [];

    private txBefore: EditorSnapshot | null = null;
    private txPartnerIndex: number | null = null;
    private txAimDeltaDeg = 0;

    public getWeapons(): readonly LoadoutWeapon[] {
        return this.weapons;
    }

    public cloneWeapons(): LoadoutWeapon[] {
        return cloneWeapons(this.weapons);
    }

    public getSelectedIndex(): number | null {
        return this.selectedIndex;
    }

    public getSelectedWeapon(): LoadoutWeapon | null {
        if (this.selectedIndex === null) return null;
        return this.weapons[this.selectedIndex] ?? null;
    }

    public isSymmetryEnabled(): boolean {
        return this.symmetry;
    }

    public setSymmetry(enabled: boolean): void {
        this.symmetry = enabled;
    }

    public getMaxAimDeviation(): number {
        return this.maxAimDeg;
    }

    public setMaxAimDeviation(deg: number): void {
        this.maxAimDeg = Math.max(MAX_AIM_DEVIATION_DEG, Math.round(deg));
    }

    public getActivePartnerIndex(): number | null {
        if (!this.symmetry || this.selectedIndex === null) return null;
        if (this.txBefore !== null) return this.txPartnerIndex;
        return findSymmetricPartner(this.weapons, this.selectedIndex);
    }

    public canUndo(): boolean {
        return this.undoStack.length > 0;
    }

    public canRedo(): boolean {
        return this.redoStack.length > 0;
    }

    public load(weapons: readonly LoadoutWeapon[], selectedIndex: number | null = null): void {
        this.weapons = cloneWeapons(weapons);
        this.selectedIndex =
            selectedIndex !== null && selectedIndex >= 0 && selectedIndex < this.weapons.length
                ? selectedIndex
                : null;
        this.undoStack = [];
        this.redoStack = [];
        this.txBefore = null;
        this.txPartnerIndex = null;
        this.txAimDeltaDeg = 0;
    }

    /** Replace the entire weapon list as a single undoable step (used when importing a share code). */
    public replaceAll(weapons: readonly LoadoutWeapon[]): boolean {
        if (this.txBefore) this.cancelDrag();
        return this.applyDiscrete(() => {
            this.weapons = cloneWeapons(weapons);
            this.selectedIndex = null;
            return true;
        });
    }

    public select(index: number | null): void {
        if (index === null || index < 0 || index >= this.weapons.length) {
            this.selectedIndex = null;
        } else {
            this.selectedIndex = index;
        }
    }

    private snapshot(): EditorSnapshot {
        return {
            weapons: cloneWeapons(this.weapons),
            selectedIndex: this.selectedIndex,
        };
    }

    private pushUndo(snap: EditorSnapshot): void {
        this.undoStack.push(snap);
        if (this.undoStack.length > MAX_UNDO_HISTORY) {
            this.undoStack.shift();
        }
        this.redoStack = [];
    }

    private applyDiscrete(mutator: () => boolean): boolean {
        const before = this.snapshot();
        const changed = mutator();
        if (!changed || weaponsEqual(before.weapons, this.weapons)) {
            return false;
        }
        this.pushUndo(before);
        return true;
    }

    public beginDrag(index: number): boolean {
        const w = this.weapons[index];
        if (!w) return false;
        const def = WEAPON_BY_ID[w.kind];
        if (!def || def.mountType === "body" || w.mount === undefined) return false;

        this.selectedIndex = index;
        this.txBefore = this.snapshot();
        this.txPartnerIndex = this.symmetry ? findSymmetricPartner(this.weapons, index) : null;
        if (def.mountType === "barrel" && w.aim !== undefined) {
            const rawDelta = normalizeSignedAngleDeg(w.mount - w.aim);
            this.txAimDeltaDeg = Math.max(-this.maxAimDeg, Math.min(this.maxAimDeg, rawDelta));
        } else {
            this.txAimDeltaDeg = 0;
        }
        return true;
    }

    public dragMount(index: number, rawAngleDeg: number, fine = false): boolean {
        const w = this.weapons[index];
        if (!w || w.mount === undefined) return false;
        const def = WEAPON_BY_ID[w.kind];
        if (!def || def.mountType === "body") return false;

        const newMount = snapAngle(rawAngleDeg, fine);
        const delta =
            this.txBefore !== null
                ? this.txAimDeltaDeg
                : def.mountType === "barrel" && w.aim !== undefined
                  ? Math.max(
                        -this.maxAimDeg,
                        Math.min(this.maxAimDeg, normalizeSignedAngleDeg(w.mount - w.aim))
                    )
                  : 0;
        const newAim = def.mountType === "barrel" ? normalizeUnsignedAngleDeg(newMount - delta) : undefined;

        let changed = w.mount !== newMount || w.aim !== newAim;
        w.mount = newMount;
        if (newAim !== undefined) w.aim = newAim;

        const partnerIdx = this.txBefore !== null ? this.txPartnerIndex : this.symmetry ? findSymmetricPartner(this.weapons, index) : null;
        if (this.symmetry && partnerIdx !== null && partnerIdx !== index && this.weapons[partnerIdx]) {
            const p = this.weapons[partnerIdx];
            const pMount = mirrorAngle(newMount);
            const pAim = newAim !== undefined ? mirrorAngle(newAim) : undefined;
            if (p.mount !== pMount || p.aim !== pAim) changed = true;
            p.mount = pMount;
            if (pAim !== undefined) p.aim = pAim;
        }

        return changed;
    }

    public dragAim(index: number, rawAimDeg: number, fine = false): boolean {
        const w = this.weapons[index];
        if (!w || w.mount === undefined) return false;
        const def = WEAPON_BY_ID[w.kind];
        if (!def || def.mountType !== "barrel") return false;

        const newAim = snapAndClampAim(w.mount, rawAimDeg, fine, this.maxAimDeg);
        let changed = w.aim !== newAim;
        w.aim = newAim;

        const partnerIdx = this.txBefore !== null ? this.txPartnerIndex : this.symmetry ? findSymmetricPartner(this.weapons, index) : null;
        if (this.symmetry && partnerIdx !== null && partnerIdx !== index && this.weapons[partnerIdx]) {
            const p = this.weapons[partnerIdx];
            const pAim = mirrorAngle(newAim);
            if (p.aim !== pAim) changed = true;
            p.aim = pAim;
        }

        return changed;
    }

    public endDrag(): boolean {
        const before = this.txBefore;
        this.txBefore = null;
        this.txPartnerIndex = null;
        this.txAimDeltaDeg = 0;
        if (!before) return false;
        if (weaponsEqual(before.weapons, this.weapons)) return false;
        this.pushUndo(before);
        return true;
    }

    public cancelDrag(): boolean {
        const before = this.txBefore;
        this.txBefore = null;
        this.txPartnerIndex = null;
        this.txAimDeltaDeg = 0;
        if (!before) return false;
        this.weapons = cloneWeapons(before.weapons);
        this.selectedIndex = before.selectedIndex;
        return true;
    }

    public addWeapon(
        kind: WeaponId,
        rarity: Rarity,
        preferredMount = 0,
        inst?: WeaponAttachMeta,
        partnerInst?: WeaponAttachMeta,
    ): { added: boolean; count: number; limitReached?: boolean } {
        const def = WEAPON_BY_ID[kind];
        if (!def) return { added: false, count: 0 };

        if (def.mountType === "body") {
            const existingIdx = kind === "spikes" || kind === "crest" ? this.weapons.findIndex(w => w.kind === kind) : -1;
            if (existingIdx >= 0) {
                const changed = this.applyDiscrete(() => {
                    const prev = this.weapons[existingIdx];
                    if (prev.kind === kind && prev.rarity === rarity) return false;
                    this.weapons[existingIdx] = { kind, rarity };
                    this.selectedIndex = existingIdx;
                    return true;
                });
                this.selectedIndex = existingIdx;
                return { added: changed, count: changed ? 1 : 0 };
            }
            this.applyDiscrete(() => {
                this.weapons.push({ kind, rarity });
                this.selectedIndex = this.weapons.length - 1;
                return true;
            });
            return { added: true, count: 1 };
        }

        const mountedCount = this.weapons.filter(w => !isFunctionPiece(w.kind)).length;
        if (!isFunctionPiece(kind) && mountedCount >= MAX_MOUNTED_WEAPONS) {
            return { added: false, count: 0, limitReached: true };
        }

        const effectiveRarity: Rarity = kind === "etched" ? 0 : rarity;
        const allowPair = kind !== "etched" && this.symmetry && (!inst || !!partnerInst);
        const slot = findNearestFreeMount(this.weapons, kind, effectiveRarity, preferredMount, allowPair);
        let addedCount = 0;
        this.applyDiscrete(() => {
            const makeItem = (mount: number, meta?: WeaponAttachMeta): LoadoutWeapon => {
                const base: LoadoutWeapon =
                    def.mountType === "barrel" ? { kind, rarity: effectiveRarity, mount, aim: mount } : { kind, rarity: effectiveRarity, mount };
                if (meta?.instanceId) base.instanceId = meta.instanceId;
                if (meta?.wear !== undefined) base.wear = meta.wear;
                if (meta?.etched !== undefined) base.etched = cloneEtchedBarrel(meta.etched);
                return base;
            };

            const primaryIdx = this.weapons.length;
            this.weapons.push(makeItem(slot.mount, inst));
            addedCount = 1;
            if (slot.pair && kind !== "etched" && (!inst || partnerInst)) {
                this.weapons.push(makeItem(mirrorAngle(slot.mount), partnerInst));
                addedCount = 2;
            }
            this.selectedIndex = primaryIdx;
            return true;
        });

        return { added: addedCount > 0, count: addedCount };
    }

    /** Place a weapon at an explicit mount angle (e.g., dropped from library onto the ring). */
    public addWeaponAt(
        kind: WeaponId,
        rarity: Rarity,
        mountDeg: number,
        withPartner = false,
        inst?: WeaponAttachMeta,
        partnerInst?: WeaponAttachMeta,
    ): { added: boolean; count: number; limitReached?: boolean } {
        const def = WEAPON_BY_ID[kind];
        if (!def) return { added: false, count: 0 };
        if (def.mountType === "body") return this.addWeapon(kind, rarity, 0);

        const mountedCount = this.weapons.filter((w) => !isFunctionPiece(w.kind)).length;
        if (!isFunctionPiece(kind) && mountedCount >= MAX_MOUNTED_WEAPONS) {
            return { added: false, count: 0, limitReached: true };
        }

        const effectiveRarity: Rarity = kind === "etched" ? 0 : rarity;
        const mount = normalizeUnsignedAngleDeg(Math.round(mountDeg));
        const pair =
            kind !== "etched" &&
            withPartner &&
            (!inst || !!partnerInst) &&
            !isSelfSymmetricAngle(mount) &&
            (isFunctionPiece(kind) || mountedCount + 2 <= MAX_MOUNTED_WEAPONS);

        let addedCount = 0;
        this.applyDiscrete(() => {
            const makeItem = (m: number, meta?: WeaponAttachMeta): LoadoutWeapon => {
                const base: LoadoutWeapon =
                    def.mountType === "barrel" ? { kind, rarity: effectiveRarity, mount: m, aim: m } : { kind, rarity: effectiveRarity, mount: m };
                if (meta?.instanceId) base.instanceId = meta.instanceId;
                if (meta?.wear !== undefined) base.wear = meta.wear;
                if (meta?.etched !== undefined) base.etched = cloneEtchedBarrel(meta.etched);
                return base;
            };

            const primaryIdx = this.weapons.length;
            this.weapons.push(makeItem(mount, inst));
            addedCount = 1;
            if (pair && (!inst || partnerInst)) {
                this.weapons.push(makeItem(mirrorAngle(mount), partnerInst));
                addedCount = 2;
            }
            this.selectedIndex = primaryIdx;
            return true;
        });

        return { added: addedCount > 0, count: addedCount };
    }

    /** Replace an existing weapon in place (e.g., dragged from library onto a barrel on the tank). */
    public replaceWeapon(
        index: number,
        kind: WeaponId,
        rarity: Rarity,
        mirrorPartner = false,
        inst?: WeaponAttachMeta,
        partnerInst?: WeaponAttachMeta,
    ): boolean {
        const old = this.weapons[index];
        const def = WEAPON_BY_ID[kind];
        if (!old || !def) return false;

        if (def.mountType === "body") {
            return this.addWeapon(kind, rarity, 0).added;
        }
        if (old.mount === undefined) return false;

        const effectiveRarity: Rarity = kind === "etched" ? 0 : rarity;
        return this.applyDiscrete(() => {
            const partnerIdx =
                kind !== "etched" && mirrorPartner && this.symmetry && (!inst || !!partnerInst)
                    ? findSymmetricPartner(this.weapons, index)
                    : null;
            const buildReplacement = (prev: LoadoutWeapon, meta?: WeaponAttachMeta): LoadoutWeapon => {
                const m = normalizeUnsignedAngleDeg(prev.mount ?? 0);
                if (def.mountType !== "barrel") return { kind, rarity: effectiveRarity, mount: m };
                const aim =
                    prev.aim !== undefined ? clampAimToMount(m, prev.aim, this.maxAimDeg) : m;
                const next: LoadoutWeapon = { kind, rarity: effectiveRarity, mount: m, aim };
                if (kind !== "etched" && def.kind !== "drone" && prev.delay) next.delay = prev.delay;
                if (meta?.instanceId) next.instanceId = meta.instanceId;
                if (meta?.wear !== undefined) next.wear = meta.wear;
                if (meta?.etched !== undefined) next.etched = cloneEtchedBarrel(meta.etched);
                return next;
            };
            this.weapons[index] = buildReplacement(old, inst);
            if (partnerIdx !== null && this.weapons[partnerIdx]) {
                this.weapons[partnerIdx] = buildReplacement(this.weapons[partnerIdx], partnerInst);
            }
            this.selectedIndex = index;
            return true;
        });
    }

    public removeWeapon(index: number): boolean {
        if (index < 0 || index >= this.weapons.length) return false;
        return this.applyDiscrete(() => {
            const partnerIdx = this.symmetry ? findSymmetricPartner(this.weapons, index) : null;
            const toRemove = partnerIdx !== null ? [index, partnerIdx].sort((a, b) => b - a) : [index];
            for (const idx of toRemove) {
                this.weapons.splice(idx, 1);
            }
            if (this.weapons.length === 0) {
                this.selectedIndex = null;
            } else {
                this.selectedIndex = Math.min(index, this.weapons.length - 1);
            }
            return true;
        });
    }

    public duplicateSelected(
        inst?: WeaponAttachMeta,
        partnerInst?: WeaponAttachMeta,
    ): { added: boolean; count: number; limitReached?: boolean } {
        if (this.selectedIndex === null) return { added: false, count: 0 };
        const src = this.weapons[this.selectedIndex];
        if (!src) return { added: false, count: 0 };
        const def = WEAPON_BY_ID[src.kind];
        if (!def || def.mountType === "body") return { added: false, count: 0 };
        if (src.kind === "etched") {
            // Owned programmable barrels are unique and cannot be mounted twice; Sandbox duplicates clone the etched payload without instanceId.
            if (src.instanceId) return { added: false, count: 0 };
            return this.addWeapon(
                "etched",
                0,
                src.mount ?? 0,
                src.etched ? { etched: cloneEtchedBarrel(src.etched) } : inst,
            );
        }
        const delay = src.delay;
        const res = this.addWeapon(src.kind, src.rarity, src.mount ?? 0, inst, partnerInst);
        if (res.added && delay && this.selectedIndex !== null && this.weapons[this.selectedIndex]) {
            this.weapons[this.selectedIndex].delay = delay;
        }
        return res;
    }

    /** Update the Sandbox etched payload of a mounted programmable barrel (undoable, strips any instanceId). */
    public updateEtched(index: number, etched: EtchedBarrel): boolean {
        const w = this.weapons[index];
        if (!w || w.kind !== "etched") return false;
        return this.applyDiscrete(() => {
            w.etched = cloneEtchedBarrel(etched);
            delete w.instanceId;
            return true;
        });
    }

    /** Re-hydrate owned mounted programmable barrels from the latest account snapshot without touching undo history. */
    public syncOwnedEtched(owned: readonly OwnedEtchedBarrel[]): boolean {
        const byId = new Map<string, OwnedEtchedBarrel>();
        for (const b of owned) byId.set(b.id, b);
        let changed = false;
        for (const w of this.weapons) {
            if (w.kind !== "etched" || !w.instanceId) continue;
            const found = byId.get(w.instanceId);
            if (!found) continue;
            const next: EtchedBarrel = { quality: found.quality, stats: found.stats, program: found.program };
            if (!etchedBarrelsEqual(w.etched, next)) {
                w.etched = cloneEtchedBarrel(next);
                changed = true;
            }
        }
        return changed;
    }

    public setWeaponRarity(index: number, rarity: Rarity): boolean {
        const w = this.weapons[index];
        if (!w || w.kind === "etched" || w.rarity === rarity) return false;
        return this.applyDiscrete(() => {
            const partnerIdx = this.symmetry ? findSymmetricPartner(this.weapons, index) : null;
            w.rarity = rarity;
            if (partnerIdx !== null && this.weapons[partnerIdx]) {
                this.weapons[partnerIdx].rarity = rarity;
            }
            return true;
        });
    }

    public setWeaponMount(index: number, mountDeg: number, preserveAimDelta = true): boolean {
        const w = this.weapons[index];
        if (!w || w.mount === undefined) return false;
        const def = WEAPON_BY_ID[w.kind];
        if (!def || def.mountType === "body") return false;

        return this.applyDiscrete(() => {
            const partnerIdx = this.symmetry ? findSymmetricPartner(this.weapons, index) : null;
            const newMount = normalizeUnsignedAngleDeg(Math.round(mountDeg));
            let newAim: number | undefined;
            if (def.mountType === "barrel") {
                if (preserveAimDelta && w.aim !== undefined) {
                    const delta = Math.max(
                        -this.maxAimDeg,
                        Math.min(this.maxAimDeg, normalizeSignedAngleDeg(w.mount! - w.aim))
                    );
                    newAim = normalizeUnsignedAngleDeg(newMount - delta);
                } else {
                    newAim = clampAimToMount(newMount, w.aim ?? newMount, this.maxAimDeg);
                }
            }
            w.mount = newMount;
            if (newAim !== undefined) w.aim = newAim;

            if (partnerIdx !== null && this.weapons[partnerIdx]) {
                const p = this.weapons[partnerIdx];
                p.mount = mirrorAngle(newMount);
                if (newAim !== undefined) p.aim = mirrorAngle(newAim);
            }
            return true;
        });
    }

    public setWeaponAim(index: number, aimDeg: number): boolean {
        const w = this.weapons[index];
        if (!w || w.mount === undefined) return false;
        const def = WEAPON_BY_ID[w.kind];
        if (!def || def.mountType !== "barrel") return false;

        return this.applyDiscrete(() => {
            const partnerIdx = this.symmetry ? findSymmetricPartner(this.weapons, index) : null;
            const newAim = clampAimToMount(w.mount!, aimDeg, this.maxAimDeg);
            w.aim = newAim;
            if (partnerIdx !== null && this.weapons[partnerIdx]) {
                this.weapons[partnerIdx].aim = mirrorAngle(newAim);
            }
            return true;
        });
    }

    public setWeaponDelay(index: number, delayPct: number): boolean {
        const w = this.weapons[index];
        if (!w || w.mount === undefined || w.kind === "etched") return false;
        const def = WEAPON_BY_ID[w.kind];
        if (!def || def.mountType !== "barrel" || def.kind === "drone") return false;
        const clamped = Math.max(0, Math.min(MAX_FIRE_DELAY_PCT, Math.round(delayPct)));
        if ((w.delay ?? 0) === clamped) return false;

        return this.applyDiscrete(() => {
            if (clamped > 0) w.delay = clamped;
            else delete w.delay;
            return true;
        });
    }

    public getLayerInfo(index: number): WeaponLayerInfo | null {
        return getWeaponLayer(this.weapons, index);
    }

    public canMoveLayer(index: number, direction: LayerDirection): boolean {
        return moveWeaponLayer(this.weapons, index, direction, this.symmetry) !== null;
    }

    public moveLayer(index: number, direction: LayerDirection): boolean {
        const moved = moveWeaponLayer(this.weapons, index, direction, this.symmetry);
        if (!moved) return false;
        return this.applyDiscrete(() => {
            this.weapons = moved.weapons;
            this.selectedIndex = moved.index;
            return true;
        });
    }

    public nudgeMount(index: number, deltaDeg: number): boolean {
        const w = this.weapons[index];
        if (!w || w.mount === undefined) return false;
        return this.setWeaponMount(index, w.mount + deltaDeg, true);
    }

    public nudgeAim(index: number, deltaDeg: number): boolean {
        const w = this.weapons[index];
        if (!w || w.mount === undefined || w.aim === undefined) return false;
        return this.setWeaponAim(index, w.aim + deltaDeg);
    }

    public undo(): boolean {
        if (this.txBefore) this.cancelDrag();
        const prev = this.undoStack.pop();
        if (!prev) return false;
        this.redoStack.push(this.snapshot());
        this.weapons = cloneWeapons(prev.weapons);
        this.selectedIndex =
            prev.selectedIndex !== null && prev.selectedIndex < this.weapons.length ? prev.selectedIndex : null;
        return true;
    }

    public redo(): boolean {
        if (this.txBefore) this.cancelDrag();
        const next = this.redoStack.pop();
        if (!next) return false;
        this.undoStack.push(this.snapshot());
        this.weapons = cloneWeapons(next.weapons);
        this.selectedIndex =
            next.selectedIndex !== null && next.selectedIndex < this.weapons.length ? next.selectedIndex : null;
        return true;
    }
}
