import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import type { MessageKey } from "../i18n";

export type ChatMode = "coop" | "colosseum" | "sandbox" | "spiral" | "lobby";

export type CommandArgKind =
    | "none"
    | "player"
    | "squadMember"
    | "code"
    | "whisper"
    | "message"
    | "optionalMessage";

export type ChatCommandId =
    | "squad-invite"
    | "squad-accept"
    | "squad-decline"
    | "squad-join"
    | "squad-leave"
    | "squad-kick"
    | "squad-code"
    | "whisper"
    | "reply"
    | "room"
    | "squad"
    | "world"
    | "help";

export interface ChatCommandDef {
    readonly id: ChatCommandId;
    readonly name: ChatCommandId;
    readonly aliases: readonly string[];
    readonly argKind: CommandArgKind;
    readonly argsKey?: MessageKey;
    readonly descKey: MessageKey;
    readonly usageKey: MessageKey;
}

export interface CommandContext {
    readonly mode: ChatMode;
    readonly inSquad: boolean;
}

export type PlayerCandidateGroup = "squad" | "recent" | "room" | "other";

export interface PlayerCandidate {
    readonly name: string;
    readonly group: PlayerCandidateGroup;
    readonly zone?: string;
}

export type CompletionItem =
    | { readonly kind: "command"; readonly def: ChatCommandDef }
    | { readonly kind: "player"; readonly candidate: PlayerCandidate };

export type CompletionContext =
    | { readonly mode: "none" }
    | { readonly mode: "command"; readonly query: string; readonly items: readonly CompletionItem[] }
    | {
        readonly mode: "player";
        readonly command: ChatCommandDef;
        readonly cmdToken: string;
        readonly argStart: number;
        readonly query: string;
        readonly items: readonly CompletionItem[];
    };

export const CHAT_COMMANDS: readonly ChatCommandDef[] = [
    {
        id: "squad-invite",
        name: "squad-invite",
        aliases: ["invite"],
        argKind: "player",
        argsKey: "chat.cmd.arg.name",
        descKey: "chat.cmd.desc.squadInvite",
        usageKey: "chat.cmd.usage.squadInvite",
    },
    {
        id: "squad-accept",
        name: "squad-accept",
        aliases: [],
        argKind: "none",
        descKey: "chat.cmd.desc.squadAccept",
        usageKey: "chat.cmd.usage.squadAccept",
    },
    {
        id: "squad-decline",
        name: "squad-decline",
        aliases: [],
        argKind: "none",
        descKey: "chat.cmd.desc.squadDecline",
        usageKey: "chat.cmd.usage.squadDecline",
    },
    {
        id: "squad-join",
        name: "squad-join",
        aliases: ["join"],
        argKind: "code",
        argsKey: "chat.cmd.arg.code",
        descKey: "chat.cmd.desc.squadJoin",
        usageKey: "chat.cmd.usage.squadJoin",
    },
    {
        id: "squad-leave",
        name: "squad-leave",
        aliases: [],
        argKind: "none",
        descKey: "chat.cmd.desc.squadLeave",
        usageKey: "chat.cmd.usage.squadLeave",
    },
    {
        id: "squad-kick",
        name: "squad-kick",
        aliases: [],
        argKind: "squadMember",
        argsKey: "chat.cmd.arg.name",
        descKey: "chat.cmd.desc.squadKick",
        usageKey: "chat.cmd.usage.squadKick",
    },
    {
        id: "squad-code",
        name: "squad-code",
        aliases: [],
        argKind: "none",
        descKey: "chat.cmd.desc.squadCode",
        usageKey: "chat.cmd.usage.squadCode",
    },
    {
        id: "whisper",
        name: "whisper",
        aliases: ["w", "msg"],
        argKind: "whisper",
        argsKey: "chat.cmd.arg.whisper",
        descKey: "chat.cmd.desc.whisper",
        usageKey: "chat.cmd.usage.whisper",
    },
    {
        id: "reply",
        name: "reply",
        aliases: ["r"],
        argKind: "message",
        argsKey: "chat.cmd.arg.message",
        descKey: "chat.cmd.desc.reply",
        usageKey: "chat.cmd.usage.reply",
    },
    {
        id: "room",
        name: "room",
        aliases: [],
        argKind: "optionalMessage",
        argsKey: "chat.cmd.arg.optMessage",
        descKey: "chat.cmd.desc.room",
        usageKey: "chat.cmd.usage.room",
    },
    {
        id: "squad",
        name: "squad",
        aliases: [],
        argKind: "optionalMessage",
        argsKey: "chat.cmd.arg.optMessage",
        descKey: "chat.cmd.desc.squad",
        usageKey: "chat.cmd.usage.squad",
    },
    {
        id: "world",
        name: "world",
        aliases: [],
        argKind: "optionalMessage",
        argsKey: "chat.cmd.arg.optMessage",
        descKey: "chat.cmd.desc.world",
        usageKey: "chat.cmd.usage.world",
    },
    {
        id: "help",
        name: "help",
        aliases: [],
        argKind: "none",
        descKey: "chat.cmd.desc.help",
        usageKey: "chat.cmd.usage.help",
    },
];

