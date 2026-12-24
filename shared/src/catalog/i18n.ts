export type Locale = "zh" | "en";

export interface LocalizedText {
    readonly zh: string;
    readonly en: string;
}

/** Precision of skill and talent text only. Keep the underlying combat values intact. */
export function formatStatValue(value: number): string {
    const magnitude = Math.abs(value);
    const n = magnitude >= 100 ? Math.round(magnitude) : Math.round(magnitude * 10) / 10;
    return value < 0 && n ? `−${n}` : String(n);
}
