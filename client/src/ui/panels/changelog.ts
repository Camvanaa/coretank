import type { Account } from "../../../../shared/src/account";
import { t, type MessageKey } from "../../i18n";
import { el } from "../arena/dom";
import { Panel, type PanelHost } from "./frame";

interface ReleaseEntry {
    readonly date: string;
    readonly title: MessageKey;
    readonly items: readonly MessageKey[];
}

const RELEASES: readonly ReleaseEntry[] = [
    {
        date: "2026-12-30",
        title: "changelog.v91.title",
        items: ["changelog.v91.b1", "changelog.v91.b2", "changelog.v91.b3"],
    },
    {
        date: "2026-12-29",
        title: "changelog.v90.title",
        items: ["changelog.v90.b1", "changelog.v90.b2", "changelog.v90.b3"],
    },
    {
        date: "2026-12-29",
        title: "changelog.v87.title",
        items: ["changelog.v87.b1", "changelog.v87.b2"],
    },
    {
        date: "2026-12-29",
        title: "changelog.v84.title",
        items: ["changelog.v84.b1", "changelog.v84.b2"],
    },
];

/** Top-left Changelog panel displaying recent CoreTank releases. */
export class ChangelogPanel extends Panel {
    public constructor(host: PanelHost) {
        super("changelog", host, "panel.changelog");
        const list = el(
            "div",
            "pn-scroll pn-changelog",
            {},
            RELEASES.map(({ date, title, items }) =>
                el("article", "pn-cl-card", {}, [
                    el("header", "pn-cl-head", {}, [
                        el("strong", "pn-cl-title ol-thin", {}, [t(title)]),
                        el("span", "pn-cl-date ol-thin", {}, [date]),
                    ]),
                    el(
                        "ul",
                        "pn-cl-list",
                        {},
                        items.map((itemKey) => el("li", "pn-cl-item", {}, [t(itemKey)]))
                    ),
                ])
            )
        );
        this.body.append(list);
    }

    protected update(_account: Account): void {}
}
