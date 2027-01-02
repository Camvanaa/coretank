import { randomBytes } from "node:crypto";
import { pickCount, startWaves } from "../../../shared/src/catalog/spiral";
import type { SpiralState } from "../../../shared/src/spiral";
import { combatLevel, powerRating } from "../../../shared/src";
import type Client from "../Client";
import GameServer from "../Game";
import type { AccountStore } from "../accounts/store";
import type { Fields, SpiralDockHost } from "./Fields";
import {
    SpiralArena,
    encodeSpiralPacket,
    parseSpiralAction,
    validStartWaves,
    type SpiralLockedMember,
    type SpiralRulesAdapter,
    type SpiralTimings,
} from "./SpiralArena";
import { applyPicks, offer, planWave, tickPicks } from "./SpiralRules";

export const SPIRAL_MAX_ROOMS = 16;
export const SPIRAL_ENTITY_CAPACITY = 8192;
export const SPIRAL_READY_TIMEOUT_MS = 20_000;

export const defaultSpiralRules: SpiralRulesAdapter = {
    startWaves: (best) => startWaves(best),
    pickCount: (cleared) => pickCount(cleared),
    planWave: (wave, players) => planWave(wave, players),
    offer: (picks, random) => offer(picks, random),
    applyPicks: (tank, picks) => applyPicks(tank, picks),
    tickPicks: (tank, tick) => tickPicks(tank, tick),
};

export interface SpiralManagerOptions {
    readonly rules?: SpiralRulesAdapter;
    readonly clock?: () => number;
    readonly random?: () => number;
    readonly maxRooms?: number;
    readonly readyTimeoutMs?: number;
    readonly timings?: SpiralTimings;
    /** Disable GameServer tick intervals on created Spiral rooms (for deterministic headless unit tests). */
    readonly headless?: boolean;
}

interface ProposalMember {
    readonly accountId: string;
    readonly client: Client;
    readonly name: string;
    readonly best: number;
    readonly unlocked: boolean;
    ready: boolean;
    locked: SpiralLockedMember;
}

interface SpiralProposal {
    readonly id: string;
    readonly squadCode: string | null;
    readonly leaderId: string;
    readonly wave: number;
    maxStart: number;
    readonly expiresAt: number;
    readonly members: ProposalMember[];
}

interface ActiveSpiralRoom {
    readonly runId: string;
    readonly game: GameServer;
    readonly arena: SpiralArena;
    readonly accounts: Set<string>;
}

interface DockRosterEntry {
    readonly accountId: string;
    readonly name: string;
    readonly client: Client | undefined;
    readonly presentAndAlive: boolean;
}

/**
 * Coordinates Deep Spiral dock inspection, squad ready-checks, admission locking,
 * account-to-room routing on the Fields endpoint, capacity limits, and orphan room cleanup.
 */
export class SpiralManager implements SpiralDockHost {
    private readonly rules: SpiralRulesAdapter;
    private readonly clock: () => number;
    private readonly random: () => number;
    private readonly maxRooms: number;
    private readonly readyTimeoutMs: number;
    private readonly timings?: SpiralTimings;
    private readonly headless: boolean;

    private readonly proposals = new Set<SpiralProposal>();
    private readonly accountToProposal = new Map<string, SpiralProposal>();
    private readonly rooms = new Set<ActiveSpiralRoom>();
    private readonly accountToRoom = new Map<string, ActiveSpiralRoom>();
    private readonly redirectingClients = new Map<string, Client>();
    private nextProposalId = 1;

    constructor(
        private readonly fieldsGame: GameServer,
        private readonly accounts: AccountStore,
        options: SpiralManagerOptions = {}
    ) {
        this.rules = options.rules ?? defaultSpiralRules;
        this.clock = options.clock ?? Date.now;
        this.random = options.random ?? Math.random;
        this.maxRooms = options.maxRooms ?? SPIRAL_MAX_ROOMS;
        this.readyTimeoutMs = options.readyTimeoutMs ?? SPIRAL_READY_TIMEOUT_MS;
        this.timings = options.timings;
        this.headless = Boolean(options.headless);
    }

