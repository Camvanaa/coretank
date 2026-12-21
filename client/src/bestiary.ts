import { RARITIES, WEAPON_BY_ID, type BestiaryEntry } from "../../shared/src";
import { EXPEDITION, type Species } from "../../shared/src/catalog/expedition";
import { localizeText, t, type MessageKey } from "./i18n";
import { el } from "./ui/arena/dom";

const zones = ["guardian", "summoner", "defender", "fallenOverlord", "fallenBooster"] as const;

function portrait(kind: Species) {
    const canvas = el("canvas", "", { width: 88, height: 88, "aria-hidden": true });
    const ctx = canvas.getContext("2d")!;
    const { sides } = EXPEDITION.species[kind];
    ctx.translate(44, 44);
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#263746";
    ctx.fillStyle = sides === 5 ? "#768dfc" : sides === 4 || kind === "hive" ? "#ffe869" :
        kind === "frostCrystal" ? "#00b2e1" : sides === 3 ? "#f177dd" : "#999";
    ctx.beginPath();
    if (sides === 1) ctx.arc(0, 0, 29, 0, Math.PI * 2);
    else for (let i = 0; i < sides; i++) {
        const angle = (2 * i + 1) * Math.PI / sides;
        ctx.lineTo(34 * Math.cos(angle), 34 * Math.sin(angle));
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    if (kind === "mirror" || kind === "shieldBearer") {
        ctx.strokeStyle = "#61dfff";
        ctx.beginPath();
        ctx.arc(0, 0, 39, -Math.PI / 3, Math.PI / 3);
        ctx.stroke();
    }
    if (sides === 1 || kind in EXPEDITION.bosses) {
        const count = kind === "defender" ? 3 : kind === "fallenBooster" ? 5 :
            kind === "summoner" || kind === "fallenOverlord" ? 4 : 1;
        ctx.fillStyle = "#aaa";
        for (let i = 0; i < count; i++) {
            ctx.fillRect(14, -6, 24, 12);
            ctx.strokeRect(14, -6, 24, 12);
            ctx.rotate(2 * Math.PI / count);
        }
    }
    return canvas;
}

function odds(entry: BestiaryEntry, low: number, high: number) {
    const { weapons, rule } = entry.drops!;
    const panel = el("details", "book-odds", {}, [el("summary", "", {}, [t("book.drops")])]);
    const names = weapons.map(id => localizeText(WEAPON_BY_ID[id].name)).join(" · ");
    panel.append(el("p", "", {}, [t("book.pool", { names, count: weapons.length })]));
    if ("guaranteed" in rule) panel.append(el("p", "", {}, [t("book.guarantee", { count: rule.guaranteed })]));
    for (let i = low; i <= high; i++) {
        const chance = typeof rule.chance === "number" ? rule.chance : rule.chance[i];
        const rates = EXPEDITION.drops[i].flatMap((weight, r) => weight ? [`${localizeText(RARITIES[r].name)} ${weight}%`] : []);
        panel.append(el("p", "", {}, [t("book.roll", { name: localizeText(RARITIES[i].name), rolls: rule.rolls, chance, rates: rates.join(" · ") })]));
    }
    return panel;
}

function card(entry: BestiaryEntry | undefined, low: number, high: number) {
    if (!entry) return el("article", "book-unknown", {}, [t("book.unknown")]);
    const { kind, counts, total } = entry;
    const article = el("article", "book-entry", {}, [portrait(kind), el("h3", "ol", {}, [t(`mob.${kind}`), ` ×${total}`])]);
    const kills = el("div", "book-counts");
    for (const rarity of RARITIES) {
        if (!counts[rarity.id]) continue;
        const label = el("span", "", {}, [`${localizeText(rarity.name)} ×${counts[rarity.id]}`]);
        label.style.color = rarity.color;
        kills.append(label);
    }
    article.append(kills, el("p", "", {}, [t(`behavior.${kind}` as MessageKey)]));
    for (const trait of EXPEDITION.species[kind].traits) article.append(el("p", "book-trait", {}, [t(`trait.${trait}`)]));
    article.append(entry.drops ? odds(entry, low, high) : el("small", "", {}, [t("book.locked", { count: EXPEDITION.revealDropsAt - total })]));
    return article;
}

export function bestiaryButton(read: () => Promise<BestiaryEntry[]>) {
    const button = el("button", "ab ab-blue bestiary-open", {type: "button"}, [t("book.title")]);
    button.onclick = async () => {
        const close = el("button", "ab ab-gray bestiary-close", {type: "button"}, [t("inventory.close")]);
        const dialog = el("dialog", "inventory-dialog bestiary-dialog", {}, [el("header", "", {}, [t("book.title"), close])]);
        close.onclick = () => { dialog.close(); dialog.remove(); };
        dialog.onclose = () => dialog.remove();
        dialog.onkeydown = e => e.stopPropagation();
        dialog.onkeyup = e => e.stopPropagation();
        document.querySelector("#arena-hud")!.append(dialog);
        dialog.showModal();
        try {
            const records = await read();
            const entries = new Map(records.map(entry => [entry.kind, entry]));
            for (const [i, area] of EXPEDITION.zones.entries()) {
                const [low, high] = area.rarities;
                const list = el("div", "book-list");
                for (const mob of area.mobs) list.append(card(entries.get(mob.id as Species), low, high));
                for (const boss of i === 3 ? zones.slice(3) : [zones[i]]) {
                    list.append(card(entries.get(boss), high, boss === "fallenOverlord" ? 7 : high));
                }
                dialog.append(el("h2", "ol", {}, [t(`mode.${area.id}`)]), list);
            }
        } catch { dialog.append(t("account.unavailable")); }
    };
    return button;
}
