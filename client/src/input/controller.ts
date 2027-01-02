import { DiepNetClient } from "../net/client";
import { movementAngle } from "../../../shared/src";
import { InputFlags } from "../protocol/constants";
import { PHRASES_KEY } from "../ui/arena/settings";
import { DeviceControls } from "./deviceControls";
import { ownMortars, stickDistance } from "./mortar";

export interface ScreenToWorldFn {
    (screenX: number, screenY: number, out: { x: number; y: number }): void;
}

export interface HudHitHandler {
    onPointerDown(x: number, y: number, button: number): boolean;
    onPointerMove(x: number, y: number): void;
    onToggleConsole(): void;
    isConsoleOpen(): boolean;
    isChatOpen?(): boolean;
    onOpenPhrases?(): boolean;
    isOverlayOpen?(): boolean;
    isTyping(): boolean;
    onEnterPressed(): void;
    onOpenHangar?(): void;
    onCycleLoadout?(delta: -1 | 1): void;
    hasMenuTarget?(x: number, y: number): boolean;
    selectMenuTarget?(x: number, y: number): void;
}

/**
 * Handles keyboard, mouse, auto-fire (E), auto-spin (C),
 * and sends Input packets cleanly.
 */
export class InputController {
    public keys = new Set<string>();
    public mouseScreenX = 0;
    public mouseScreenY = 0;
    public mouseDownLeft = false;
    public mouseDownRight = false;

    public autoFire = false;
    public autoSpin = false;
    public autoSpinAngle = 0;
    /** Session-wide auto-turret auto-fire disable switch (R key; false = default ON; persists across respawns). */
    public autoTurretOff = false;
    public hideAllyShots = false;
    public abilityKeyCode = "KeyF";
    public autoTurretKeyCode = "KeyR";

    private abilityButtonHeld = false;
    public dashKeyCode = "ShiftLeft";
    private dashButtonHeld = false;
    private lastSentFlags = -1;
    private lastSentAt = 0;
    private worldCursor = { x: 0, y: 0 };
    private readonly devices = new DeviceControls();
    private viewLeft = 0;
    private viewTop = 0;
    private blurred = false;
    private autoSpinOffset?: number;
    private frameCtx = {
        flags: 0,
        mouseScreenX: 0,
        mouseScreenY: 0,
        autoSpin: false,
        autoSpinAngle: 0,
        pingMs: 0,
        aimAngle: undefined as number | undefined,
        aimDistance: 0,
    };

    private canvas: HTMLCanvasElement;
    private net: DiepNetClient;
    private screenToWorld: ScreenToWorldFn;
    private hud: HudHitHandler;

    public constructor(
        canvas: HTMLCanvasElement,
        net: DiepNetClient,
        screenToWorld: ScreenToWorldFn,
        hud: HudHitHandler,
        bindEvents = true
    ) {
        this.canvas = canvas;
        this.net = net;
        this.screenToWorld = screenToWorld;
        this.hud = hud;
        this.mouseScreenX = (typeof window !== "undefined" ? window.innerWidth * 0.5 : 640) + 120;
        this.mouseScreenY = typeof window !== "undefined" ? window.innerHeight * 0.5 : 360;
        if (bindEvents) {
            this.devices.mount(canvas.parentElement ?? document.body, canvas, {
                takeover: () => this.clearKeys(),
                changed: () => this.sendImmediate(performance.now()),
                hover: (x, y) => {
                    this.mouseScreenX = x;
                    this.mouseScreenY = y;
                    this.hud.onPointerMove(x, y);
                },
                select: (x, y) => this.hud.selectMenuTarget?.(x, y),
                enter: () => this.hud.onEnterPressed(),
                hitTest: (x, y) => !!this.hud.hasMenuTarget?.(x, y),
                facing: () => this.net.state.getPlayer()?.worldAngle ?? 0,
                abilityTap: () => this.triggerAbilityTap(),
                abilityHold: (held) => this.setAbilityButtonHeld(held),
                toggleAutoTurret: () => this.toggleAutoTurret(),
                isAutoTurretOff: () => this.autoTurretOff,
            });
            this.bindEvents();
        }
    }

