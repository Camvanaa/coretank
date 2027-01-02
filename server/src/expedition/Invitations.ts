import { randomBytes } from "node:crypto";
import type Client from "../Client";
import type { Fields } from "./Fields";
import Writer from "../Coder/Writer";
import { ClientBound } from "../Const/Enums";
import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import { SQUAD, type SquadInviteMessage, type SquadInviteOutcome, type SquadZone } from "../../../shared/src/squad";
import type {
    WorldSquadInviteCancelEvent,
    WorldSquadInviteEvent,
    WorldSquadInviteReplyEvent,
} from "../accounts/worldEvents";
import { clientChatName, sanitizeTargetName } from "../coretank/chat";

const REFUSED_MS = 60_000;

interface LocalInvitation {
    readonly kind: "local";
    id: number;
    from: Client;
    to: Client;
    /** The squad when he was invited, null when `from` had none. */
    code: string | null;
    members: number;
    until: number;
    byName?: true;
}

interface RemoteInvitation {
    readonly kind: "remote";
    id: number;
    inviteKey: string;
    fromAccount: string;
    fromName: string;
    fromZone: SquadZone;
    to: Client;
    code: string | null;
    members: number;
    until: number;
}

type Invitation = LocalInvitation | RemoteInvitation;

interface OutboundRemoteInvite {
    inviteKey: string;
    from: Client;
    toAccount: string;
    toName: string;
    toService: SquadZone;
    code: string | null;
    until: number;
}

/**
 * Squad invitations between players in co-op Expedition zones (docs/plan/12-expedition.md).
 * Same-zone invites stay in-process; cross-zone chat invites bridge over WorldEventBus (`super_events`).
 */
export class Invitations {
    private lastId = 0;
    private readonly open = new Set<Invitation>();
    private readonly outbound = new Set<OutboundRemoteInvite>();
    /** Until when nobody may ask again, by "account or squad code|account that declined". */
    private readonly refused = new Map<string, number>();

    constructor(private readonly zone: Fields, private readonly zoneId: SquadZone) {}

    private send(client: Client, message: SquadInviteMessage): void {
        if (client.ws && !client.terminated) {
            client.send(new Writer().u8(ClientBound.SquadInvite).stringNT(JSON.stringify(message)).write());
        }
    }

    private result(client: Client, other: Client | undefined, outcome: SquadInviteOutcome, byName?: true): void {
        this.send(client, {
            result: {
                name: other ? clientChatName(other) : "",
                outcome,
                ...(byName && { byName: true }),
            },
        });
    }

    private resultNamed(client: Client, name: string, outcome: SquadInviteOutcome, byName?: true): void {
        this.send(client, {
            result: {
                name,
                outcome,
                ...(byName && { byName: true }),
            },
        });
    }

    /** A player sees one invitation at a time, the oldest. */
    private show(to: Client): void {
        const next = [...this.open].find(i => i.to === to);
        if (!next) return this.send(to, { invite: null });
        const from = next.kind === "local" ? clientChatName(next.from) : next.fromName;
        this.send(to, {
            invite: {
                id: next.id,
                from,
                members: next.members,
                leftMs: Math.max(0, next.until - this.zone.clock()),
                ...(next.kind === "remote" && { zone: next.fromZone }),
            },
        });
    }

    private end(invitation: Invitation, outcome: SquadInviteOutcome): void {
        this.open.delete(invitation);
        if (invitation.kind === "local") {
            this.result(invitation.from, invitation.to, outcome, invitation.byName);
        } else {
            this.zone.publishSquadInviteReply({
                toService: invitation.fromZone,
                inviteKey: invitation.inviteKey,
                fromAccount: invitation.fromAccount,
                toAccount: invitation.to.accountId,
                toName: clientChatName(invitation.to),
                outcome,
            });
        }
        this.show(invitation.to);
    }

    private createLocalInvite(from: Client, to: Client, byName?: true): void {
        const squad = from.accounts!.squads.invitable(from.accountId, to.accountId);
        if (typeof squad === "string") return this.result(from, to, squad, byName);
        const { code, members } = squad, now = this.zone.clock();
        const mine = [...this.open].filter(i => i.to === to);
        const already = mine.some(i =>
            (i.kind === "local" ? i.from === from : i.fromAccount === from.accountId) ||
            (code !== null && i.code === code)
        );
        if (already || [from.accountId, code].some(by => (this.refused.get(`${by}|${to.accountId}`) ?? 0) > now)) {
            return this.result(from, to, "wait", byName);
        }
        this.open.add({ kind: "local", id: ++this.lastId, from, to, code, members, until: now + SQUAD.inviteMs, byName });
        this.result(from, to, "sent", byName);
        if (!mine.length) this.show(to);
    }

