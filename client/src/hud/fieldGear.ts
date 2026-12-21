import { CORE_BY_ID, RARITIES, WEAPON_BY_ID, levelCap, loadoutFP, validateOwned,
    type BarrelStack, type LoadoutWeapon } from "../../../shared/src";
import { zoneMap } from "../../../shared/src/zoneMap";
import { checkpointRadius } from "../../../shared/src/expedition";
import { submit, errorText, updateAccount } from "../account";
import { inventoryActions, isInventoryOverlayOpen } from "../inventory";
import { t, localizeText, formatValidationError } from "../i18n";
import type { DiepNetClient } from "../net/client";
import { el } from "../ui/arena/dom";

export async function fieldGear(net: DiepNetClient, inventory: boolean) {
    const account = await updateAccount("read", {});
    const state = net.state.zone, player = net.state.getPlayer();
    if (!state || !player || document.querySelector("dialog[open]") || isInventoryOverlayOpen()) return;
    if (inventory) {
        inventoryActions(account, async (action, body) => {
            const result = await submit(action, body);
            net.refreshGear();
            return result;
        }, errorText, true)[0].click();
        return;
    }
    const here = zoneMap(net.state.serverGamemode).checkpoints.some(c => Math.hypot(player.x-c.x, player.y-c.y) <= checkpointRadius);
    const dialog = el("dialog", "inventory-dialog field-gear");
    document.querySelector("#arena-hud")!.append(dialog);
    dialog.onclose = () => dialog.remove();
    dialog.onkeydown = e => {
        e.stopPropagation();
        if (/^[1-9]$/.test(e.key)) dialog.querySelector<HTMLButtonElement>(`[data-switch="${e.key}"]`)?.click();
    };
    const close = el("button", "ab ab-gray", {}, [t("inventory.close")]);
    close.onclick = () => dialog.close();
    dialog.append(el("header", "", {}, [t("gear.title"), close]));
    for (const [i, item] of account.loadouts.entries()) {
        const button = el("button", "ab ab-blue", { "data-switch": String(i+1) }, [`${i+1} · ${item.name}`]);
        button.disabled = !!item.errors.length || (!here && item.unit !== state.unit.id);
        button.onclick = () => { net.sendSetLoadout(item.id); dialog.close(); };
        dialog.append(button);
    }
    const current = account.loadouts.find(l => l.id === state.loadout && l.unit === state.unit.id);
    if (current) {
        const error = el("p", "inventory-error", {role:"alert"});
        const mounts = el("div", "inventory-grid");
        const stacks = el("div", "inventory-grid");
        const budget = `${loadoutFP(current.weapons)}/${levelCap(CORE_BY_ID[current.core].fpCap, state.unit.level)}`;
        dialog.append(el("p", "", {}, [t("gear.help", { budget })]), error, mounts, stacks);
        let selected: BarrelStack | undefined;
        const change = async (angle: number) => {
            const weapons = current.weapons.filter(w => (w.mount ?? -1) !== angle);
            if (selected) {
                const { kind, rarity } = selected;
                const weapon: LoadoutWeapon = { kind, rarity };
                if (kind !== "spikes") {
                    if (angle < 0) return;
                    weapon.mount = angle;
                    if (kind !== "autoturret") weapon.aim = angle;
                }
                weapons.push(weapon);
            }
            const draft = { ...current, weapons };
            const validation = validateOwned(draft, account);
            if (!validation.valid) { error.textContent = formatValidationError(validation.errors[0]); return; }
            dialog.inert = true;
            try {
                await updateAccount("save-loadout", draft);
                net.sendSetLoadout(current.id);
                dialog.close();
                await fieldGear(net, false);
            } catch (e) { error.textContent = errorText(e); }
            finally { dialog.inert = false; }
        };
        const angles = new Set([...Array.from({length:12}, (_,i) => i*30), ...current.weapons.map(w=>w.mount ?? -1)]);
        for (const angle of angles) {
            const w = current.weapons.find(w => (w.mount ?? -1) === angle);
            const label = w ? localizeText(WEAPON_BY_ID[w.kind].name) : "+";
            const button = el("button", "ab ab-gray", { "data-mount":String(angle) }, [`${angle < 0 ? "" : angle + "°"} ${label}`]);
            button.onclick = () => void change(angle);
            mounts.append(button);
        }
        for (const stack of account.barrels) {
            const rarity = RARITIES[stack.rarity];
            const label = `${localizeText(rarity.name)} ${localizeText(WEAPON_BY_ID[stack.kind].name)} ×${stack.count}`;
            const button = el("button", "ab ab-blue", { "data-drag": stack.kind }, [label]);
            button.onpointerdown = start => {
                if (start.button || !start.isPrimary) return;
                button.setPointerCapture(start.pointerId);
                button.onpointermove = e => {
                    button.style.transform = `translate(${e.clientX-start.clientX}px,${e.clientY-start.clientY}px)`;
                    button.style.zIndex = "1";
                };
                const reset = () => {
                    button.style.transform = button.style.zIndex = "";
                    button.onpointermove = button.onpointerup = null;
                };
                button.onpointercancel = reset;
                button.onpointerup = e => {
                    reset();
                    const target = document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>("[data-mount]");
                    if (!target || !dialog.contains(target)) return;
                    selected = stack;
                    void change(Number(target.dataset.mount));
                };
            };
            button.onclick = () => {
                selected = selected === stack ? undefined : stack;
                for (const card of stacks.children) card.setAttribute("aria-pressed", String(!!selected && card === button));
            };
            stacks.append(button);
        }
    }
    dialog.showModal();
}