    public setViewport(left: number, top: number, width: number, height: number): void {
        this.viewLeft = left;
        this.viewTop = top;
        this.devices.setSize(width, height);
    }

    public applyLocale(): void {
        this.devices.applyLocale();
    }

    public setAbilityKey(code: string): void {
        const next = code || "KeyF";
        if (next === this.abilityKeyCode) return;
        this.keys.delete(this.abilityKeyCode);
        this.abilityKeyCode = next;
    }

    public setDashKey(code: string): void {
        const next = code || "ShiftLeft";
        if (next === this.dashKeyCode) return;
        this.keys.delete(this.dashKeyCode);
        if (this.dashKeyCode === "ShiftLeft") this.keys.delete("ShiftRight");
        this.dashKeyCode = next;
    }

    private dashKey(code: string) {
        return !!this.net.state.dash && (code === this.dashKeyCode || this.dashKeyCode === "ShiftLeft" && code === "ShiftRight");
    }

    /** From the button on touch screens. */
    public setDashButton(held: boolean): void {
        if (held === this.dashButtonHeld) return;
        this.dashButtonHeld = held;
        this.sendImmediate(performance.now());
    }

    public setAutoTurretKey(code: string): void {
        const next = code || "KeyR";
        if (next === this.autoTurretKeyCode) return;
        this.keys.delete(this.autoTurretKeyCode);
        this.autoTurretKeyCode = next;
    }

    public toggleAutoTurret(): boolean {
        if (!this.net.state.isAlive()) return this.autoTurretOff;
        this.autoTurretOff = !this.autoTurretOff;
        this.devices.syncAutoTurretState(this.autoTurretOff);
        this.sendImmediate(performance.now());
        return this.autoTurretOff;
    }

    public setAbilityButtonHeld(held: boolean): void {
        if (this.abilityButtonHeld === held) return;
        this.abilityButtonHeld = held;
        this.sendImmediate(performance.now());
    }

    /** Send a single-tap rising + falling ability edge (used by touch button). */
    public triggerAbilityTap(): void {
        if (!this.net.isOpen() || !this.net.state.accepted || !this.net.state.isAlive()) return;
        const now = performance.now();
        const baseFlags = this.computeFlags();
        this.sendNow(now, baseFlags | InputFlags.ability);
        this.sendNow(now, baseFlags & ~InputFlags.ability);
    }

    private clearKeys(): void {
        this.keys.clear();
        this.mouseDownLeft = this.mouseDownRight = this.abilityButtonHeld = this.dashButtonHeld = false;
    }

    /** Losing focus releases physical input; only a new connection also resets C/E. */
    public resetHeld(clearToggles = false): void {
        this.clearKeys();
        this.devices.reset();
        this.updateDevices();
        if (clearToggles) {
            this.autoFire = this.autoSpin = false;
            this.autoSpinAngle = 0;
            this.autoSpinOffset = undefined;
        }
        this.sendImmediate(performance.now());
    }

    private get overlayOpen(): boolean {
        return !!this.hud.isConsoleOpen?.() || !!this.hud.isOverlayOpen?.() || !!this.hud.isChatOpen?.();
    }

    private updateDevices(): void {
        const state = this.net.state;
        if (state.crossing?.active) return;
        this.devices.setScene(state.getPlayer()?.key ?? 0,
            state.isShowingDeathScreen() ? "Continue" : state.accepted && state.camera && !state.isAlive() && !state.isWaitingStart() ? "Play" : "",
            this.blurred || (typeof document !== "undefined" && document.hidden) || this.overlayOpen);
    }