const COMMAND_LOOKUP = new Map<string, ChatCommandDef>();
for (const def of CHAT_COMMANDS) {
    COMMAND_LOOKUP.set(def.name, def);
    for (const alias of def.aliases) COMMAND_LOOKUP.set(alias, def);
}

const COOP_ZONE_SET: ReadonlySet<string> = new Set(EXPEDITION.enabled.filter(z => !EXPEDITION.solo.includes(z)));

export function findChatCommand(token: string): ChatCommandDef | undefined {
    return COMMAND_LOOKUP.get(token.toLowerCase());
}

export function isCommandAvailable(def: ChatCommandDef, ctx: CommandContext): boolean {
    if (def.id === "help") return true;
    switch (ctx.mode) {
        case "coop":
            return true;
        case "colosseum":
        case "sandbox":
            return def.id === "whisper" || def.id === "reply" || def.id === "room" || def.id === "world";
        case "spiral":
            if (def.id === "whisper" || def.id === "reply" || def.id === "room" || def.id === "world") return true;
            if (def.id === "squad" || def.id === "squad-code") return ctx.inSquad;
            return false;
        case "lobby":
            return def.id === "squad-join" || def.id === "squad-leave" || def.id === "squad-kick" || def.id === "squad-code";
    }
}

export function unavailableReasonKey(def: ChatCommandDef, ctx: CommandContext): MessageKey {
    if (ctx.mode === "colosseum") return "chat.cmd.err.noSquadColosseum";
    if (ctx.mode === "sandbox") return "chat.cmd.err.noSquadSandbox";
    if (ctx.mode === "spiral") {
        if ((def.id === "squad" || def.id === "squad-code") && !ctx.inSquad) return "chat.cmd.err.notInSquad";
        return "chat.cmd.err.noSquadSpiral";
    }
    if (ctx.mode === "lobby") return "chat.cmd.err.inGameOnly";
    return "chat.cmd.err.notAvailable";
}

export function availableCommands(ctx: CommandContext): ChatCommandDef[] {
    return CHAT_COMMANDS.filter((def) => isCommandAvailable(def, ctx));
}

