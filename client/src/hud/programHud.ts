import { SERVER_TPS } from "../../../shared/src";
import { localizeText, t } from "../i18n";
import { ETCH_QUALITY_COLOR, etchQualityLabel } from "../program/helpers";
import type { ProgramBarrelState, ProgramHudState } from "../protocol/state";
import { el, setShown, setStyle, setText, toggleClass } from "../ui/arena/dom";
import { BarFill } from "../ui/components/bar";

// Ease timing and rounding errors out over two server ticks, without delaying the next cast.
const CORRECTION_MS = 2000 / SERVER_TPS;

class BarrelRow {
    private readonly mark = el("span", "ah-program-mark ol-thin", { "aria-hidden": "true" });
    private readonly manaFill = new BarFill(0, "", true);
    private readonly current = el("span");
    private readonly maximum = el("span", "ah-program-max");
    private readonly mana = el("div", "ah-program-mana", { role: "meter", "aria-valuemin": 0 }, [
        this.manaFill.root, el("span", "ah-program-value ol-thin", {}, [this.current, this.maximum]),
    ]);
    private readonly waitFill = new BarFill(0, "", true);
    private readonly wait = el("div", "ah-program-wait", { role: "progressbar" }, [this.waitFill.root]);
    private readonly phase = el("span", "ah-program-phase ol-thin");
    private readonly uses = el("div", "ah-program-uses ol-thin", { hidden: true });
    public readonly root = el("div", "ah-program-barrel", { role: "group" }, [
        el("div", "ah-program-line", {}, [this.mark, this.mana, this.phase, this.wait]), this.uses,
    ]);

    private sample?: ProgramBarrelState;
    private manaValue = 0;
    private waitFrames = 0;
    private remaining = 0;
    private manaError = 0;
    private waitError = 0;
    private lastMana?: number;
    private lastPercent = -1;
    private lastPhase = "";
    private moving = false;
    private readonly usesCounts = new Map<string, number>();
    private lastUsesSnapshot: readonly { readonly circuit: unknown; readonly remaining: number }[] | null = null;

    private syncUses(s: ProgramBarrelState, force = false): void {
        if (!s.uses.length && this.uses.hidden) {
            this.lastUsesSnapshot = null;
            return;
        }
        if (!force && this.lastUsesSnapshot && this.lastUsesSnapshot.length === s.uses.length) {
            let same = true;
            for (let k = 0; k < s.uses.length; k++) {
                const a = this.lastUsesSnapshot[k], b = s.uses[k];
                if (a.circuit !== b.circuit || a.remaining !== b.remaining) {
                    same = false;
                    break;
                }
            }
            if (same) return;
        }
        this.lastUsesSnapshot = s.uses;
        const counts = this.usesCounts;
        counts.clear();
        for (const { circuit, remaining } of s.uses) {
            const name = localizeText(circuit.name);
            counts.set(name, (counts.get(name) ?? 0) + remaining);
        }
        let i = 0;
        for (const [name, count] of counts) {
            let node = this.uses.children[i++] as HTMLElement | undefined;
            if (!node) this.uses.append(node = el("span"));
            setText(node, `${name} ×${count}`);
        }
        while (this.uses.childElementCount > i) this.uses.lastElementChild!.remove();
        setShown(this.uses, counts.size > 0);
    }

    public applyLocale(): void {
        const s = this.sample!;
        this.root.setAttribute("aria-label", t("hud.programBarrel", { index: s.weaponIndex + 1, quality: etchQualityLabel(s.quality) }));
        this.mana.setAttribute("aria-label", t("prog.tipMana"));
        this.uses.setAttribute("aria-label", t("hud.programUses"));
        this.syncUses(s, true);
        this.lastPhase = "";
        this.syncPhase(s);
    }

    private syncPhase(s: ProgramBarrelState): void {
        const phase = !this.remaining ? "ready" : s.recharge >= s.delay ? "recharge" : "delay";
        if (phase === this.lastPhase) return;
        this.lastPhase = phase;
        this.root.dataset.phase = phase;
        const text = t(phase === "ready" ? "ability.passiveReady" : phase === "delay" ? "hud.programDelay" : "hud.programRecharge");
        setText(this.phase, text);
        this.wait.setAttribute("aria-label", text);
    }