    private bindEvents(): void {
        const canvas = this.canvas;

        // Track mouse on window so cursor never drops near window edges or DOM badges
        window.addEventListener("pointermove", (e) => {
            if (e.pointerType === "touch") return;
            this.devices.takeDesktop();
            this.mouseScreenX = e.clientX - this.viewLeft;
            this.mouseScreenY = e.clientY - this.viewTop;
            // Self-heal if mouseup was swallowed by an OS gesture or context menu
            if (this.mouseDownLeft && (e.buttons & 1) === 0) this.mouseDownLeft = false;
            if (this.mouseDownRight && (e.buttons & 2) === 0) this.mouseDownRight = false;
            this.hud.onPointerMove(this.mouseScreenX, this.mouseScreenY);
        });

        canvas.addEventListener("mousedown", (e) => {
            this.devices.takeDesktop();
            this.mouseScreenX = e.clientX - this.viewLeft;
            this.mouseScreenY = e.clientY - this.viewTop;

            if (this.hud.onPointerDown(this.mouseScreenX, this.mouseScreenY, e.button)) {
                return;
            }
            if (e.button === 0) this.mouseDownLeft = true;
            if (e.button === 2) this.mouseDownRight = true;
            this.sendImmediate(performance.now());
        });

        window.addEventListener("mouseup", (e) => {
            const changed =
                (e.button === 0 && this.mouseDownLeft) ||
                (e.button === 2 && this.mouseDownRight);
            if (e.button === 0) this.mouseDownLeft = false;
            if (e.button === 2) this.mouseDownRight = false;
            if (changed) this.sendImmediate(performance.now());
        });

        canvas.addEventListener("contextmenu", (e) => {
            e.preventDefault();
        });

        canvas.addEventListener("dragstart", (e) => e.preventDefault());

        window.addEventListener("blur", () => {
            this.blurred = true;
            this.updateDevices();
            this.resetHeld();
        });
        window.addEventListener("focus", () => { this.blurred = false; this.updateDevices(); });
        window.addEventListener("pagehide", () => this.resetHeld());
        document.addEventListener("visibilitychange", () => {
            this.updateDevices();
            if (document.hidden) this.resetHeld();
        });

        window.addEventListener("keydown", (e) => {
            if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
            // Home key toggles console regardless of focus
            if (e.code === "Home") {
                if (e.repeat) return;
                e.preventDefault();
                this.hud.onToggleConsole();
                this.updateDevices();
                return;
            }

            // A focused button or link keeps Enter and Space; other keys stay game shortcuts.
            const onControl = e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement;
            const activates = e.code === "Enter" || e.code === "NumpadEnter" || e.code === "Space" || e.key === "Enter" || e.key === " ";
            if (this.overlayOpen || this.hud.isTyping() || (onControl && activates)) {
                return;
            }
            this.devices.takeDesktop();

            if ((e.code === "Enter" || e.code === "NumpadEnter" || e.key === "Enter") && !e.repeat) {
                e.preventDefault();
                this.hud.onEnterPressed();
                return;
            }

            const inLobby =
                !this.net.state.isAlive() && !this.net.state.crossing?.active &&
                !this.net.state.isShowingDeathScreen() &&
                !this.net.state.isWaitingStart();
            // A skill or auto turret put on V before that was refused still works; the phrases keep their button
            const phrases = e.code === PHRASES_KEY && e.code !== this.abilityKeyCode && e.code !== this.autoTurretKeyCode && !this.dashKey(e.code);
            if (phrases && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && this.hud.onOpenPhrases?.()) {
                e.preventDefault();
                return;
            }
            const hangarInGame =
                this.net.state.isAlive() && (this.net.state.serverGamemode === "sandbox" || Boolean(this.net.state.zone));
            if ((inLobby || hangarInGame) && !e.ctrlKey && !e.metaKey && !e.altKey) {
                if (e.code === "KeyB" && !this.dashKey(e.code) && !e.repeat) {
                    e.preventDefault();
                    this.hud.onOpenHangar?.();
                    return;
                }
            }
            if (inLobby && !e.ctrlKey && !e.metaKey && !e.altKey) {
                if (e.code === "ArrowLeft" && !e.repeat) {
                    e.preventDefault();
                    this.hud.onCycleLoadout?.(-1);
                    return;
                }
                if (e.code === "ArrowRight" && !e.repeat) {
                    e.preventDefault();
                    this.hud.onCycleLoadout?.(1);
                    return;
                }
            }

            // Keys held before a focus reset must be pressed anew, not resumed by OS repeat.
            if (e.repeat && !this.keys.has(e.code)) return;
            if (
                (e.code === "Tab" && this.net.state.isAlive()) ||
                e.code === "Space" ||
                e.code === "ArrowUp" ||
                e.code === "ArrowDown" ||
                e.code === "ArrowLeft" ||
                e.code === "ArrowRight" ||
                // Driving with Alt held for the difficulty colours: Alt+D would go to the address bar
                (e.altKey && !e.ctrlKey && !e.metaKey && this.net.state.isAlive() && /^Key[WASD]$/.test(e.code))
            ) {
                e.preventDefault();
            }

            if (!e.repeat) {
                const isModifierCode =
                    e.code === "ControlLeft" ||
                    e.code === "ControlRight" ||
                    e.code === "AltLeft" ||
                    e.code === "AltRight" ||
                    e.code === "MetaLeft" ||
                    e.code === "MetaRight";
                const noSystemMod = isModifierCode || (!e.ctrlKey && !e.metaKey && !e.altKey);

                if (e.code === this.autoTurretKeyCode && noSystemMod) {
                    if (this.net.state.isAlive()) {
                        this.autoTurretOff = !this.autoTurretOff;
                        this.devices.syncAutoTurretState(this.autoTurretOff);
                    }
                } else if (e.code === this.abilityKeyCode || this.dashKey(e.code)) {
                    // Active ability handled via InputFlags.ability below (avoid firing E/C/H if rebound there).
                } else if (e.code === "KeyE" && noSystemMod) {
                    this.autoFire = !this.autoFire;
                } else if (e.code === "KeyC" && noSystemMod) {
                    this.autoSpin = !this.autoSpin;
                    if (this.autoSpin) {
                        const p = this.net.state.getPlayer();
                        if (p) this.autoSpinAngle = p.worldAngle;
                        this.autoSpinOffset = this.autoSpinAngle - performance.now() / 1000;
                    } else {
                        this.autoSpinOffset = undefined;
                    }
                } else if (e.code === "KeyH" && noSystemMod && this.net.state.serverGamemode === "sandbox") {
                    this.net.sendTakeTank();
                }
            }

            this.keys.add(e.code);
            if ((e.code === this.abilityKeyCode || e.code === this.autoTurretKeyCode || this.dashKey(e.code)) && !e.repeat) {
                this.sendImmediate(performance.now());
            }
        });

        // While capturing: text fields keep the event to themselves, and the key would stay pressed
        window.addEventListener("keyup", (e) => {
            const wasAbility = (e.code === this.abilityKeyCode || this.dashKey(e.code)) && this.keys.has(e.code);
            this.keys.delete(e.code);
            if (wasAbility) {
                this.sendImmediate(performance.now());
            }
        }, true);
    }

