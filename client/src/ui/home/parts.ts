import { el, noFocus } from "../arena/dom";

export function button(className: string, run: () => void, children: (Node | string)[] = []): HTMLButtonElement {
    const node = el("button", className, { type: "button" }, children);
    noFocus(node);
    node.addEventListener("click", run);
    return node;
}

export function icon(svg: string, className: string): HTMLElement {
    const node = el("span", className);
    node.innerHTML = svg;
    return node;
}

/** What a button without words is called. */
export function setName(node: HTMLElement, name: string): void {
    if (node.title === name) return;
    node.title = name;
    node.setAttribute("aria-label", name);
}

export function setPlaceholder(node: HTMLInputElement, text: string): void {
    if (node.placeholder === text) return;
    node.placeholder = text;
    node.setAttribute("aria-label", text);
}
