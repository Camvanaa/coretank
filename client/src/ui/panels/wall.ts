import { RARITIES, WEAPONS, type Rarity, type WeaponId } from "../../../../shared/src";
import { localizeText } from "../../i18n";
import { el, toggleClass } from "../arena/dom";
import { createBarrelCell, setCellCount } from "../components/barrelCell";
import { releaseCellLabels } from "../components/cellLabel";

/** Until a press counts as held, then between its repeats: each one a little sooner than the last. */
const HOLD_MS = 420;
const REPEAT_MS = 170;
const REPEAT_MIN_MS = 28;
/** Names that are wider than their column, on a desktop screen and on a phone; the colour says the rest. */
const HEADS: Partial<Record<string, readonly [string, string]>> = {
    Common: ["Common", "Com."], Unusual: ["Unusual", "Unus."], Legendary: ["Legend.", "Leg."], Mythic: ["Mythic", "Myth."],
};

function headText(name: string): HTMLElement[] {
    const [long, short] = HEADS[name] ?? [name, name];
    return [el("span", "is-long", {}, [long]), el("span", "is-short", {}, [short])];
}

interface Place {
    readonly key: string;
    readonly kind: WeaponId;
    readonly rarity: Rarity;
    readonly plate: HTMLElement;
    cell: HTMLElement | null;
    count: number;
    idle: boolean;
}

export interface WallActions {
    /** A click, or with Shift for all of them. */
    press(kind: WeaponId, rarity: Rarity, all: boolean): void;
    /** A press that is held. True to go on with it, faster and faster. */
    hold(kind: WeaponId, rarity: Rarity): boolean;
    /** The name above a column. */
    column(rarity: Rarity): void;
}

/** One row for each non-case weapon type, one column for each rarity: what the account owns, and what it does not. */
export class BarrelWall {
    private readonly heads = RARITIES.map(({ id, name }) => el(
        "button",
        "pn-column ol-thin",
        { type: "button", "data-column": id, "aria-label": localizeText(name), style: `--rc:${RARITIES[id].color}` },
        headText(localizeText(name))
    ));
    private readonly places: readonly Place[];
    private readonly byPlate: Map<HTMLElement, Place>;
    private readonly byKey: Map<string, Place>;
    public readonly root: HTMLElement;
    private timer = 0;
    private wasHeld = false;

    public constructor(private readonly actions: WallActions) {
        const places: Place[] = [];
        const rows: HTMLElement[] = [];
        for (const { id: kind, exclusive } of WEAPONS) {
            if (exclusive === "case") continue;
            const rowPlates: HTMLElement[] = [];
            for (const { id: rarity } of RARITIES) {
                const plate = el("div", "pn-plate", { "data-kind": kind, "data-at": rarity });
                places.push({ key: `${kind}:${rarity}`, kind, rarity, plate, cell: null, count: 0, idle: false });
                rowPlates.push(plate);
            }
            rows.push(el("div", "pn-rows pn-wall-row", {}, rowPlates));
        }
        this.places = places;
        this.byPlate = new Map(places.map((place) => [place.plate, place]));
        this.byKey = new Map(places.map((place) => [place.key, place]));
        this.root = el("div", "pn-scroll pn-wall", {}, [
            el("div", "pn-columns", {}, this.heads),
            el("div", "pn-wall-rows", {}, rows),
        ]);
        this.heads.forEach((head, rarity) => {
            head.addEventListener("mousedown", (e) => e.preventDefault());
            head.addEventListener("click", () => actions.column(rarity as Rarity));
        });
        this.root.addEventListener("pointerdown", (e) => {
            this.release();
            this.wasHeld = false;
            const place = this.at(e.target);
            if (!place?.count || e.button !== 0 || e.shiftKey) return;
            let wait = REPEAT_MS;
            const next = () => {
                this.wasHeld = true;
                if (!place.count || !actions.hold(place.kind, place.rarity)) return;
                this.timer = window.setTimeout(next, wait);
                wait = Math.max(REPEAT_MIN_MS, wait * 0.86);
            };
            this.timer = window.setTimeout(next, HOLD_MS);
        });
        window.addEventListener("pointerup", this.release);
        window.addEventListener("pointercancel", this.release);
        this.root.addEventListener("pointerleave", this.release);
        this.root.addEventListener("contextmenu", (e) => e.preventDefault());
        this.root.addEventListener("click", (e) => {
            const place = this.at(e.target);
            // The click that ends a held press has done its work already
            if (place?.count && !this.wasHeld) actions.press(place.kind, place.rarity, e.shiftKey);
            this.wasHeld = false;
        });
    }

    private readonly release = (): void => window.clearTimeout(this.timer);

    public destroy(): void {
        this.release();
        window.removeEventListener("pointerup", this.release);
        window.removeEventListener("pointercancel", this.release);
    }

    private at(target: EventTarget | null): Place | undefined {
        const plate = target instanceof Element && target.closest<HTMLElement>(".pn-plate");
        return plate ? this.byPlate.get(plate) : undefined;
    }

    /** The names above the columns are buttons only while they do something. */
    public setColumns(names: readonly (string | null)[] | null): void {
        toggleClass(this.root, "has-column-buttons", names !== null);
        this.heads.forEach((head, i) => {
            const label = names?.[i] ?? null;
            head.disabled = label === null;
            head.title = label ?? "";
        });
    }

    private updatePlace(
        place: Place,
        count: (kind: WeaponId, rarity: Rarity) => number,
        isIdle: (count: number, rarity: Rarity) => boolean
    ): void {
        const { kind, rarity, plate } = place;
        const next = count(kind, rarity);
        if (next !== place.count) {
            place.count = next;
            if (!next) {
                if (place.cell) {
                    releaseCellLabels(place.cell);
                    place.cell.remove();
                }
                place.cell = null;
                place.idle = false;
            } else {
                if (!place.cell) {
                    place.cell = createBarrelCell({ kind, rarity, named: true, pressable: true });
                    place.idle = false;
                    plate.append(place.cell);
                }
                setCellCount(place.cell, next);
            }
        }
        if (place.cell) {
            const nextIdle = isIdle(next, rarity);
            if (nextIdle !== place.idle) {
                place.idle = nextIdle;
                toggleClass(place.cell, "is-idle", nextIdle);
            }
        }
    }

    /** `count` is what is left of a barrel in the wall. Grey: `isIdle` says it cannot be used for anything now. */
    public show(count: (kind: WeaponId, rarity: Rarity) => number, isIdle: (count: number, rarity: Rarity) => boolean): void {
        for (const place of this.places) {
            this.updatePlace(place, count, isIdle);
        }
    }

    /** Updates only the listed `kind:rarity` places, avoiding a full scan on incremental craft/absorb changes. */
    public showOnly(
        keys: Iterable<string>,
        count: (kind: WeaponId, rarity: Rarity) => number,
        isIdle: (count: number, rarity: Rarity) => boolean
    ): void {
        for (const key of keys) {
            const place = this.byKey.get(key);
            if (place) this.updatePlace(place, count, isIdle);
        }
    }
}