    public computeFlags(): number {
        // f982 clears auto-fire/auto-spin as soon as there is no controlled tank.
        // autoTurretOff intentionally persists across death/respawn until page refresh (06-ui.md).
        if ((this.autoFire || this.autoSpin) && !this.net.state.isAlive() && !this.net.state.crossing?.active) {
            this.autoFire = this.autoSpin = false;
            this.autoSpinAngle = 0;
            this.autoSpinOffset = undefined;
        }
        let flags = this.hideAllyShots ? InputFlags.hideAllyShots : 0;
        if (this.hud.isChatOpen?.()) return flags | InputFlags.autoTurretOff;
        if (this.autoTurretOff) flags |= InputFlags.autoTurretOff;
        if (this.overlayOpen || this.devices.navigating) return flags;
        if (this.blurred || (typeof document !== "undefined" && document.hidden)) {
            return flags | (this.autoFire ? InputFlags.leftclick | InputFlags.autoFire : 0);
        }
        const k = this.keys;
        if (k.has("KeyW") || k.has("ArrowUp")) flags |= InputFlags.up;
        if (k.has("KeyS") || k.has("ArrowDown")) flags |= InputFlags.down;
        if (k.has("KeyA") || k.has("ArrowLeft")) flags |= InputFlags.left;
        if (k.has("KeyD") || k.has("ArrowRight")) flags |= InputFlags.right;

        if (this.mouseDownLeft || k.has("Space") || this.autoFire) {
            flags |= InputFlags.leftclick;
            if (this.autoFire) flags |= InputFlags.autoFire;
        }
        if (this.mouseDownRight || k.has("ShiftLeft") && !this.dashKey("ShiftLeft") || k.has("ShiftRight") && !this.dashKey("ShiftRight")) {
            flags |= InputFlags.rightclick;
        }
        if (this.net.state.dash && (this.dashButtonHeld || k.has(this.dashKeyCode) || this.dashKeyCode === "ShiftLeft" && k.has("ShiftRight"))) {
            flags |= InputFlags.dash;
        }
        if (k.has(this.abilityKeyCode) || this.abilityButtonHeld) {
            flags |= InputFlags.ability;
        }

        if (this.net.state.serverGamemode === "sandbox") {
            if (k.has("KeyK")) flags |= InputFlags.levelup;
            if (k.has("Backslash")) flags |= InputFlags.switchtank;
            if (k.has("Semicolon")) flags |= InputFlags.godmode;
            if (k.has("KeyO")) flags |= InputFlags.suicide;
        }

        return flags | (this.net.state.dash ? this.devices.flags : this.devices.flags & ~InputFlags.dash);
    }