    public sync(s: ProgramBarrelState): void {
        const prev = this.sample;
        const same = prev && prev.weaponIndex === s.weaponIndex && prev.quality === s.quality && prev.manaMax === s.manaMax;
        this.sample = s;
        this.moving = true;
        this.manaError = same ? this.manaValue - s.mana : 0;
        // Delay and recharge run in parallel. The longer one determines readiness.
        const wait = Math.max(s.delay, s.recharge);
        const continuing = same && wait > 0 && prev.waitTotal === s.waitTotal && wait < this.waitFrames;
        this.waitError = continuing ? this.remaining - wait : 0;
        this.waitFrames = wait;
        if (!same) {
            this.remaining = wait;
            setStyle(this.mark, "--quality", ETCH_QUALITY_COLOR[s.quality]);
            setText(this.mark, String(s.weaponIndex + 1));
            setText(this.maximum, `/${s.manaMax}`);
            this.mana.setAttribute("aria-valuemax", String(s.manaMax));
            this.applyLocale();
        } else {
            this.syncUses(s);
        }
    }

    public advance(elapsedMs: number): boolean {
        if (!this.moving) return false;
        const s = this.sample!;
        const frames = elapsedMs * s.framesPerSecond / 1000;
        const correction = Math.max(0, 1 - elapsedMs / CORRECTION_MS);
        this.manaValue = Math.min(s.manaMax, s.mana + frames * s.manaRegen + this.manaError * correction);
        const mana = Math.round(this.manaValue);
        if (mana !== this.lastMana) {
            this.lastMana = mana;
            setText(this.current, String(mana));
            this.mana.setAttribute("aria-valuenow", String(mana));
        }
        this.manaFill.set(this.manaValue / s.manaMax);

        this.remaining = Math.max(0, this.waitFrames - frames + this.waitError * correction);
        const progress = s.waitTotal ? 1 - this.remaining / s.waitTotal : 1;
        this.waitFill.set(progress);
        const percent = Math.round(progress * 100);
        if (percent !== this.lastPercent) {
            this.lastPercent = percent;
            this.wait.setAttribute("aria-valuenow", String(percent));
        }
        this.syncPhase(s);
        this.moving = !!(correction && (this.manaError || this.waitError)) ||
            (s.framesPerSecond > 0 && (this.remaining > 0 || this.manaValue < s.manaMax));
        return this.moving;
    }
}

/** Mounted only while the local player has programmable barrels. */
export class ProgramHud {
    private readonly merit = el("span", "ah-program-merit ol-thin", { hidden: true });
    private readonly list = el("div", "ah-program-list", {}, [this.merit]);
    public readonly root = el("section", "ah-program", { "aria-label": t("hud.program") }, [this.list]);
    private readonly rows: BarrelRow[] = [];
    private state?: ProgramHudState;
    private moving = false;
    private readonly resize?: ResizeObserver;

    public constructor(onResize: () => void) {
        if (typeof ResizeObserver === "undefined") {
            this.root.classList.add("can-scroll");
            return;
        }
        this.resize = new ResizeObserver(() => {
            // Leave aiming and firing on the canvas unless there is actually something to scroll.
            toggleClass(this.root, "can-scroll", this.root.scrollHeight > this.root.clientHeight + 1);
            onResize();
        });
        this.resize.observe(this.root);
        this.resize.observe(this.list);
    }

    public remove(): void {
        this.resize?.disconnect();
        this.root.remove();
    }

    public applyLocale(): void {
        this.root.setAttribute("aria-label", t("hud.program"));
        for (const row of this.rows) row.applyLocale();
        if (this.state?.usesMerit) setText(this.merit, t("hud.programMerit", { merit: this.state.merit }));
    }

    public update(state: ProgramHudState, now: number): void {
        if (this.state !== state) {
            this.state = state;
            this.moving = true;
            setShown(this.merit, state.usesMerit);
            if (state.usesMerit) setText(this.merit, t("hud.programMerit", { merit: state.merit }));
            while (this.rows.length > state.barrels.length) this.rows.pop()!.root.remove();
            for (let i = 0; i < state.barrels.length; i++) {
                if (!this.rows[i]) {
                    const row = new BarrelRow();
                    this.rows.push(row);
                    this.list.append(row.root);
                }
                this.rows[i].sync(state.barrels[i]);
            }
        }
        if (!this.moving) return;
        const elapsed = Math.max(0, now - state.receivedAtMs);
        this.moving = false;
        for (const row of this.rows) if (row.advance(elapsed)) this.moving = true;
    }
}