    public invite(from: Client, entity: number): void {
        if (!this.zone.visits.has(from) || this.zone.departing(from)) return;
        const to = [...this.zone.players].find(([, tank]) => tank.id === entity)?.[0];
        if (!to || to === from || this.zone.departing(to)) return this.result(from, undefined, "gone");
        this.createLocalInvite(from, to);
    }

    public inviteByName(from: Client, rawName: string): void {
        if (!this.zone.visits.has(from) || this.zone.departing(from)) return;
        const target = sanitizeTargetName(rawName);
        if (!target) return this.resultNamed(from, "", "missing", true);

        // 1. Search all connected players in this zone (not limited to viewport).
        const localMatches: Client[] = [];
        for (const candidate of this.zone.visits.keys()) {
            if (candidate === from || candidate.accountId === from.accountId) continue;
            if (candidate.terminated || this.zone.departing(candidate)) continue;
            if (clientChatName(candidate) === target) localMatches.push(candidate);
        }
        if (localMatches.length > 1) return this.resultNamed(from, target, "ambiguous", true);
        if (localMatches.length === 1) return this.createLocalInvite(from, localMatches[0], true);

        // 2. Search other online processes via `admissions`.
        let remoteMatches: { owner: string; name: string; service: string }[] = [];
        try {
            remoteMatches = from.accounts!.findOnlinePlayersByName(target, from.accountId);
        } catch {
            return this.resultNamed(from, target, "missing", true);
        }
        if (remoteMatches.length === 0) {
            const selfName = clientChatName(from);
            return this.resultNamed(from, target, target === selfName ? "self" : "missing", true);
        }
        if (remoteMatches.length > 1) return this.resultNamed(from, target, "ambiguous", true);

        const remote = remoteMatches[0];
        const remoteZone = EXPEDITION.enabled.find(z => z === remote.service && !EXPEDITION.solo.includes(z));
        // If remote.service === this.zoneId but target wasn't in visits, target is inside an isolated Spiral room.
        if (!remoteZone || remoteZone === this.zoneId) {
            return this.resultNamed(from, remote.name, "wrongMode", true);
        }

        const squad = from.accounts!.squads.invitable(from.accountId, remote.owner);
        if (typeof squad === "string") return this.resultNamed(from, remote.name, squad, true);
        const { code, members } = squad, now = this.zone.clock();
        const duplicateOutbound = [...this.outbound].some(o =>
            o.toAccount === remote.owner && (o.from === from || (code !== null && o.code === code))
        );
        if (duplicateOutbound || [from.accountId, code].some(by => (this.refused.get(`${by}|${remote.owner}`) ?? 0) > now)) {
            return this.resultNamed(from, remote.name, "wait", true);
        }
        const inviteKey = randomBytes(6).toString("hex");
        const until = now + SQUAD.inviteMs;
        const ok = this.zone.publishSquadInvite({
            toService: remoteZone,
            inviteKey,
            fromAccount: from.accountId,
            fromName: clientChatName(from),
            fromZone: this.zoneId,
            code,
            members,
            toAccount: remote.owner,
            toName: remote.name,
            until,
        });
        if (!ok) return this.resultNamed(from, remote.name, "gone", true);
        this.outbound.add({ inviteKey, from, toAccount: remote.owner, toName: remote.name, toService: remoteZone, code, until });
        this.resultNamed(from, remote.name, "sent", true);
    }

    public receiveRemoteInvite(event: WorldSquadInviteEvent, inSpiral: boolean): void {
        const reply = (outcome: SquadInviteOutcome) => this.zone.publishSquadInviteReply({
            toService: event.fromZone,
            inviteKey: event.inviteKey,
            fromAccount: event.fromAccount,
            toAccount: event.toAccount,
            toName: event.toName,
            outcome,
        });
        const to = this.zone.findClientByAccount(event.toAccount);
        if (!to || !this.zone.visits.has(to) || this.zone.departing(to)) {
            return reply(inSpiral ? "wrongMode" : "gone");
        }
        const now = this.zone.clock();
        if (event.until <= now) return reply("expired");
        const squad = to.accounts!.squads.invitable(event.fromAccount, to.accountId);
        if (typeof squad === "string") return reply(squad);
        const mine = [...this.open].filter(i => i.to === to);
        const already = mine.some(i =>
            (i.kind === "local" ? i.from.accountId === event.fromAccount : i.fromAccount === event.fromAccount) ||
            (event.code !== null && i.code === event.code)
        );
        if (already || [event.fromAccount, event.code].some(by => (this.refused.get(`${by}|${to.accountId}`) ?? 0) > now)) {
            return reply("wait");
        }
        this.open.add({
            kind: "remote",
            id: ++this.lastId,
            inviteKey: event.inviteKey,
            fromAccount: event.fromAccount,
            fromName: event.fromName,
            fromZone: event.fromZone,
            to,
            code: event.code,
            members: event.members,
            until: event.until,
        });
        if (!mine.length) this.show(to);
    }