    /** Advance local input state before renderer.prepareFrame() so aim & prediction stay in lockstep. */
    public step(dtSec: number, pingMs: number) {
        const now = performance.now();
        this.updateDevices();
        this.devices.sample(dtSec);
        this.devices.syncAutoTurretState(this.autoTurretOff);
        this.devices.setAbilityState(this.net.state.isAlive() ? this.net.state.ability : null, now);
        const flags = this.computeFlags();
        if ((flags ^ Math.max(0, this.lastSentFlags)) & InputFlags.dash) this.sendImmediate(now);
        this.advanceAutoSpin(now);
        const ctx = this.frameCtx;
        ctx.flags = flags;
        ctx.mouseScreenX = this.mouseScreenX;
        ctx.mouseScreenY = this.mouseScreenY;
        ctx.autoSpin = this.autoSpin && !this.devices.navigating;
        ctx.autoSpinAngle = this.autoSpinAngle;
        ctx.pingMs = pingMs;
        ctx.aimAngle = this.devices.aimAngle;
        ctx.aimDistance = ctx.aimAngle === undefined ? 0 : this.stickDistance(ctx.aimAngle);
        return ctx;
    }

    /**
     * Phase-locked response to server 0x00 Update:
     * diepcustom's Client.ts keeps ONLY the FIRST Input packet per 40ms tick for WASD + mouse
     * (discarding subsequent WASD/mouse in the same tick). Replying right after each Update
     * delivers the freshest possible mouse + WASD ~10-15ms before the next server tick!
     */
    public onServerUpdate(now: number): void {
        if (!this.net.isOpen() || !this.net.state.accepted) return;
        this.updateDevices();
        this.sendNow(now, this.computeFlags());
    }

    public continueAs(playerKey: number): void {
        this.devices.continueAs(playerKey);
        this.lastSentFlags = this.computeFlags();
    }

