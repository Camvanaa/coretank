import { BIOMES, RARITIES, habitatsOf, type Rarity } from "../../../../shared/src";
import type { Account, BestiaryEntry } from "../../../../shared/src/account";
import { EXPEDITION, dropChance, mobHealth, pool, type BossKind, type Species, type Trait } from "../../../../shared/src/catalog/expedition";
import type { SquadZone } from "../../../../shared/src/squad";
import { formatCount, formatPercent, localizeText, t, type MessageKey } from "../../i18n";
import { drawMobPicture } from "../../render/mobPicture";
import { el, isTouch } from "../arena/dom";
import { createBarrelCell, createCountTag, paintRarity } from "../components/barrelCell";
import { drawWhenSeen } from "../components/pictures";
import { getUiRenderContext } from "../components/renderContext";
import { tipName, tipRarity, tipStat } from "./barrelTip";
import { Panel, type PanelHost } from "./frame";

const ZONE_BOSSES: Record<SquadZone, readonly BossKind[]> = {
    fields: ["guardian"],
    wastes: ["summoner"],
    ruins: ["defender"],
    citadel: ["fallenOverlord", "fallenBooster"],
    colosseum: ["champion"],
};
const TRAIT_COLORS: Record<Trait, string> = {
    hard: "#c9d3e0", extraHard: "#c9d3e0", heavy: "#c9d3e0",
    charge: "#ffab8c", barrage: "#ffcf6b", immuneFreeze: "#8ef2ff", immunePoison: "#a6f59a",
    swarm: "#ffa8ee", spawner: "#ffa8ee", segmented: "#a9b9ff", frontShield: "#8fe4ff", reflect: "#8fe4ff", cloaked: "#d0b4ff", rooted: "#c9d3e0",
};
/** A pool with more weapons than this shows one cell for any of them. */
const MAX_WEAPONS = 9;

interface Creature {
    readonly kind: Species;
    /** `null`: it comes to every zone. */
    readonly zone: SquadZone | null;
    readonly rarities: readonly [number, number];
    readonly boss: boolean;
}

/** By zone, as the game leads through them, and the Boss of a zone after its other mobs. The Courier of all zones is last. */
// Zone rarity limits cover ordinary spawns. The separate Super roll also applies to Couriers.
const CREATURES: readonly Creature[] = [...EXPEDITION.zones.flatMap(({ id: zone, mobs, rarities: [low] }): Creature[] => [
    ...mobs.map(({ id }) => ({ kind: id as Species, zone, rarities: [low, 7] as const, boss: false })),
    ...ZONE_BOSSES[zone].map((kind) => {
        const { rarity } = EXPEDITION.bosses[kind];
        return { kind, zone, rarities: [rarity, kind === "fallenBooster" ? rarity : 7] as const, boss: true };
    }),
]), {
    kind: "courier", zone: null, boss: false,
    rarities: [Math.min(...EXPEDITION.zones.map((z) => z.rarities[0])), 7],
}];

function fmtStat(n: number): string {
    return n < 10 ? String(Number(n.toFixed(1))) : formatCount(Math.round(n), true);
}

/** Every mob in every rarity (`J`): those the player has defeated, and the places that are still empty. */
/** Where a mob lives, one zone after the other, and the place where it is most common. */
function homes(kind: Species): string {
    const habitats = habitatsOf(kind);
    return [...new Set(habitats.map(({ zone }) => zone))].map((zone) => {
        const own = habitats.filter((h) => h.zone === zone), [{ place }] = own;
        const biomes = [...new Set(own.flatMap(({ biome }) => biome ?? []))].map((biome) => localizeText(BIOMES[biome])).join(t("book.comma"));
        const name = t(`mode.${zone}`);
        if (!biomes) return name;
        return `${name}${t("book.colon")}${place ? t("book.mostIn", { biomes, place: localizeText(place) }) : biomes}`;
    }).join(" · ");
}

export class BestiaryPanel extends Panel {
    private readonly wall = el("div", "pn-scroll pn-book");
    private entries = new Map<Species, BestiaryEntry>();
    private drawn: string | undefined;

    /** `zone`: the one the player is in, whose mobs then come into view. */
    public constructor(host: PanelHost, private readonly zone: SquadZone | null) {
        super("book", host, "book.title");
        this.body.append(this.wall);
        const placeAt = (target: Element) => target.closest(".pn-plate");
        this.describe(this.wall, placeAt, (place) => this.content(place), true);
        this.wall.addEventListener("click", ({ target }) => {
            const place = target instanceof Element ? placeAt(target) : null;
            const again = place !== null && this.tip.isPinned && this.tip.isAbout(place);
            this.tip.hide();
            if (!(place instanceof HTMLElement) || again) return;
            const killed = place.firstElementChild !== null;
            if (killed || isTouch()) this.tip.show(place, this.content(place), { over: true, pin: true });
        });
    }

    protected update({ bestiary = [] }: Account): void {
        const key = JSON.stringify(bestiary.map(({ kind, counts, drops }) => [kind, counts, !drops]));
        if (key === this.drawn) return;
        const first = this.drawn === undefined;
        this.drawn = key;
        this.entries = new Map(bestiary.map((entry) => [entry.kind, entry]));
        const { scrollTop } = this.wall;
        this.tip.hide();
        this.wall.replaceChildren(...CREATURES.map((creature, i) => this.row(creature, i > 0 && CREATURES[i - 1].zone !== creature.zone)));
        this.wall.scrollTop = scrollTop;
        if (first) this.showZone();
    }

