import { CORES, CORE_BY_ID, craftRate, ECONOMY, RARITIES, WEAPONS, WEAPON_BY_ID, type Account, type CraftSummary } from "../../shared/src";
import { localizeText, t } from "./i18n";
import { el } from "./ui/arena/dom";

const tabs = { inventory: "inventory.title", craft: "inventory.craft", absorb: "inventory.absorb", shop: "inventory.shop" } as const;
type View = "starter" | keyof typeof tabs;
type Submit = (action: string, body: object) => Promise<{ account: Account; summary?: CraftSummary }>;

function button(label: string, name: string, click: () => void) {
    const element = el("button", `ab ab-blue ${name}`, { type: "button" }, [label]);
    element.onclick = click;
    return element;
}

export function inventoryActions(account: Account, submit: Submit, describe: (error: unknown) => string, live = false): HTMLElement[] {
    function open(view: View) {
        const dialog = el("dialog", "inventory-dialog");
        document.querySelector("#arena-hud")!.append(dialog);
        dialog.onclose = () => dialog.remove();
        dialog.onkeydown = e => e.stopPropagation();
        dialog.onkeyup = e => e.stopPropagation();
        const error = el("p", "inventory-error", { role: "alert" });
        const content = el("div", "inventory-content");
        const balance = el("strong", "ol");
        const close = button(t("inventory.close"), "inventory-close", () => {
            dialog.close();
            // The starter button was replaced. Focus can stay here until the queued
            // close event, swallowing lobby shortcuts in the meantime.
            dialog.remove();
        });
        dialog.append(el("header", "", {}, [balance, close]), error, content);

        async function act(action: string, body: object, next: View) {
            content.inert = true;
            error.textContent = "";
            try {
                const result = await submit(action, body);
                account = result.account;
                show(next, result.summary);
            } catch (err) {
                error.textContent = describe(err);
            } finally {
                content.inert = false;
            }
        }

        function show(next: View, summary?: CraftSummary) {
            error.textContent = "";
            balance.textContent = t("account.alloy", { amount: account.alloy });
            const cores = el("div", "inventory-grid");
            const barrels = el("div", "inventory-grid");
            content.replaceChildren();
            if (next === "starter") {
                content.append(el("h2", "ol", {}, [t("inventory.choose")]), el("p", "", {}, [
                    t("inventory.gift", { amount: ECONOMY.starterAlloy }),
                ]), cores);
                for (const core of CORES) {
                    const card = button(localizeText(core.name), "starter-card", () => act("starter", { core: core.id }, "inventory"));
                    card.dataset.starter = core.id;
                    card.title = localizeText(core.description);
                    cores.append(card);
                }
                return;
            }
            const nav = el("nav", "", {}, [el("h2", "ol", {}, [t(tabs[next])])]);
            for (const tab of Object.keys(tabs) as (keyof typeof tabs)[]) {
                if (tab !== next && !(live && tab === "shop")) nav.append(button(t(tabs[tab]), `open-${tab}`, () => show(tab)));
            }
            content.append(nav);
            if (next === "craft") {
                const { cost, minLoss, maxLoss, pity } = ECONOMY.craft;
                content.append(el("p", "", {}, [t("inventory.craftHelp", { cost, minLoss, maxLoss, pity })]));
                if (summary) content.append(el("p", "craft-summary", { role: "status" }, [t("inventory.result", { ...summary })]));
                content.append(el("section", "", {}, [barrels]));
                dialog.scrollTop = 0;
            } else if (next === "absorb") {
                content.append(el("p", "", {}, [t("inventory.absorbHelp")]), el("section", "", {}, [barrels]));
            } else content.append(el("div", "inventory-columns", {}, [
                    el("section", "", {}, [el("h3", "ol", {}, [t("inventory.cores")]), cores]),
                    el("section", "", {}, [el("h3", "ol", {}, [t("inventory.barrels")]), barrels]),
                ]));
            if (next === "shop") {
                for (const core of CORES) {
                    const count = account.cores.filter(u => u.core === core.id).length;
                    const full = count >= ECONOMY.maxUnits;
                    const price = full ? t("inventory.limit") : t("inventory.cost", { price: ECONOMY.corePrice });
                    const card = button(`${localizeText(core.name)} · ${price}`, "buy-core", () =>
                        act("buy", { type: "core", item: core.id }, "shop"));
                    card.dataset.buyCore = core.id;
                    card.disabled = full || account.alloy < ECONOMY.corePrice;
                    cores.append(card);
                }
                for (const weapon of WEAPONS) {
                    const label = `${localizeText(RARITIES[0].name)} ${localizeText(weapon.name)}`;
                    const card = button(`${label} · ${t("inventory.cost", { price: ECONOMY.barrelPrice })}`, "buy-barrel", () =>
                        act("buy", { type: "barrel", item: weapon.id }, "shop"));
                    card.dataset.buyBarrel = weapon.id;
                    card.disabled = account.alloy < ECONOMY.barrelPrice;
                    barrels.append(card);
                }
                return;
            }
            if (next === "inventory") for (const unit of account.cores) {
                const name = localizeText(CORE_BY_ID[unit.core].name);
                const card = el("div", "unit-card", { "data-unit": unit.core }, [
                    el("strong", "ol", {}, [t("inventory.unit", { name, level: unit.level })]),
                    button(t("inventory.dismantle"), "dismantle", () => {
                        content.replaceChildren(el("h2", "ol", {}, [t("inventory.confirm", { name })]),
                            button(t("inventory.cancel"), "cancel-dismantle", () => show("inventory")),
                            button(t("inventory.dismantle"), "confirm-dismantle", () => act("dismantle", { unit: unit.id }, "inventory")));
                    }),
                ]);
                if (live) card.querySelector(".dismantle")?.remove();
                cores.append(card);
            }
            if (!account.cores.length) cores.textContent = t("inventory.empty");
            for (const stack of account.barrels) {
                const rarity = RARITIES[stack.rarity];
                const { kind, count, pity } = stack;
                const target = RARITIES[stack.rarity + 1];
                if (next === "craft" && !target) continue;
                const name = `${localizeText(rarity.name)} ${localizeText(WEAPON_BY_ID[kind].name)}`;
                const row = el("div", "stack-card ol", { "data-stack": kind }, [`${name} ×${count}`]);
                row.style.borderLeftColor = rarity.color;
                if (next === "craft") {
                    const craft = (all: boolean) => act("craft", { kind, rarity: stack.rarity, all }, "craft");
                    const once = button(t("inventory.once"), "craft-once", () => craft(false));
                    const all = button(t("inventory.all"), "craft-all", () => craft(true));
                    once.disabled = all.disabled = count < ECONOMY.craft.cost;
                    row.append(el("span", "", {}, [t("inventory.chance", {
                        target: localizeText(target.name), rate: craftRate(stack.rarity, pity),
                    })]), once, all);
                } else if (next === "absorb") {
                    const price = ECONOMY.absorb[stack.rarity];
                    const quantity = el("input", "absorb-count", { type: "number", min: "1", max: String(count),
                        value: "1", "aria-label": t("inventory.quantity", { name }) });
                    const preview = button(t("inventory.absorb"), "absorb", () => {
                        const amount = Number(quantity.value);
                        const message = t("inventory.absorbConfirm", { name, count: amount, alloy: price * amount });
                        content.replaceChildren(el("h2", "absorb-preview ol", {}, [message]),
                            button(t("inventory.cancel"), "cancel-absorb", () => show("absorb")),
                            button(t("inventory.absorb"), "confirm-absorb", () =>
                                act("absorb", { kind, rarity: stack.rarity, count: amount }, "absorb")));
                    });
                    quantity.oninput = () => {
                        const amount = Number(quantity.value);
                        preview.disabled = !Number.isInteger(amount) || amount < 1 || amount > count;
                    };
                    row.append(el("span", "", {}, [t("inventory.perBarrel", { price })]), quantity, preview);
                }
                barrels.append(row);
            }
            if (!barrels.childElementCount) barrels.textContent = t("inventory.noBarrels");
        }
        show(view);
        dialog.showModal();
    }
    return account.started ? [button(t("inventory.title"), "inventory-open", () => open("inventory")),
        button(t("inventory.shop"), "shop-open", () => open("shop"))]
        : [button(t("inventory.choose"), "starter-open", () => open("starter"))];
}