    private get fields(): Fields {
        return this.fieldsGame.arena as Fields;
    }

    public get activeRoomCount(): number {
        return this.rooms.size;
    }

    public get activeProposalCount(): number {
        return this.proposals.size;
    }

    public get playerCount(): number {
        let total = 0;
        for (const room of this.rooms) total += room.game.clients.size;
        return total;
    }

    /** Returns the active Spiral room reserved for `accountId`, or `null` to route into normal Fields. */
    public routeAccount(accountId: string): GameServer | null {
        const active = this.accountToRoom.get(accountId);
        if (!active) return null;
        if (!active.game.running || active.arena.isClosed() || !active.arena.canRouteAccount(accountId)) {
            this.accountToRoom.delete(accountId);
            active.accounts.delete(accountId);
            return null;
        }
        this.redirectingClients.delete(accountId);
        return active.game;
    }

    /** Exposed for inspection and tests: active Spiral room currently holding `accountId`. */
    public getRoomForAccount(accountId: string): { game: GameServer; arena: SpiralArena } | null {
        const active = this.accountToRoom.get(accountId);
        if (!active || !active.game.running || active.arena.isClosed()) return null;
        return { game: active.game, arena: active.arena };
    }

    public handleAction(client: Client, payload: string): void {
        if (
            client.terminated ||
            !client.ws ||
            !client.accountId ||
            !this.fields.visits.has(client) ||
            this.fields.departing(client)
        ) return;
        const action = parseSpiralAction(payload);
        if (!action) return;

        switch (action.action) {
            case "inspect":
                this.handleInspect(client);
                return;
            case "start":
                this.handleStart(client, action.wave);
                return;
            case "ready":
                this.handleReady(client);
                return;
            case "cancel":
            case "leave":
                this.handleCancel(client);
                return;
            default:
                return;
        }
    }

    public onClientDisconnected(client: Client): void {
        if (!client.accountId) return;
        if (this.redirectingClients.get(client.accountId) === client) {
            this.redirectingClients.delete(client.accountId);
        }
        const proposal = this.accountToProposal.get(client.accountId);
        if (proposal) this.cancelProposal(proposal, "cancelled");
    }

    public onPlayerDied(client: Client): void {
        if (!client.accountId) return;
        const proposal = this.accountToProposal.get(client.accountId);
        if (proposal) this.cancelProposal(proposal, "cancelled");
    }

    public tick(): void {
        this.checkProposals(this.clock());
    }

    /** Sweeps expired proposals and all active/empty Spiral rooms on wall-clock deadlines. */
    public sweep(now = this.clock()): void {
        this.checkProposals(now);
        for (const room of [...this.rooms]) {
            room.arena.sweep(now);
        }
    }

    public shutdownAll(): void {
        for (const proposal of [...this.proposals]) {
            this.removeProposal(proposal);
        }
        for (const room of [...this.rooms]) {
            room.arena.closeRoom();
        }
        this.rooms.clear();
        this.accountToRoom.clear();
        this.redirectingClients.clear();
    }

    private resolveParty(client: Client): { squadCode: string | null; leaderId: string; roster: DockRosterEntry[] } {
        try {
            this.fields.updateSquad(client);
        } catch {
            // Keep existing squad view if refresh fails transiently.
        }
        let squad: ReturnType<AccountStore["squads"]["members"]>;
        try {
            squad = this.accounts.squads.members(client.accountId);
        } catch {
            squad = undefined;
        }
        if (!squad || squad.members.length <= 1) {
            const tank = this.fields.activeTank(client);
            const name = tank?.nameData.values.name || client.lastSpawnName || "";
            return {
                squadCode: null,
                leaderId: client.accountId,
                roster: [{
                    accountId: client.accountId,
                    name,
                    client,
                    presentAndAlive: !!tank && !this.fields.departing(client),
                }],
            };
        }
        const leaderId = squad.members[0].id;
        const roster: DockRosterEntry[] = squad.members.map(m => {
            const peer = m.id === client.accountId ? client : this.fields.findClientByAccount(m.id);
            const tank = peer ? this.fields.activeTank(peer) : undefined;
            const presentAndAlive = !!peer && !!tank && !this.fields.departing(peer);
            return {
                accountId: m.id,
                name: tank?.nameData.values.name || m.name || peer?.lastSpawnName || "",
                client: peer,
                presentAndAlive,
            };
        });
        return { squadCode: squad.code, leaderId, roster };
    }

