import type { Rarity, WeaponDef, WeaponId } from "../../../shared/src";
import { RELEASED } from "../../../shared/src/catalog/released";
import {
    TUNE_FACTOR,
    shownValue,
    tuneFields,
    tuned,
    type TuneField,
    type Tuning,
    type TuningState,
} from "../../../shared/src/catalog/tuning";
import { writtenWeapon } from "../../../shared/src/catalog/weapons";

/** Slider spans from 1/4× to 4× of the released value on a log4 scale (`t ∈ [-1, 1]`). */
export const SLIDER_SPAN = 4;
const LOG_SPAN = Math.log(SLIDER_SPAN);
/** Distance from the center mark (in normalized [-1, 1] units) that snaps back to 1× released. */
export const SLIDER_SNAP = 0.035;
/** Milliseconds before an unsaved log entry turns the save indicator red. */
export const SAVE_STALE_MS = 3000;

const round4 = (n: number): number => Math.round(n * 10000) / 10000;

export function clampFactor(factor: number): number {
    return round4(Math.max(TUNE_FACTOR.min, Math.min(TUNE_FACTOR.max, factor)));
}

/** Released definition of a weapon (`writtenWeapon` × `RELEASED`). */
export function releasedWeapon(kind: WeaponId): WeaponDef {
    const base = writtenWeapon(kind)!;
    return tuned(base, RELEASED[kind]);
}

/** Factor currently in force relative to `writtenWeapon`, falling back to `RELEASED` (or 1). */
export function currentFactor(tuning: Tuning | null | undefined, kind: WeaponId, key: string): number {
    return tuning?.[kind]?.[key] ?? 1;
}

/** Released factor relative to `writtenWeapon` (1 when `RELEASED` has no entry). */
export function releasedFactor(kind: WeaponId, key: string): number {
    return RELEASED[kind]?.[key] ?? 1;
}

/** True if `field` currently differs from the released value for `kind`. */
export function isFieldChanged(tuning: Tuning | null | undefined, kind: WeaponId, key: string): boolean {
    const cur = currentFactor(tuning, kind, key);
    const rel = releasedFactor(kind, key);
    return Math.abs(cur - rel) > 1e-4;
}

/** True if any tunable field of `kind` currently differs from the released value. */
export function weaponHasChanges(tuning: Tuning | null | undefined, kind: WeaponId): boolean {
    const base = writtenWeapon(kind);
    if (!base) return false;
    for (const field of tuneFields(base)) {
        if (isFieldChanged(tuning, kind, field.key)) return true;
    }
    return false;
}

/** Ratio of the displayed value at `factor` vs the released value, clamped to the slider's [-1, 1] range. */
export function factorToSlider(factor: number, relFactor: number): number {
    if (!(factor > 0) || !(relFactor > 0)) return 0;
    const ratio = factor / relFactor;
    const t = Math.log(ratio) / LOG_SPAN;
    return Math.max(-1, Math.min(1, t));
}

/**
 * Converts a logarithmic slider position `t ∈ [-1, 1]` to a written-relative factor.
 * Snaps to the released value near the center mark, and moves whole-number fields in integer steps.
 */
export function sliderToFactor(
    t: number,
    field: TuneField,
    writtenDef: WeaponDef,
    rarity: Rarity,
    relFactor: number
): { readonly factor: number; readonly isReleased: boolean; readonly snappedT: number } {
    const clampedT = Math.max(-1, Math.min(1, t));
    const writtenRaw = field.read(writtenDef, rarity) || field.read(writtenDef, 7) || 0;
    if (!(writtenRaw > 0)) return { factor: relFactor, isReleased: true, snappedT: 0 };

    const releasedRaw = field.whole
        ? Math.round(clampFieldRaw(field, writtenRaw, writtenRaw * relFactor))
        : clampFieldRaw(field, writtenRaw, writtenRaw * relFactor);

    if (Math.abs(clampedT) <= SLIDER_SNAP) {
        return { factor: relFactor, isReleased: true, snappedT: 0 };
    }

    const ratio = SLIDER_SPAN ** clampedT;
    let targetRaw = releasedRaw * ratio;
    if (field.whole) {
        targetRaw = Math.round(targetRaw);
        targetRaw = clampFieldRaw(field, writtenRaw, targetRaw);
        if (targetRaw === releasedRaw) {
            return { factor: relFactor, isReleased: true, snappedT: 0 };
        }
        const factor = clampFactor(targetRaw / writtenRaw);
        return { factor, isReleased: Math.abs(factor - relFactor) <= 1e-4, snappedT: factorToSlider(factor, relFactor) };
    }

    targetRaw = clampFieldRaw(field, writtenRaw, targetRaw);
    const factor = clampFactor(targetRaw / writtenRaw);
    return { factor, isReleased: Math.abs(factor - relFactor) <= 1e-4, snappedT: clampedT };
}

function clampFieldRaw(field: TuneField, writtenRaw: number, raw: number): number {
    const hi = Math.max(field.max, writtenRaw);
    const lo = Math.min(field.min, writtenRaw);
    return Math.min(hi, Math.max(lo, raw));
}

