export const ISSUE_KINDS = ["bug", "enhancement", "suggestion", "balance", "other"] as const;
export type IssueKind = (typeof ISSUE_KINDS)[number];

export const ISSUE_TEXT_MIN = 5;
export const ISSUE_TEXT_MAX = 500;

export interface IssueContext {
    version?: string;
    host?: string;
    mode?: string;
    alive?: boolean;
    level?: number;
    x?: number;
    y?: number;
    loadout?: string;
    ping?: number;
    fps?: number;
    lang?: string;
    screen?: string;
    touch?: boolean;
    agent?: string;
}

const ISSUE_KIND_SET: ReadonlySet<string> = new Set(ISSUE_KINDS);

export function isIssueKind(value: string): value is IssueKind {
    return ISSUE_KIND_SET.has(value);
}