    private readProfiles(ids: readonly string[]): Map<string, { unlocked: boolean; best: number }> {
        try {
            return this.accounts.spiralProfiles(ids);
        } catch {
            return new Map(ids.map(id => [id, { unlocked: false, best: 0 }]));
        }
    }

    private snapshotLockedMember(entry: DockRosterEntry, profile: { best: number }): SpiralLockedMember | null {
        const client = entry.client;
        if (!client || client.terminated) return null;
        const visit = this.fields.visits.get(client);
        const tank = this.fields.activeTank(client);
        if (!visit || !tank || !tank.loadout) return null;
        try {
            const resolved = this.accounts.resolveLoadout(entry.accountId, visit.loadout, {
                loadout: visit.loadout,
                unit: visit.unit.id,
                weapons: tank.loadout.weapons,
                talents: tank.loadout.talents,
            });
            if (!resolved || !("build" in resolved) || !resolved.build) return null;
            const { build } = resolved;
            const account = this.accounts.authenticatedSnapshot(entry.accountId);
            const unit = account.cores.find(u => u.id === build.unitId);
            if (!unit) return null;
            return {
                accountId: entry.accountId,
                name: tank.nameData.values.name || entry.name,
                best: profile.best,
                loadoutId: build.ownedId,
                loadoutName: build.name,
                unitId: unit.id,
                core: unit.core,
                weapons: build.weapons.map(w => ({ ...w })),
                talents: [...build.talents],
                level: combatLevel(unit.level),
                power: powerRating(unit.level, build.weapons),
            };
        } catch {
            return null;
        }
    }

    private sendDockState(client: Client, explicitReason?: SpiralState["reason"]): void {
        if (client.terminated || !client.ws) return;
        const party = this.resolveParty(client);
        const ids = party.roster.map(r => r.accountId);
        const profiles = this.readProfiles(ids);
        const selfProfile = profiles.get(client.accountId) ?? { unlocked: false, best: 0 };
        const minBest = Math.min(...ids.map(id => profiles.get(id)?.best ?? 0));
        const allowed = validStartWaves(this.rules, minBest);
        const maxStart = allowed[allowed.length - 1] ?? 1;

        let reason = explicitReason;
        if (!reason) {
            if (ids.some(id => !(profiles.get(id)?.unlocked))) {
                reason = "locked";
            } else if (ids.some(id => this.accountToRoom.has(id) || this.accountToProposal.has(id))) {
                reason = "busy";
            } else if (party.roster.length > 4 || party.roster.some(r => !r.presentAndAlive)) {
                reason = "party";
            } else if (party.roster.some(r => {
                const t = r.client ? this.fields.activeTank(r.client) : undefined;
                return !t || this.fields.isInCombat(t);
            })) {
                reason = "combat";
            } else if (this.rooms.size >= this.maxRooms) {
                reason = "full";
            }
        }

        const state: SpiralState = {
            phase: "dock",
            best: selfProfile.best,
            maxStart,
            wave: 1,
            leader: party.leaderId === client.accountId,
            unlocked: selfProfile.unlocked,
            members: party.roster.map(r => ({
                name: r.name,
                ready: false,
                alive: r.presentAndAlive,
                self: r.accountId === client.accountId,
            })),
            ...(reason && { reason }),
        };
        client.send(encodeSpiralPacket(state));
    }

    private handleInspect(client: Client): void {
        const proposal = this.accountToProposal.get(client.accountId);
        if (proposal) {
            this.sendProposalState(proposal, client);
            return;
        }
        this.sendDockState(client);
    }

