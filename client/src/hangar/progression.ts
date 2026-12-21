import { CORE_BY_ID, ECONOMY, LEVELS, type CoreUnit } from "../../../shared/src";
import { account, errorText, updateAccount } from "../account";
import { t, type MessageKey } from "../i18n";
import { el } from "../ui/arena/dom";
import { TALENTS, TALENT_NODES, type Talent } from "../../../shared/src";

export function nodesFor(stat: number, points: number, selected: string[], choose: (id: Talent) => void, paid = false) {
    return TALENT_NODES.filter(n => n.stat === stat && n.points <= points).map(node => {
        const previous = node.choices.find(id => selected.includes(id));
        const row = el("div", "talent-row", {}, [t(`stat.${stat}` as MessageKey) + ` · ${node.points}`]);
        for (const id of node.choices) {
            const active = previous === id;
            const price = previous && paid && !active ? ECONOMY.talentChange : 0;
            const button = el("button", `ab ${active ? "ab-green" : "ab-blue"}`, {
                "data-talent": id, "aria-pressed": String(active), type: "button",
            }, [t(`talent.${id}`, TALENTS[id]) + (price ? t("talent.fee", { price }) : "")]);
            button.disabled = paid && (active || price > account!.alloy);
            button.onclick = () => choose(id);
            row.append(button);
        }
        return row;
    });
}

export function progress(unit: CoreUnit) {
    const max = LEVELS[unit.level - 1].xp;
    const text = t("unit.progress", { level: unit.level, xp: max ? `${unit.xp}/${max}` : t("unit.max") });
    const bar = el("progress", "", { max: String(max || 1), value: String(max ? unit.xp : 1), "aria-label": text });
    return el("span", "unit-progress ol-thin", {}, [text, bar]);
}

export function progressFor(id?: string | null) {
    const unit = id && account?.cores.find(u => u.id === id);
    return unit ? [progress(unit)] : [];
}

export function progressionPanel(unit: CoreUnit, refresh: () => void) {
    const required = LEVELS[unit.level - 1].xp;
    const panel = el("div", "unit-upgrade", { title: unit.id }, [progress(unit),
        el("strong", "ol-thin", {}, [t("account.alloy", { amount: account!.alloy })])]);
    const error = el("p", "", { role: "alert" });
    async function submit(action: string, data: object) {
        panel.inert = true;
        try {
            await updateAccount(action, { unit: unit.id, ...data });
            refresh();
        } catch (e) { error.textContent = errorText(e); }
        finally { panel.inert = false; }
    }
    if (required) {
        const amount = el("input", "xp-amount", { type: "number", min: "1", value: "1", "aria-label": t("unit.amount") });
        const buy = el("button", "ab ab-green xp-buy", {}, [t("unit.exchange", { xp: ECONOMY.xpPerAlloy })]);
        const cost = Math.ceil((required - unit.xp) / ECONOMY.xpPerAlloy);
        const next = el("button", "ab ab-blue xp-next", {}, [t("unit.next", { cost })]);
        next.disabled = cost > account!.alloy;
        buy.onclick = () => void submit("upgrade", { alloy: Number(amount.value) });
        next.onclick = () => void submit("upgrade", { alloy: "next" });
        panel.append(amount, buy, next);
    }
    const confirm = el("div", "unit-allocation");
    panel.append(error, el("strong", "ol-thin", {}, [t("unit.unspent", { count: unit.unspent })]), confirm);
    unit.stats.forEach((value, stat) => {
        const cap = CORE_BY_ID[unit.core].statCaps[stat];
        const name = t(`stat.${stat}` as MessageKey);
        const add = el("button", "ab ab-green", { type: "button", "data-allocate": String(stat) }, ["+"]);
        add.disabled = unit.unspent < 1 || value >= cap;
        add.onclick = () => {
            const accept = el("button", "ab ab-red unit-confirm", {}, [t("unit.confirm")]);
            const cancel = el("button", "ab ab-gray", {}, [t("unit.cancel")]);
            accept.onclick = () => void submit("allocate", { stat, count: 1 });
            cancel.onclick = () => confirm.replaceChildren();
            confirm.replaceChildren(t("unit.permanent", { name }), accept, cancel);
            confirm.scrollIntoView({ block: "nearest" });
        };
        panel.append(el("div", "unit-stat", { "data-unit-stat": String(stat) }, [name, `${value}/${cap}`, add]));
        panel.append(...nodesFor(stat, value, unit.talents, effect => void submit("talent", { effect }), true));
    });
    return panel;
}
