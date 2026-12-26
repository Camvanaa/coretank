import type Client from "../Client";
import type { Fields } from "./Fields";
import Writer from "../Coder/Writer";
import { ClientBound } from "../Const/Enums";
import { SQUAD, type SquadInviteMessage, type SquadInviteOutcome, type SquadZone } from "../../../shared/src/squad";

const REFUSED_MS = 60_000;

interface Invitation {
    id: number;
    from: Client;
    to: Client;
    /** The squad when he was invited, null when `from` had none. */
    code: string | null;
    members: number;
    until: number;
}

/**
 * Squad invitations between the players of a zone (docs/plan/12-expedition.md). They live in the zone process only: both
 * players are connected to it, and an invitation ends when one of them goes.
 */
export class Invitations {
    private lastId = 0;
    private readonly open = new Set<Invitation>();
    /** Until when nobody may ask again, by "account or squad code|account that declined". */
    private readonly refused = new Map<string, number>();

    constructor(private readonly zone: Fields, private readonly zoneId: SquadZone) {}

    private send(client: Client, message: SquadInviteMessage): void {
        if (client.ws) client.send(new Writer().u8(ClientBound.SquadInvite).stringNT(JSON.stringify(message)).write());
    }

    private result(client: Client, other: Client | undefined, outcome: SquadInviteOutcome): void {
        this.send(client, { result: { name: other?.lastSpawnName ?? "", outcome } });
    }

    /** A player sees one invitation at a time, the oldest. */
    private show(to: Client): void {
        const next = [...this.open].find(i => i.to === to);
        this.send(to, { invite: next ? { id: next.id, from: next.from.lastSpawnName, members: next.members,
            leftMs: Math.max(0, next.until - this.zone.clock()) } : null });
    }

    private end(invitation: Invitation, outcome: SquadInviteOutcome): void {
        this.open.delete(invitation);
        this.result(invitation.from, invitation.to, outcome);
        this.show(invitation.to);
    }

    public invite(from: Client, entity: number): void {
        if (!this.zone.visits.has(from) || this.zone.departing(from)) return;
        const to = [...this.zone.players].find(([, tank]) => tank.id === entity)?.[0];
        if (!to || to === from || this.zone.departing(to)) return this.result(from, undefined, "gone");
        const squad = from.accounts!.squads.invitable(from.accountId, to.accountId);
        if (typeof squad === "string") return this.result(from, to, squad);
        const { code, members } = squad, now = this.zone.clock();
        const mine = [...this.open].filter(i => i.to === to);
        if (mine.some(i => i.from === from || (code !== null && i.code === code)) ||
            [from.accountId, code].some(by => (this.refused.get(`${by}|${to.accountId}`) ?? 0) > now)) {
            return this.result(from, to, "wait");
        }
        this.open.add({ id: ++this.lastId, from, to, code, members, until: now + SQUAD.inviteMs });
        this.result(from, to, "sent");
        if (!mine.length) this.show(to);
    }

    public answer(to: Client, id: number, accept: boolean): void {
        const invitation = [...this.open].find(i => i.id === id && i.to === to);
        if (!invitation) return;
        const { from, code } = invitation;
        if (this.zone.departing(from) || this.zone.departing(to)) return this.end(invitation, "gone");
        if (!accept) {
            const until = this.zone.clock() + REFUSED_MS;
            for (const by of [from.accountId, code]) if (by) this.refused.set(`${by}|${to.accountId}`, until);
            return this.end(invitation, "declined");
        }
        const player = (client: Client) => ({ id: client.accountId, name: client.lastSpawnName });
        const outcome = to.accounts!.squads.accept(player(from), player(to), this.zoneId);
        this.end(invitation, outcome);
        if (outcome !== "accepted") return this.result(to, from, outcome);
        for (const other of [...this.open]) if (other.to === to) this.end(other, "inSquad");
        for (const client of [from, to]) this.zone.updateSquad(client);
    }

    public expire(): void {
        const now = this.zone.clock();
        for (const invitation of [...this.open]) if (invitation.until <= now) this.end(invitation, "expired");
        for (const [key, until] of this.refused) if (until <= now) this.refused.delete(key);
    }

    public drop(client: Client): void {
        for (const invitation of [...this.open]) if (invitation.from === client || invitation.to === client) this.end(invitation, "gone");
    }
}
