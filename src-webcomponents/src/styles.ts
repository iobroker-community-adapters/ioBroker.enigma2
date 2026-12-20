/**
 * The styles in the shadow root of the element and of its dialogs. The element fills the box of the host and lays
 * itself out by the width of that box (container queries, never measured):
 *
 * - narrow: one column, the lists open as dialogs of the host
 * - from 640 px: the receiver and the programme beside the remote
 * - from 1000 px (e.g. the tab in admin): the channels, timers and recordings as a third column
 *
 * Colors and font come from the theme of the host (`--iob-*`, set by the base class); the background stays
 * transparent.
 */
export const STYLES = `
:host {
    display: block;
    width: 100%;
    height: 100%;
}
* {
    box-sizing: border-box;
}
[hidden] {
    display: none !important;
}
.root {
    width: 100%;
    height: 100%;
    overflow: auto;
    container-type: inline-size;
    color: var(--iob-text, inherit);
    font-family: var(--iob-font-family, inherit);
    font-size: var(--iob-font-size, 14px);
    line-height: 1.35;
    -webkit-tap-highlight-color: transparent;
}
.root.edit {
    /* the host selects and moves the element in its editor */
    pointer-events: none;
}
.empty {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    min-height: 80px;
    padding: 16px;
    text-align: center;
    color: var(--iob-text-secondary);
}

/* ---------- layout ---------- */
.layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    padding: 8px;
    align-content: start;
}
.col {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
}
.lists-col {
    display: none;
}
@container (min-width: 640px) {
    .layout {
        grid-template-columns: minmax(0, 1fr) minmax(280px, 340px);
        align-items: start;
    }
}
@container (min-width: 1000px) {
    .layout.with-lists {
        grid-template-columns: minmax(260px, 1fr) minmax(300px, 340px) minmax(320px, 1.3fr);
        height: 100%;
    }
    .layout.with-lists .lists-col {
        display: flex;
        height: 100%;
        min-height: 360px;
    }
    .layout.with-lists .list-buttons {
        display: none;
    }
}
.card {
    background: var(--iob-paper);
    border: 1px solid var(--iob-divider);
    border-radius: calc(var(--iob-border-radius) * 2);
    padding: 12px;
    min-width: 0;
}
.banner {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border-radius: calc(var(--iob-border-radius) * 2);
    background: color-mix(in srgb, var(--iob-warning) 18%, transparent);
    border: 1px solid color-mix(in srgb, var(--iob-warning) 60%, transparent);
}
.banner.error {
    background: color-mix(in srgb, var(--iob-error) 15%, transparent);
    border-color: color-mix(in srgb, var(--iob-error) 60%, transparent);
}

/* ---------- buttons ---------- */
button {
    font: inherit;
    color: inherit;
}
svg {
    width: 22px;
    height: 22px;
    fill: currentColor;
    flex: none;
}
.icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 40px;
    height: 40px;
    flex: none;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: transparent;
    cursor: pointer;
}
.icon-btn:hover,
.text-btn:hover,
.key:hover {
    background: color-mix(in srgb, var(--iob-text) 9%, transparent);
}
.icon-btn:focus-visible,
.text-btn:focus-visible,
.key:focus-visible,
.item:focus-visible {
    outline: 2px solid var(--iob-primary);
    outline-offset: 1px;
}
.text-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 36px;
    padding: 4px 10px;
    border: 1px solid var(--iob-divider);
    border-radius: var(--iob-border-radius);
    background: transparent;
    cursor: pointer;
    white-space: nowrap;
}
.text-btn svg {
    width: 20px;
    height: 20px;
}
.power {
    color: var(--iob-error);
}
.power.on {
    color: var(--iob-success);
}
.sent {
    animation: sent 0.35s ease-out;
}
.failed {
    animation: failed 0.6s ease-out;
}
@keyframes sent {
    from {
        box-shadow: 0 0 0 0 color-mix(in srgb, var(--iob-primary) 70%, transparent);
    }
    to {
        box-shadow: 0 0 0 8px transparent;
    }
}
@keyframes failed {
    from {
        box-shadow: 0 0 0 0 var(--iob-error);
    }
    to {
        box-shadow: 0 0 0 8px transparent;
    }
}

/* ---------- receiver and programme ---------- */
.head {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
}
.picon {
    flex: none;
    width: 72px;
    height: 44px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: var(--iob-border-radius);
    background: color-mix(in srgb, var(--iob-text) 6%, transparent);
    overflow: hidden;
    color: var(--iob-text-secondary);
}
.picon img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
}
.titles {
    flex: 1;
    min-width: 0;
}
.channel {
    font-size: 1.2em;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 10px;
    margin-top: 2px;
    font-size: 0.85em;
    color: var(--iob-text-secondary);
}
.chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
}
.chip svg {
    width: 14px;
    height: 14px;
}
.dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--iob-divider);
}
.dot.on {
    background: var(--iob-success);
}
.dot.standby {
    background: var(--iob-warning);
}
.dot.offline {
    background: var(--iob-error);
}
.chip.rec {
    color: var(--iob-error);
    font-weight: 600;
}
.now {
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--iob-divider);
}
.program-row {
    display: flex;
    align-items: flex-start;
    gap: 6px;
}
.program {
    flex: 1;
    min-width: 0;
    font-size: 1.1em;
    font-weight: 600;
}
.program-row .icon-btn {
    width: 32px;
    height: 32px;
    margin: -4px -6px 0 0;
    color: var(--iob-text-secondary);
}
.desc {
    color: var(--iob-text-secondary);
    font-size: 0.92em;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
}
.progress {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 8px;
    font-size: 0.85em;
    color: var(--iob-text-secondary);
    font-variant-numeric: tabular-nums;
}
.bar {
    flex: 1;
    height: 6px;
    border-radius: 3px;
    background: color-mix(in srgb, var(--iob-text) 12%, transparent);
    overflow: hidden;
}
.bar > i {
    display: block;
    height: 100%;
    width: 0;
    background: var(--iob-primary);
    transition: width 0.4s;
}
.remaining {
    margin-top: 4px;
    font-size: 0.85em;
    color: var(--iob-text-secondary);
}
.next {
    margin-top: 8px;
    font-size: 0.92em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.next .label {
    color: var(--iob-text-secondary);
    margin-right: 4px;
}

/* ---------- volume and actions ---------- */
.volume {
    display: flex;
    align-items: center;
    gap: 4px;
}
.volume input {
    flex: 1;
    min-width: 60px;
    accent-color: var(--iob-primary);
}
.volume .value {
    width: 3ch;
    text-align: right;
    font-variant-numeric: tabular-nums;
}
.volume .muted {
    color: var(--iob-error);
}
.actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
}
.list-buttons {
    display: contents;
}

/* ---------- remote ---------- */
.remote {
    display: flex;
    flex-direction: column;
    gap: 10px;
}
.row {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
    gap: 6px;
}
.key {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    min-width: 0;
    height: 40px;
    padding: 0 4px;
    border: 1px solid var(--iob-divider);
    border-radius: var(--iob-border-radius);
    background: transparent;
    cursor: pointer;
    font-size: 0.85em;
    font-weight: 600;
    letter-spacing: 0.02em;
    white-space: nowrap;
    overflow: hidden;
    touch-action: manipulation;
}
.key:active {
    background: color-mix(in srgb, var(--iob-primary) 25%, transparent);
}
.nav {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    grid-template-rows: repeat(3, 52px);
    gap: 6px;
}
.nav .arrow {
    height: 100%;
}
.nav .arrow svg {
    width: 30px;
    height: 30px;
}
.nav .corner {
    height: 100%;
    color: var(--iob-text-secondary);
}
.nav .ok {
    height: 100%;
    aspect-ratio: 1;
    justify-self: center;
    border-radius: 50%;
    border: none;
    background: var(--iob-primary);
    color: var(--iob-primary-contrast);
    font-size: 1em;
}
.nav .ok:hover {
    background: color-mix(in srgb, var(--iob-primary) 85%, var(--iob-text));
}
.numbers {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
}
.numbers .key {
    font-size: 1.15em;
}
.colors .key {
    height: 30px;
    border: none;
}
.colors .red {
    background: #d32f2f;
}
.colors .green {
    background: #2e7d32;
}
.colors .yellow {
    background: #f9a825;
}
.colors .blue {
    background: #1565c0;
}
.colors .key:hover {
    filter: brightness(1.15);
}
.media .rec svg {
    fill: var(--iob-error);
}
.root.no-numbers .numbers,
.root.no-colors .colors,
.root.no-media .media,
.root.no-now .now {
    display: none;
}

/* ---------- lists ---------- */
.lists-col {
    flex-direction: column;
    padding: 0;
    overflow: hidden;
}
.list {
    display: flex;
    flex-direction: column;
    min-height: 0;
    height: 100%;
}
.tabs {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 4px 4px 0;
    border-bottom: 1px solid var(--iob-divider);
}
.tab {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 8px 10px;
    border: none;
    border-bottom: 2px solid transparent;
    background: transparent;
    cursor: pointer;
    color: var(--iob-text-secondary);
    white-space: nowrap;
}
.tab svg {
    width: 18px;
    height: 18px;
}
.tab.active {
    color: var(--iob-primary);
    border-bottom-color: var(--iob-primary);
}
.grow {
    flex: 1;
}
.tools {
    display: flex;
    gap: 6px;
    padding: 8px;
    border-bottom: 1px solid var(--iob-divider);
}
.tools select,
.tools input {
    min-width: 0;
    flex: 1;
    height: 34px;
    padding: 0 8px;
    font: inherit;
    color: inherit;
    background: transparent;
    border: 1px solid var(--iob-divider);
    border-radius: var(--iob-border-radius);
}
.tools select option {
    background: var(--iob-paper);
    color: var(--iob-text);
}
.items {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 4px;
}
.list .empty {
    height: auto;
    padding: 24px 12px;
}
.list .empty.error {
    color: var(--iob-error);
}
.item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 6px 8px;
    border: none;
    border-radius: var(--iob-border-radius);
    background: transparent;
    text-align: left;
    cursor: pointer;
}
.item:hover {
    background: color-mix(in srgb, var(--iob-text) 7%, transparent);
}
.item.current {
    background: color-mix(in srgb, var(--iob-primary) 16%, transparent);
}
.item .logo {
    flex: none;
    width: 54px;
    height: 32px;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--iob-text-secondary);
}
.item .logo img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
}
.item .main {
    flex: 1;
    min-width: 0;
}
.item .title {
    display: block;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.item .sub {
    display: block;
    font-size: 0.86em;
    color: var(--iob-text-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.item .bar {
    margin-top: 4px;
    height: 3px;
}
.item .badge {
    flex: none;
    font-size: 0.78em;
    padding: 1px 6px;
    border-radius: 10px;
    border: 1px solid var(--iob-divider);
    color: var(--iob-text-secondary);
}
.item .badge.recording {
    color: var(--iob-error);
    border-color: var(--iob-error);
}
.item .badge.waiting {
    color: var(--iob-info);
    border-color: var(--iob-info);
}
.item.disabled .main {
    opacity: 0.55;
}
.item .icon-btn {
    width: 34px;
    height: 34px;
    color: var(--iob-text-secondary);
}

/* ---------- dialogs ---------- */
.dialog {
    color: var(--iob-text);
    font-family: var(--iob-font-family);
    font-size: var(--iob-font-size, 14px);
    line-height: 1.4;
}
.dialog.list-dialog {
    height: min(70vh, 640px);
    display: flex;
    flex-direction: column;
}
.menu {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 240px;
}
.menu .text-btn {
    justify-content: flex-start;
    min-height: 44px;
}
.menu .danger {
    color: var(--iob-error);
}
.info-grid {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 4px 16px;
}
.info-grid dt {
    color: var(--iob-text-secondary);
}
.info-grid dd {
    margin: 0;
    overflow-wrap: anywhere;
}
.info h3 {
    margin: 0 0 4px;
    font-size: 1.1em;
}
.info h4 {
    margin: 16px 0 6px;
    font-size: 0.95em;
    color: var(--iob-text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.04em;
}
.info p {
    margin: 4px 0;
    white-space: pre-line;
}
.info .muted {
    color: var(--iob-text-secondary);
}
`;