/** Wraps player names that contain whitespace, quotes, or backslashes so `/whisper` parses unambiguously. */
export function formatNameArg(name: string): string {
    if (!/[\s"\\]/.test(name)) return name;
    return `"${name.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function parseLeadingQuoted(rest: string): { ok: true; value: string; after: string } | { ok: false; reason: "unclosed" } {
    let out = "";
    for (let i = 1; i < rest.length; i++) {
        const ch = rest[i];
        if (ch === "\\") {
            if (i + 1 >= rest.length) return { ok: false, reason: "unclosed" };
            out += rest[++i];
            continue;
        }
        if (ch === '"') {
            return { ok: true, value: out, after: rest.slice(i + 1) };
        }
        out += ch;
    }
    return { ok: false, reason: "unclosed" };
}

export function parseSingleNameArg(rest: string): { ok: true; name: string } | { ok: false; reason: "empty" | "unclosed" } {
    const trimmed = rest.trim();
    if (!trimmed) return { ok: false, reason: "empty" };
    if (trimmed.startsWith('"')) {
        const parsed = parseLeadingQuoted(trimmed);
        if (!parsed.ok) return parsed;
        if (parsed.after.trim().length > 0) return { ok: false, reason: "empty" };
        const name = parsed.value.trim();
        return name ? { ok: true, name } : { ok: false, reason: "empty" };
    }
    return { ok: true, name: trimmed };
}

export function parseWhisperArgs(
    rest: string,
    candidateNames: readonly string[],
): { ok: true; target: string; text: string } | { ok: false; reason: "usage" | "unclosed" } {
    const trimmed = rest.trimStart();
    if (!trimmed) return { ok: false, reason: "usage" };
    if (trimmed.startsWith('"')) {
        const parsed = parseLeadingQuoted(trimmed);
        if (!parsed.ok) return parsed;
        if (!parsed.after || !/^\s/.test(parsed.after)) return { ok: false, reason: "usage" };
        const target = parsed.value.trim();
        const text = parsed.after.trim();
        if (!target || !text) return { ok: false, reason: "usage" };
        return { ok: true, target, text };
    }
    // Support unquoted names containing spaces when they match a known player candidate followed by whitespace.
    const multiWord = candidateNames.filter((n) => /\s/.test(n)).sort((a, b) => b.length - a.length);
    const trimmedLower = trimmed.toLowerCase();
    for (const exact of [true, false]) {
        for (const name of multiWord) {
            const matched = exact ? trimmed.startsWith(name) : trimmedLower.startsWith(name.toLowerCase());
            if (!matched) continue;
            const after = trimmed.slice(name.length);
            if (!/^\s/.test(after)) continue;
            const text = after.trim();
            if (text) return { ok: true, target: name, text };
        }
    }
    const ws = trimmed.search(/\s/);
    if (ws === -1) return { ok: false, reason: "usage" };
    const target = trimmed.slice(0, ws);
    const text = trimmed.slice(ws).trim();
    if (!target || !text) return { ok: false, reason: "usage" };
    return { ok: true, target, text };
}

function groupOrder(argKind: CommandArgKind, group: PlayerCandidateGroup): number {
    if (argKind === "player") {
        // /squad-invite: same-zone players first, then recent whisper peers, then other co-op zones.
        if (group === "room") return 0;
        if (group === "recent") return 1;
        if (group === "other") return 2;
        return 3;
    }
    // /whisper & /squad-kick: squad teammates > recent whisper peers > same room > other zones.
    if (group === "squad") return 0;
    if (group === "recent") return 1;
    if (group === "room") return 2;
    return 3;
}

export function computeCompletions(
    value: string,
    ctx: CommandContext,
    candidates: readonly PlayerCandidate[],
): CompletionContext {
    if (!value.startsWith("/")) return { mode: "none" };
    const body = value.slice(1);
    const ws = body.search(/\s/);
    if (ws === -1) {
        const query = body.toLowerCase();
        const avail = availableCommands(ctx);
        const scored: { def: ChatCommandDef; rank: number; order: number }[] = [];
        avail.forEach((def, order) => {
            if (!query) {
                scored.push({ def, rank: 0, order });
                return;
            }
            if (def.name.startsWith(query)) {
                scored.push({ def, rank: 0, order });
            } else if (def.aliases.some((a) => a.startsWith(query))) {
                scored.push({ def, rank: 1, order });
            } else if (def.name.includes(query)) {
                scored.push({ def, rank: 2, order });
            } else if (def.aliases.some((a) => a.includes(query))) {
                scored.push({ def, rank: 3, order });
            }
        });
        scored.sort((a, b) => a.rank - b.rank || a.order - b.order);
        return {
            mode: "command",
            query,
            items: scored.map((s) => ({ kind: "command", def: s.def })),
        };
    }

    const cmdToken = body.slice(0, ws);
    const def = findChatCommand(cmdToken);
    if (!def || !isCommandAvailable(def, ctx)) return { mode: "none" };
    if (def.argKind !== "player" && def.argKind !== "squadMember" && def.argKind !== "whisper") {
        return { mode: "none" };
    }

    const afterCmd = value.slice(1 + ws);
    const leadWs = afterCmd.match(/^\s+/)?.[0].length ?? 0;
    const argStart = 1 + ws + leadWs;
    const rest = value.slice(argStart);

    const eligible = candidates.filter((c) => {
        if (!c.name) return false;
        if (def.argKind === "squadMember") return c.group === "squad";
        if (def.argKind === "player") {
            if (c.group === "squad") return false;
            if (c.group === "other" && c.zone && !COOP_ZONE_SET.has(c.zone)) return false;
            return true;
        }
        return true;
    });

    let query: string;
    if (rest.startsWith('"')) {
        let closed = false;
        let out = "";
        for (let i = 1; i < rest.length; i++) {
            const ch = rest[i];
            if (ch === "\\" && i + 1 < rest.length) {
                out += rest[++i];
                continue;
            }
            if (ch === '"') {
                closed = true;
                break;
            }
            out += ch;
        }
        if (closed) return { mode: "none" };
        query = out;
    } else if (def.argKind === "whisper") {
        if (/\s/.test(rest)) {
            const lower = rest.toLowerCase();
            const matchesSpaceName = eligible.some((c) => c.name.toLowerCase().startsWith(lower));
            if (!matchesSpaceName) return { mode: "none" };
        }
        query = rest;
    } else {
        query = rest;
    }

    const qLower = query.toLowerCase();
    const scored: { candidate: PlayerCandidate; matchRank: number; groupRank: number; order: number }[] = [];
    eligible.forEach((candidate, order) => {
        const gRank = groupOrder(def.argKind, candidate.group);
        if (!qLower) {
            scored.push({ candidate, matchRank: 0, groupRank: gRank, order });
            return;
        }
        const nLower = candidate.name.toLowerCase();
        if (nLower.startsWith(qLower)) {
            scored.push({ candidate, matchRank: 0, groupRank: gRank, order });
        } else if (nLower.includes(qLower)) {
            scored.push({ candidate, matchRank: 1, groupRank: gRank, order });
        }
    });
    scored.sort((a, b) => a.matchRank - b.matchRank || a.groupRank - b.groupRank || a.order - b.order);

    return {
        mode: "player",
        command: def,
        cmdToken,
        argStart,
        query,
        items: scored.map((s) => ({ kind: "player", candidate: s.candidate })),
    };
}

export function applyCompletion(
    value: string,
    comp: CompletionContext,
    index: number,
): { value: string; closePopup: boolean } | null {
    if (comp.mode === "none") return null;
    const item = comp.items[index];
    if (!item) return null;
    if (comp.mode === "command" && item.kind === "command") {
        if (item.def.argKind === "none") {
            return { value: `/${item.def.name}`, closePopup: true };
        }
        return { value: `/${item.def.name} `, closePopup: false };
    }
    if (comp.mode === "player" && item.kind === "player") {
        const prefix = value.slice(0, comp.argStart);
        const formatted = formatNameArg(item.candidate.name);
        const suffix = comp.command.argKind === "whisper" ? " " : "";
        return { value: `${prefix}${formatted}${suffix}`, closePopup: true };
    }
    return null;
}