/** Shown scale factor (`shown = raw * unit`) for `field` on `writtenDef` at `rarity`. */
export function fieldShownScale(field: TuneField, writtenDef: WeaponDef, rarity: Rarity): number {
    const raw = field.read(writtenDef, rarity) ?? 0;
    if (!(raw > 0)) return 1;
    return shownValue(field, writtenDef, rarity) / raw;
}

/** Parses a user-entered numeric string (ignoring commas and whitespace). */
export function parseTunedInput(text: string): number {
    const cleaned = text.trim().replace(/[\s,]+/g, "");
    if (!cleaned) return Number.NaN;
    return Number(cleaned);
}

/** Converts a user-typed shown number (clamped to `[field.min, field.max]`) into a written-relative factor. */
export function typedShownToFactor(
    typedShown: number,
    field: TuneField,
    writtenDef: WeaponDef,
    rarity: Rarity,
    relFactor: number
): { readonly factor: number; readonly isReleased: boolean } | null {
    if (!Number.isFinite(typedShown)) return null;
    const writtenRaw = field.read(writtenDef, rarity) ?? 0;
    if (!(writtenRaw > 0)) return null;
    const scale = fieldShownScale(field, writtenDef, rarity);
    if (!(scale > 0)) return null;

    let raw = typedShown / scale;
    if (field.whole) raw = Math.round(raw);
    raw = clampFieldRaw(field, writtenRaw, raw);
    const factor = clampFactor(raw / writtenRaw);
    const isReleased = Math.abs(factor - relFactor) <= 1e-4;
    return { factor: isReleased ? relFactor : factor, isReleased };
}

/** Steps a displayed value up or down for keyboard arrows (1% default, 10% with Shift; whole fields by ±1 / ±2). */
export function stepShownValue(
    currentShown: number,
    field: TuneField,
    direction: 1 | -1,
    shift: boolean
): number {
    if (field.whole) {
        const delta = shift ? Math.max(2, Math.round(Math.abs(currentShown) * 0.1)) : 1;
        return Math.round(currentShown) + direction * delta;
    }
    const pct = shift ? 0.1 : 0.01;
    const step = currentShown === 0 ? (shift ? 0.1 : 0.01) : Math.abs(currentShown) * pct;
    return currentShown + direction * step;
}

/** Clean compact number display for tuning rows & log entries (no noisy trailing zeros). */
export function formatTunedNumber(value: number, whole?: boolean): string {
    if (!Number.isFinite(value)) return "0";
    if (whole) return String(Math.round(value));
    const abs = Math.abs(value);
    if (abs === 0) return "0";
    if (abs >= 1000) return Math.round(value).toLocaleString("en-US");
    if (abs >= 100) return Number(value.toFixed(1)).toString();
    if (abs >= 10) return Number(value.toFixed(2)).toString();
    return Number(value.toFixed(3)).toString();
}

/** Formats the relative percentage delta against the released value (`"+25%"`, `"-12%"`, or `""` when unchanged). */
export function formatDeltaPct(nowVal: number, releasedVal: number): string {
    if (!(releasedVal > 0)) return "";
    const pct = ((nowVal - releasedVal) / releasedVal) * 100;
    if (Math.abs(pct) < 0.05) return "";
    const sign = pct > 0 ? "+" : "";
    const body = Math.abs(pct) < 10 && Math.abs(pct - Math.round(pct)) >= 0.05
        ? pct.toFixed(1)
        : String(Math.round(pct));
    return `${sign}${body}%`;
}

/** Formats a Unix millisecond timestamp as local `HH:MM:SS`. */
export function formatClockTime(ms: number): string {
    const d = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export type SaveIndicatorState =
    | { readonly kind: "idle" }
    | { readonly kind: "saving" }
    | { readonly kind: "saved"; readonly time: string }
    | { readonly kind: "failed" };

/** Computes the footer save state: saving while a change is in flight, red error if > 3 s stale after log[0].at. */
export function computeSaveIndicator(
    state: TuningState | null,
    pendingCount: number,
    nowMs: number
): SaveIndicatorState {
    if (pendingCount > 0) return { kind: "saving" };
    if (!state) return { kind: "idle" };
    const newestLog = state.log[0]?.at ?? null;
    if (newestLog !== null && (state.savedAt === null || state.savedAt < newestLog)) {
        if (nowMs - newestLog > SAVE_STALE_MS) return { kind: "failed" };
        return { kind: "saving" };
    }
    if (state.savedAt !== null) return { kind: "saved", time: formatClockTime(state.savedAt) };
    return { kind: "idle" };
}

/** Case-insensitive Chinese / English weapon search filter for the 40-weapon picker. */
export function matchesWeaponSearch(def: WeaponDef, query: string): boolean {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
        def.name.zh.toLowerCase().includes(q) ||
        def.name.en.toLowerCase().includes(q) ||
        def.id.toLowerCase().includes(q)
    );
}
