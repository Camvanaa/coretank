import { t } from "../../i18n";
import { ICONS } from "./icons";

type Attrs = Record<string, string | number | boolean | undefined>;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", attrs: Attrs = {},
    children: (Node | string)[] = []): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (className) node.className = className;
    for (const [key, value] of Object.entries(attrs)) {
        if (value === undefined || value === false) continue;
        node.setAttribute(key, value === true ? "" : String(value));
    }
    node.append(...children);
    return node;
}

export function withIcon<T extends HTMLElement>(node: T, svg: string): T {
    node.insertAdjacentHTML("afterbegin", svg);
    return node;
}

export function setText(node: HTMLElement, text: string): void {
    if (node.textContent !== text) node.textContent = text;
}

export function setShown(node: HTMLElement, shown: boolean): void {
    if (node.hidden === shown) node.hidden = !shown;
}

export function toggleClass(node: Element, name: string, on: boolean): void {
    if (node.classList.contains(name) !== on) node.classList.toggle(name, on);
}

const styleMemo = new WeakMap<HTMLElement, Record<string, string>>();

export function setStyle(node: HTMLElement, prop: string, value: string): void {
    let rec = styleMemo.get(node);
    if (!rec) {
        rec = Object.create(null) as Record<string, string>;
        styleMemo.set(node, rec);
    }
    if (rec[prop] === value) return;
    rec[prop] = value;
    node.style.setProperty(prop, value);
}

const coarsePointer = typeof window !== "undefined" ? window.matchMedia?.("(pointer: coarse)") : undefined;

/** Touch devices get "tap" wording without key names. */
export function isTouch(): boolean {
    return coarsePointer?.matches ?? false;
}

/** Buttons inside the game must not keep focus, or the controller ignores game keys. */
export function noFocus(node: HTMLElement): void {
    node.addEventListener("mousedown", e => e.preventDefault());
}

/** Red × in the corner of a panel. */
export function closeButton(className: string, close: () => void): HTMLButtonElement {
    const button = el("button", `ax ${className}`.trim(), { type: "button", "aria-label": t("menu.close"), title: t("menu.closeEsc") });
    noFocus(button);
    button.addEventListener("click", close);
    return withIcon(button, ICONS.close);
}

function channels(hex: string): [number, number, number] {
    const n = parseInt(hex.replace("#", "").slice(0, 6), 16) || 0;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function css([r, g, b]: number[]): string {
    return "#" + ((1 << 24) | (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b)).toString(16).slice(1);
}

/** The border of each face is the same hue at 81% brightness. */
export function shade(hex: string, keep = .81): string {
    return css(channels(hex).map(c => c * keep));
}

export function tint(hex: string, amount = .45): string {
    return css(channels(hex).map(c => c + (255 - c) * amount));
}

export function paint(node: HTMLElement, face: string): void {
    setStyle(node, "--c", face);
    setStyle(node, "--d", shade(face));
    setStyle(node, "--l", tint(face));
}

export function formatNumber(n: number): string {
    return Math.floor(n).toLocaleString("en-US");
}

export function formatScoreShort(score: number): string {
    if (score >= 1_000_000) return `${(score / 1_000_000).toFixed(2)}m`;
    if (score >= 1_000) return `${(score / 1_000).toFixed(1)}k`;
    return String(Math.floor(score));
}

export function formatDuration(ticks: number): string {
    const secs = Math.max(0, Math.floor(ticks * 0.04));
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return m > 0 ? t("time.minSec", { m, s }) : t("time.sec", { s });
}
