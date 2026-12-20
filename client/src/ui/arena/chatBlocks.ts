const KEY = "coretank:chat-blocks:v1";

function loadBlocks(): Set<string> {
    try {
        const names: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
        if (Array.isArray(names)) return new Set(names.filter(name => typeof name === "string"));
    } catch { /* Storage may be unavailable. */ }
    return new Set();
}

export const blockedNames = loadBlocks();

export function setBlocked(name: string, blocked: boolean): void {
    if (blocked) blockedNames.add(name);
    else blockedNames.delete(name);
    try { localStorage.setItem(KEY, JSON.stringify([...blockedNames])); } catch { /* Keep this page's changes. */ }
}