    private handleStart(client: Client, wave: number): void {
        if (this.accountToProposal.has(client.accountId) || this.accountToRoom.has(client.accountId)) {
            this.sendDockState(client, "busy");
            return;
        }
        const party = this.resolveParty(client);
        if (party.leaderId !== client.accountId) {
            this.sendDockState(client, "leader");
            return;
        }
        const ids = party.roster.map(r => r.accountId);
        const profiles = this.readProfiles(ids);
        if (ids.some(id => !(profiles.get(id)?.unlocked))) {
            this.sendDockState(client, "locked");
            return;
        }
        if (ids.some(id => this.accountToProposal.has(id) || this.accountToRoom.has(id))) {
            this.sendDockState(client, "busy");
            return;
        }
        if (party.roster.length < 1 || party.roster.length > 4 || party.roster.some(r => !r.presentAndAlive || !r.client)) {
            this.sendDockState(client, "party");
            return;
        }
        if (party.roster.some(r => {
            const tank = this.fields.activeTank(r.client!);
            return !tank || this.fields.isInCombat(tank);
        })) {
            this.sendDockState(client, "combat");
            return;
        }
        if (this.rooms.size >= this.maxRooms) {
            this.sendDockState(client, "full");
            return;
        }
        const minBest = Math.min(...ids.map(id => profiles.get(id)?.best ?? 0));
        const allowed = validStartWaves(this.rules, minBest);
        const minStart = allowed[0] ?? 1;
        const maxStart = allowed[allowed.length - 1] ?? 1;
        if (!Number.isSafeInteger(wave) || wave < minStart || wave > maxStart) {
            this.sendDockState(client, "failed");
            return;
        }

        const proposalMembers: ProposalMember[] = [];
        for (const entry of party.roster) {
            const prof = profiles.get(entry.accountId)!;
            const locked = this.snapshotLockedMember(entry, prof);
            if (!locked) {
                this.sendDockState(client, "failed");
                return;
            }
            proposalMembers.push({
                accountId: entry.accountId,
                client: entry.client!,
                name: locked.name,
                best: prof.best,
                unlocked: prof.unlocked,
                ready: entry.accountId === party.leaderId,
                locked,
            });
        }

        // Solo run: leader is automatically confirmed; allocate and redirect immediately.
        if (proposalMembers.length === 1) {
            this.launchRoom(party.leaderId, wave, maxStart, proposalMembers);
            return;
        }

        const proposal: SpiralProposal = {
            id: `p${this.nextProposalId++}`,
            squadCode: party.squadCode,
            leaderId: party.leaderId,
            wave,
            maxStart,
            expiresAt: this.clock() + this.readyTimeoutMs,
            members: proposalMembers,
        };
        this.proposals.add(proposal);
        for (const m of proposal.members) this.accountToProposal.set(m.accountId, proposal);
        this.broadcastProposalState(proposal);
    }

    private handleReady(client: Client): void {
        const proposal = this.accountToProposal.get(client.accountId);
        if (!proposal) {
            this.sendDockState(client);
            return;
        }
        const member = proposal.members.find(m => m.accountId === client.accountId);
        if (!member || member.client !== client) return;
        const tank = this.fields.activeTank(client);
        if (!tank || this.fields.departing(client)) {
            this.cancelProposal(proposal, "cancelled");
            return;
        }
        if (this.fields.isInCombat(tank)) {
            this.sendProposalState(proposal, client, "combat");
            return;
        }
        // Re-snapshot their locked loadout at confirmation time.
        const locked = this.snapshotLockedMember(
            { accountId: member.accountId, name: member.name, client, presentAndAlive: true },
            { best: member.best }
        );
        if (!locked) {
            this.cancelProposal(proposal, "failed");
            return;
        }
        member.locked = locked;
        member.ready = true;

        if (!proposal.members.every(m => m.ready)) {
            this.broadcastProposalState(proposal);
            return;
        }

        // All confirmed: atomic final validation before room allocation.
        const failReason = this.validateProposalForLaunch(proposal);
        if (failReason) {
            this.cancelProposal(proposal, failReason);
            return;
        }
        this.removeProposal(proposal);
        this.launchRoom(proposal.leaderId, proposal.wave, proposal.maxStart, proposal.members);
    }