    public receiveRemoteReply(event: WorldSquadInviteReplyEvent): void {
        let matched: OutboundRemoteInvite | undefined;
        for (const item of this.outbound) {
            if (item.inviteKey === event.inviteKey) {
                matched = item;
                this.outbound.delete(item);
                break;
            }
        }
        if (event.outcome === "declined") {
            const until = this.zone.clock() + REFUSED_MS;
            for (const by of [event.fromAccount, matched?.code ?? null]) {
                if (by) this.refused.set(`${by}|${event.toAccount}`, until);
            }
        }
        const from = matched?.from && !matched.from.terminated ? matched.from : this.zone.findClientByAccount(event.fromAccount);
        if (!from) return;
        this.resultNamed(from, event.toName, event.outcome, true);
        if (event.outcome === "accepted") this.zone.updateSquad(from);
    }

    public receiveRemoteCancel(event: WorldSquadInviteCancelEvent): void {
        for (const inv of [...this.open]) {
            if (inv.kind === "remote" && inv.inviteKey === event.inviteKey && inv.to.accountId === event.toAccount) {
                this.open.delete(inv);
                this.show(inv.to);
            }
        }
    }

    public answer(to: Client, id: number, accept: boolean): void {
        const invitation = [...this.open].find(i => i.id === id && i.to === to);
        if (!invitation) return;
        if (invitation.kind === "local") {
            const { from, code } = invitation;
            if (this.zone.departing(from) || this.zone.departing(to)) return this.end(invitation, "gone");
            if (!accept) {
                const until = this.zone.clock() + REFUSED_MS;
                for (const by of [from.accountId, code]) if (by) this.refused.set(`${by}|${to.accountId}`, until);
                return this.end(invitation, "declined");
            }
            const player = (client: Client) => ({ id: client.accountId, name: clientChatName(client) });
            const outcome = to.accounts!.squads.accept(player(from), player(to), this.zoneId);
            this.end(invitation, outcome);
            this.result(to, from, outcome);
            if (outcome !== "accepted") return;
            for (const other of [...this.open]) if (other.to === to) this.end(other, "inSquad");
            for (const client of [from, to]) this.zone.updateSquad(client);
            return;
        }
        if (this.zone.departing(to)) return this.end(invitation, "gone");
        if (!accept) {
            const until = this.zone.clock() + REFUSED_MS;
            for (const by of [invitation.fromAccount, invitation.code]) if (by) this.refused.set(`${by}|${to.accountId}`, until);
            return this.end(invitation, "declined");
        }
        let hostOnline: { owner: string; name: string; service: string } | undefined;
        try { hostOnline = to.accounts!.findOnlinePlayerByOwner(invitation.fromAccount); }
        catch { hostOnline = undefined; }
        if (!hostOnline || hostOnline.service !== invitation.fromZone) {
            this.end(invitation, "gone");
            this.resultNamed(to, invitation.fromName, "gone");
            return;
        }
        const outcome = to.accounts!.squads.accept(
            { id: invitation.fromAccount, name: invitation.fromName },
            { id: to.accountId, name: clientChatName(to) },
            invitation.fromZone,
            this.zoneId,
        );
        this.end(invitation, outcome);
        this.resultNamed(to, invitation.fromName, outcome);
        if (outcome !== "accepted") return;
        for (const other of [...this.open]) if (other.to === to) this.end(other, "inSquad");
        this.zone.updateSquad(to);
    }

    public expire(): void {
        const now = this.zone.clock();
        for (const invitation of [...this.open]) if (invitation.until <= now) this.end(invitation, "expired");
        // Give remote zone a brief grace window to deliver reply before expiring outbound tracker.
        for (const item of [...this.outbound]) {
            if (item.until + 3000 <= now) {
                this.outbound.delete(item);
                this.resultNamed(item.from, item.toName, "expired", true);
            }
        }
        for (const [key, until] of this.refused) if (until <= now) this.refused.delete(key);
    }

    public drop(client: Client): void {
        for (const invitation of [...this.open]) {
            if ((invitation.kind === "local" && invitation.from === client) || invitation.to === client) {
                this.end(invitation, "gone");
            }
        }
        for (const item of [...this.outbound]) {
            if (item.from === client) {
                this.outbound.delete(item);
                this.zone.publishSquadInviteCancel({
                    toService: item.toService,
                    inviteKey: item.inviteKey,
                    toAccount: item.toAccount,
                });
            }
        }
    }
}
