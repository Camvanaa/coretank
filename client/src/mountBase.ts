/**
 * Returns `""` on normal root deployments (`/`), or `"/demo/<slug>"` when the game is mounted under a
 * `/demo/<slug>/` subpath so HTTP APIs, WebSockets, and localStorage session keys remain cleanly isolated.
 */
export function getClientMountPrefix(): string {
    if (typeof window === "undefined") return "";
    const match = /^(\/demo\/[A-Za-z0-9_-]+)(?:\/|$)/.exec(window.location.pathname);
    return match ? match[1] : "";
}