    public override opened(): void {
        this.showZone();
    }

    private showZone(): void {
        const row = this.zone && this.wall.children[CREATURES.findIndex((c) => c.zone === this.zone)];
        if (row instanceof HTMLElement) this.wall.scrollTop = row.offsetTop - 6;
    }

    private row({ kind, rarities: [low, high] }: Creature, newZone: boolean): HTMLElement {
        const counts = this.entries.get(kind)?.counts ?? [];
        return el("div", `pn-rows pn-mob${newZone ? " is-new-zone" : ""}`, { "data-mob-kind": kind }, RARITIES.map(({ id: rarity }) => {
            const kills = counts[rarity] ?? 0;
            const place = el("div", "pn-plate", { "data-kind": kind, "data-at": rarity });
            if (!kills) {
                place.classList.toggle("is-never", rarity < low || rarity > high);
                return place;
            }
            const canvas = el("canvas", "ct-cell-canvas", { "aria-hidden": "true" });
            drawWhenSeen(canvas, (size) => drawMobPicture(canvas, kind, getUiRenderContext().palette, size));
            const cell = el("button", "ct-cell", { type: "button", "aria-label": `${this.name(kind)} ×${kills}` }, [canvas, createCountTag(kills)]);
            cell.addEventListener("mousedown", (e) => e.preventDefault());
            paintRarity(cell, rarity);
            place.append(cell);
            return place;
        }));
    }

    private name(kind: Species): string {
        return t(`mob.${kind}` as MessageKey);
    }

    private content(place: HTMLElement): HTMLElement[] {
        const kind = place.dataset.kind as Species;
        const rarity = Number(place.dataset.at) as Rarity;
        const { zone, boss, rarities: [low, high] } = CREATURES.find((c) => c.kind === kind)!;
        const entry = this.entries.get(kind);
        const kills = entry?.counts[rarity] ?? 0;
        if (!entry || !kills) {
            const never = rarity < low || rarity > high;
            return [...(entry ? [tipName(this.name(kind)), tipRarity(rarity)] : []), el("div", "pn-tip-none ol-thin", {}, [t(never && entry ? "book.never" : "book.unfound")])];
        }

        const spec = EXPEDITION.species[kind];
        const traits = spec.traits as readonly Trait[];
        const hardness = EXPEDITION.hardness[rarity] * (traits.includes("extraHard") ? EXPEDITION.extraHardMultiplier : Number(traits.includes("hard")));
        const zoneName = t(zone ? `mode.${zone}` : "book.everywhere");
        return [
            el("div", "pn-tip-kills ol-thin", {}, [`×${formatCount(kills)}`]),
            tipName(this.name(kind)),
            tipRarity(rarity),
            el("p", "pn-tip-text", {}, [t(`behavior.${kind}` as MessageKey)]),
            ...(rarity === 7 && kind in EXPEDITION.superSkills
                ? [el("p", "pn-tip-text", {}, [t(`superSkill.${kind}` as MessageKey)])] : []),
            el("div", "pn-tip-stats", {}, [
                tipStat(t("book.statHp"), fmtStat(mobHealth(kind, rarity)), "#8dff8a"),
                tipStat(t("book.statDmg"), fmtStat(spec.damage * EXPEDITION.damage[rarity]), "#ff9a9a"),
                ...(hardness ? [tipStat(t("book.statHardness"), fmtStat(hardness), "#c9d3e0")] : []),
                tipStat(t("book.statXp"), fmtStat(EXPEDITION.xp[rarity] * (pool(kind)?.rule.xpMultiplier ?? 1)), "#8fd8ff"),
            ]),
            ...traits.map((trait) => el("p", "pn-tip-text", { style: `color:${TRAIT_COLORS[trait]}` }, [t(`trait.${trait}` as MessageKey)])),
            tipStat(t("book.habitat"), boss ? t("book.bossArena", { zone: zoneName }) : homes(kind) || zoneName, "#ffe869"),
            this.drops(entry, rarity),
        ];
    }

    /** One row for each rarity that can drop, one small cell for each weapon, with the chance that a kill brings it. */
    private drops({ drops, total }: BestiaryEntry, mobRarity: Rarity): HTMLElement {
        if (!drops) return el("p", "pn-tip-text is-locked", {}, [t("book.locked", { count: Math.max(0, EXPEDITION.revealDropsAt - total) })]);
        const any = drops.weapons.length > MAX_WEAPONS;
        const rows = [...RARITIES].reverse().filter(({ id }) => dropChance(drops, mobRarity, id) > 0);
        return el("div", "pn-drops", {}, rows.map(({ id }) => {
            const chance = (kind?: typeof drops.weapons[number]) => {
                const percent = dropChance(drops, mobRarity, id, kind) * 100;
                // Under a full row of cells there is only room for one digit
                const shown = percent >= 10 ? Math.round(percent) : !any && drops.weapons.length > 5 ? Number(percent.toPrecision(1)) : percent;
                return el("span", "ol-thin", {}, [formatPercent(shown)]);
            };
            if (!any) {
                return el("div", "", {}, drops.weapons.map((kind) => el("div", "pn-drop", {}, [createBarrelCell({ kind, rarity: id }), chance(kind)])));
            }
            const cell = el("div", "ct-cell pn-any ol", { role: "img", "aria-label": t("book.anyBarrel") }, ["?"]);
            paintRarity(cell, id);
            return el("div", "pn-drop", {}, [cell, chance()]);
        }));
    }
}