    private handleCancel(client: Client): void {
        const proposal = this.accountToProposal.get(client.accountId);
        if (!proposal) {
            this.sendDockState(client);
            return;
        }
        this.cancelProposal(proposal, "cancelled");
    }

    private validateProposalForLaunch(proposal: SpiralProposal): SpiralState["reason"] | null {
        if (this.rooms.size >= this.maxRooms) return "full";
        const ids = proposal.members.map(m => m.accountId);
        if (ids.some(id => this.accountToRoom.has(id))) return "busy";

        // Verify squad composition did not change during ready check.
        const leader = proposal.members.find(m => m.accountId === proposal.leaderId);
        if (!leader || leader.client.terminated) return "cancelled";
        const party = this.resolveParty(leader.client);
        if (party.squadCode !== proposal.squadCode || party.leaderId !== proposal.leaderId) return "party";
        if (party.roster.length !== proposal.members.length) return "party";
        const expected = new Set(ids);
        if (party.roster.some(r => !expected.has(r.accountId) || !r.presentAndAlive || !r.client)) return "party";

        const profiles = this.readProfiles(ids);
        if (ids.some(id => !(profiles.get(id)?.unlocked))) return "locked";
        const minBest = Math.min(...ids.map(id => profiles.get(id)?.best ?? 0));
        const allowed = validStartWaves(this.rules, minBest);
        const minStart = allowed[0] ?? 1;
        const maxStart = allowed[allowed.length - 1] ?? 1;
        if (!Number.isSafeInteger(proposal.wave) || proposal.wave < minStart || proposal.wave > maxStart) return "failed";
        proposal.maxStart = maxStart;

        for (const m of proposal.members) {
            const tank = this.fields.activeTank(m.client);
            if (!tank || this.fields.departing(m.client)) return "party";
            if (this.fields.isInCombat(tank)) return "combat";
            const refreshed = this.snapshotLockedMember(
                { accountId: m.accountId, name: m.name, client: m.client, presentAndAlive: true },
                profiles.get(m.accountId)!
            );
            if (!refreshed) return "failed";
            m.locked = refreshed;
        }
        return null;
    }

    private launchRoom(leaderId: string, wave: number, maxStart: number, members: readonly ProposalMember[]): void {
        if (this.rooms.size >= this.maxRooms) {
            for (const m of members) this.sendDockState(m.client, "full");
            return;
        }
        const runId = randomBytes(16).toString("hex");
        const game = new GameServer(SpiralArena, `Spiral #${runId.slice(0, 6)}`, {
            roomId: "",
            registerInGlobalList: false,
            entityCapacity: SPIRAL_ENTITY_CAPACITY,
        });
        if (this.headless) {
            clearInterval((game as unknown as { _tickInterval: NodeJS.Timeout })._tickInterval);
        }
        const arena = game.arena as SpiralArena;
        const accountSet = new Set(members.map(m => m.accountId));
        const departingByAccount = new Map(members.map(m => [m.accountId, m.client]));
        const activeRoom: ActiveSpiralRoom = { runId, game, arena, accounts: accountSet };

        arena.configure({
            runId,
            leaderId,
            startWave: wave,
            maxStart,
            roster: members.map(m => m.locked),
            rules: this.rules,
            accounts: this.accounts,
            clock: this.clock,
            random: this.random,
            timings: this.timings,
            onReleaseAccount: (accountId) => {
                if (this.accountToRoom.get(accountId) === activeRoom) {
                    this.accountToRoom.delete(accountId);
                }
                activeRoom.accounts.delete(accountId);
            },
            onEntryTimedOut: (accountId) => {
                const oldClient = this.redirectingClients.get(accountId);
                if (oldClient) {
                    this.redirectingClients.delete(accountId);
                    this.fields.clearSpiralDeparture(oldClient);
                    if (!oldClient.terminated && oldClient.ws) {
                        this.sendDockState(oldClient, "cancelled");
                    }
                }
            },
            onClosed: () => {
                this.rooms.delete(activeRoom);
                for (const id of activeRoom.accounts) {
                    if (this.accountToRoom.get(id) === activeRoom) this.accountToRoom.delete(id);
                }
                activeRoom.accounts.clear();
                for (const [id, oldClient] of departingByAccount) {
                    if (this.redirectingClients.get(id) === oldClient) {
                        this.redirectingClients.delete(id);
                        this.fields.clearSpiralDeparture(oldClient);
                    }
                }
            },
        });

        this.rooms.add(activeRoom);
        for (const m of members) {
            this.accountToRoom.set(m.accountId, activeRoom);
        }

        // Flush pending Fields kills/XP before transitioning clients out of Fields.
        this.fields.flushPendingRewards();

        for (const m of members) {
            this.fields.markSpiralDeparture(m.client);
            this.redirectingClients.set(m.accountId, m.client);
            if (!m.client.terminated && m.client.ws) {
                const state: SpiralState = {
                    phase: "redirect",
                    best: m.best,
                    maxStart,
                    wave,
                    leader: m.accountId === leaderId,
                    unlocked: true,
                    members: members.map(other => ({
                        name: other.name,
                        ready: true,
                        alive: true,
                        self: other.accountId === m.accountId,
                    })),
                };
                m.client.send(encodeSpiralPacket(state));
            }
        }
    }