    /** The first aim point travels as an offset; the new server knows the landing position. */
    public passageInput() {
        this.advanceAutoSpin(performance.now());
        const flags = this.computeFlags();
        const aim = this.autoSpin && !this.devices.navigating ? this.autoSpinAngle : this.devices.aimAngle;
        if (aim !== undefined) {
            const distance = this.autoSpin ? 300 : this.stickDistance(aim);
            return { flags, x: Math.cos(aim) * distance, y: Math.sin(aim) * distance };
        }
        this.screenToWorld(this.mouseScreenX, this.mouseScreenY, this.worldCursor);
        const player = this.net.state.getPlayer();
        return { flags, x: this.worldCursor.x - (player?.worldX ?? 0), y: this.worldCursor.y - (player?.worldY ?? 0) };
    }

    private sendImmediate(now: number): void {
        if (!this.net.isOpen() || !this.net.state.accepted) return;
        const flags = this.computeFlags();
        if (flags !== this.lastSentFlags) {
            this.sendNow(now, flags);
        }
    }

    public tickSend(now: number): void {
        if (!this.net.isOpen() || !this.net.state.accepted) return;

        const flags = this.frameCtx.flags;
        const flagsChanged = flags !== this.lastSentFlags;

        // Send immediately on flag transitions, or fallback heartbeat if no server update arrived for 45ms
        if (!flagsChanged && now - this.lastSentAt < 45) return;
        this.sendNow(now, flags);
    }

    private sendNow(now: number, flags: number): void {
        this.advanceAutoSpin(now);
        this.screenToWorld(this.mouseScreenX, this.mouseScreenY, this.worldCursor);

        let mx = this.worldCursor.x;
        let my = this.worldCursor.y;

        const aim = this.autoSpin && !this.devices.navigating ? this.autoSpinAngle : this.devices.aimAngle;
        if (aim !== undefined) {
            const player = this.net.state.getPlayer();
            if (player) {
                const distance = this.autoSpin ? 300 : this.stickDistance(aim);
                mx = player.worldX + Math.cos(aim) * distance;
                my = player.worldY + Math.sin(aim) * distance;
            }
        }

        const { state } = this.net, stick = flags & InputFlags.dash ? this.devices.moveAngle : undefined;
        const prevFlags = Math.max(0, this.lastSentFlags);
        if (state.dash && flags & InputFlags.dash && !(prevFlags & InputFlags.dash)) {
            const player = state.getPlayer();
            if (player) state.dashPress ??= {
                aim: aim ?? Math.atan2(my - player.worldY, mx - player.worldX),
                move: stick ?? movementAngle(flags), before: state.dash,
            };
        }
        if (state.ability?.coreId === "mauler" && flags & InputFlags.ability && !(prevFlags & InputFlags.ability)) {
            const player = state.getPlayer();
            if (player) state.kitDashPress ??= {
                aim: aim ?? Math.atan2(my - player.worldY, mx - player.worldX),
                move: this.devices.moveAngle ?? movementAngle(flags),
            };
        }
        this.net.sendInput(flags, mx, my, stick);
        this.lastSentFlags = flags;
        this.lastSentAt = now;
    }

    private stickDistance(angle: number): number {
        const mortars = ownMortars(this.net.state), tank = this.net.state.getPlayer();
        if (!mortars || !tank) return 300;
        const from = { x: 0, y: 0 }, to = { x: 0, y: 0 };
        this.screenToWorld(0, 0, from);
        this.screenToWorld(this.canvas.clientWidth, this.canvas.clientHeight, to);
        return stickDistance(mortars, this.devices.aimReach, angle, { x: tank.worldX, y: tank.worldY }, from, to);
    }

    private advanceAutoSpin(now: number): void {
        // f465/f466 use an offset plus the clock, not frame deltas. Server Update replies
        // must keep rotating too when a background tab has no animation frames.
        if (!this.autoSpin) { this.autoSpinOffset = undefined; return; }
        this.autoSpinOffset ??= this.autoSpinAngle - now / 1000;
        this.autoSpinAngle = this.autoSpinOffset + now / 1000;
    }
}
