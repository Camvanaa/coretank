import { CORE_BY_ID, LEVELS, type LoadoutWeapon } from "../../../../shared/src";
import { account } from "../../account";
import { loadoutToPreviewBuild, type LoadoutStore } from "../../hangar/store";
import { formatValidationError, localizeText, t } from "../../i18n";
import { el, setShown, setStyle, setText, toggleClass } from "../arena/dom";
import { SILHOUETTES } from "../arena/icons";
import { TankCanvas } from "../arena/tankCanvas";
import { isReducedMotion } from "../components/alloyFly";
import { BarFill } from "../components/bar";
import { createBarrelCell } from "../components/barrelCell";
import { getUiRenderContext } from "../components/renderContext";
import { button, icon, setName } from "./parts";

/** More weapons than this show each kind once, with its number. */
const MAX_CELLS = 8;

/** The selected loadout: tank, level and barrels. Without a starter core, the way to one stands in its place. */
export class TankDeck {
    private readonly tank = new TankCanvas(getUiRenderContext().sprites);
    private readonly warning = icon(SILHOUETTES.warn, "hm-tank-warn");
    private readonly orb = el("div", "hm-tank-orb", {}, [el("div", "hm-tank-window", {}, [this.tank.el]), this.warning]);
    private readonly level = new BarFill(0, "#ffe44d");
    private readonly levelText = el("span", "hm-lv-text ol-thin");
    private readonly prev = button("hm-lv-nav", () => void this.loadouts.cycleSelected(-1), [icon(SILHOUETTES.chevLeft, "hm-nav-ico")]);
    private readonly next = button("hm-lv-nav", () => void this.loadouts.cycleSelected(1), [icon(SILHOUETTES.chevRight, "hm-nav-ico")]);
    private readonly barrels = el("div", "hm-barrels");
    private readonly deck = el("div", "hm-deck", {}, [
        el("div", "hm-deck-top", {}, [this.prev, this.orb, el("div", "hm-lv-bar", {}, [this.level.root, this.levelText]), this.next]),
        this.barrels,
    ]);
    private readonly starter: HTMLButtonElement;
    public readonly root: HTMLElement;

    private build = loadoutToPreviewBuild({ core: "tick", weapons: [] }, -900);
    /** Why the loadout cannot be deployed, or "". */
    public problem = "";
    private barrelKey = "";
    private drawn = false;

    public constructor(private readonly loadouts: LoadoutStore, openStarter: () => void) {
        this.starter = button("ab ab-green hm-starter starter-open", openStarter);
        this.root = el("div", "hm-tank", {}, [this.deck, this.starter]);
        loadouts.subscribe(() => this.refresh());
        this.refresh();
    }

    /** Only the sandbox can be played without a core of one's own. */
    public get needsStarter(): boolean {
        return this.loadouts.owned && !account?.started;
    }

    public get gear() {
        return this.problem ? null : this.loadouts.getSpawnLoadout();
    }

    public refresh(): void {
        const { loadouts } = this;
        const selected = loadouts.getSelectedLoadout();
        const unit = selected ? account?.cores.find((u) => u.id === selected.unit) : account?.cores[0];
        // Without any loadout, the core it would be made for
        const shown = selected ?? (loadouts.owned ? { core: unit?.core ?? "tick", weapons: [] } : loadouts.getSpawnLoadout());
        const { valid, errors } = loadouts.validate(loadouts.getSpawnLoadout(), selected?.unit);
        this.problem = loadouts.owned && !selected ? t("hangar.ownedRequired") : valid ? "" : formatValidationError(errors[0]);

        this.build = loadoutToPreviewBuild(shown, -900);
        this.drawn = false;
        this.orb.title = this.problem || selected?.name || "";
        setShown(this.warning, this.problem !== "");
        // Sandbox loadouts play at the highest level
        const level = loadouts.owned ? unit?.level ?? 1 : LEVELS.length;
        const max = LEVELS[level - 1].xp;
        this.level.set(max ? (unit?.xp ?? 0) / max : 1);
        setText(this.levelText, t("zone.xpLabel", { level, core: localizeText(CORE_BY_ID[shown.core].name) }));
        const choice = loadouts.getRecords().length > 1 ? "visible" : "hidden";
        setStyle(this.prev, "visibility", choice);
        setStyle(this.next, "visibility", choice);
        setName(this.prev, t("home.prevLoadout"));
        setName(this.next, t("home.nextLoadout"));
        setText(this.starter, t("home.starter"));
        this.drawBarrels(shown.weapons);
    }

    private drawBarrels(weapons: readonly LoadoutWeapon[]): void {
        const key = JSON.stringify([weapons.map((w) => [w.kind, w.rarity]), this.levelText.textContent]);
        if (key === this.barrelKey) return;
        this.barrelKey = key;
        const same = (a: LoadoutWeapon) => (b: LoadoutWeapon) => a.kind === b.kind && a.rarity === b.rarity;
        const group = weapons.length > MAX_CELLS;
        this.barrels.replaceChildren(
            ...weapons
                .filter((w, i) => !group || weapons.findIndex(same(w)) === i)
                .map((w) => {
                    const count = weapons.filter(same(w)).length;
                    const cell = createBarrelCell({ kind: w.kind, rarity: w.rarity, count: group ? count : 1, extraClass: "hm-barrel" });
                    cell.title = cell.getAttribute("aria-label")!;
                    return cell;
                })
        );
    }

    /** The tank turns only in the frames in which the page `moved` anyway. */
    public update(now: number, unit: number, dpr: number, moved: boolean): void {
        const { needsStarter } = this;
        toggleClass(this.root, "needs-starter", needsStarter);
        this.deck.inert = needsStarter;
        setShown(this.starter, needsStarter);
        if (needsStarter || (this.drawn && !moved)) return;
        this.drawn = true;
        const size = Math.max(44, Math.round(3.1 * unit));
        const angle = isReducedMotion() ? -Math.PI / 6 : now * 0.00075;
        this.tank.draw(this.build, getUiRenderContext().palette, size, dpr, 0.25 * (size / 54), angle, 0.5, true);
    }
}