    private sendProposalState(proposal: SpiralProposal, target: Client, reason?: SpiralState["reason"]): void {
        if (target.terminated || !target.ws) return;
        const self = proposal.members.find(m => m.accountId === target.accountId);
        if (!self) return;
        const ms = Math.max(0, proposal.expiresAt - this.clock());
        const state: SpiralState = {
            phase: "ready",
            best: self.best,
            maxStart: proposal.maxStart,
            wave: proposal.wave,
            leader: self.accountId === proposal.leaderId,
            unlocked: self.unlocked,
            members: proposal.members.map(m => ({
                name: m.name,
                ready: m.ready,
                alive: true,
                self: m.accountId === self.accountId,
            })),
            ms,
            ...(reason && { reason }),
        };
        target.send(encodeSpiralPacket(state));
    }

    private broadcastProposalState(proposal: SpiralProposal): void {
        for (const m of proposal.members) {
            this.sendProposalState(proposal, m.client);
        }
    }

    private removeProposal(proposal: SpiralProposal): void {
        this.proposals.delete(proposal);
        for (const m of proposal.members) {
            if (this.accountToProposal.get(m.accountId) === proposal) {
                this.accountToProposal.delete(m.accountId);
            }
        }
    }

    private cancelProposal(proposal: SpiralProposal, reason: SpiralState["reason"]): void {
        if (!this.proposals.has(proposal)) return;
        this.removeProposal(proposal);
        for (const m of proposal.members) {
            if (!m.client.terminated && m.client.ws && this.fields.visits.has(m.client)) {
                this.sendDockState(m.client, reason);
            }
        }
    }

    private checkProposals(now: number): void {
        for (const proposal of [...this.proposals]) {
            if (now >= proposal.expiresAt) {
                this.cancelProposal(proposal, "cancelled");
                continue;
            }
            let cancelReason: SpiralState["reason"] | null = null;
            for (const m of proposal.members) {
                const tank = this.fields.activeTank(m.client);
                if (m.client.terminated || !this.fields.visits.has(m.client) || !tank || this.fields.departing(m.client)) {
                    cancelReason = "cancelled";
                    break;
                }
                if (this.fields.isInCombat(tank)) {
                    cancelReason = "combat";
                    break;
                }
            }
            if (!cancelReason && proposal.squadCode !== null) {
                const leader = proposal.members.find(m => m.accountId === proposal.leaderId);
                if (leader) {
                    const party = this.resolveParty(leader.client);
                    const expected = new Set(proposal.members.map(m => m.accountId));
                    if (
                        party.squadCode !== proposal.squadCode ||
                        party.leaderId !== proposal.leaderId ||
                        party.roster.length !== proposal.members.length ||
                        party.roster.some(r => !expected.has(r.accountId))
                    ) {
                        cancelReason = "party";
                    }
                }
            }
            if (cancelReason) this.cancelProposal(proposal, cancelReason);
        }
    }
}
