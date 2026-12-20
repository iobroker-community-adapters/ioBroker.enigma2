/**
 * The channels, timers and recordings of the receiver. The adapter reads them on request (`sendTo` commands
 * `getBouquets`, `getChannels`, `getTimers`, `getMovies`); `ListStore` keeps them for all panels of one element, a
 * `ListPanel` shows them inline (third column) or in a dialog of the host.
 */
import { CHANNELS_MAX_AGE } from './constants.ts';
import { format, type WordKey } from './i18n.ts';
import { icon, type IconName } from './icons.ts';

/** An option of a `selectSendTo` setting: a bouquet */
export interface Option {
    /** The service reference */
    value: string;
    /** The name */
    label: string;
}

/** A channel of a bouquet, as `getChannels` answers */
export interface Channel extends Option {
    /** Title of the current event */
    event?: string;
    /** Start of the current event in s since 1970 */
    start?: number;
    /** Duration of the current event in s */
    duration?: number;
    /** URL of the picon (OpenWebif only) */
    picon?: string;
}

/** A timer, as `getTimers` answers */
export interface Timer {
    /** Service reference of the channel */
    serviceRef: string;
    /** Name of the channel */
    channel: string;
    /** Title of the event */
    name: string;
    /** Short description of the event */
    description: string;
    /** Start in s since 1970 */
    begin: number;
    /** End in s since 1970 */
    end: number;
    /** 0: waiting, 2: recording, 3: done */
    state: number;
    /** Switched off on the receiver */
    disabled: boolean;
}

/** A recording, as `getMovies` answers */
export interface Movie {
    /** Plays the recording with `command.ZAP` */
    serviceRef: string;
    /** Title of the recording */
    title: string;
    /** Short description */
    description: string;
    /** Name of the channel it was recorded from */
    channel: string;
    /** Start of the recording in s since 1970 */
    time: number;
    /** Length as the receiver formats it, e.g. `90:12` */
    length: string;
}

export type ListKind = 'channels' | 'timers' | 'movies';

interface ListState<T> {
    /** The entries; null while they were never read */
    items: T[] | null;
    /** Why the last request failed */
    error: string;
    /** Whether a request runs */
    loading: boolean;
    /** When the items were read, in ms */
    at: number;
    /** Counts the requests, so that the answer of an older one is dropped */
    request: number;
}

function emptyState<T>(): ListState<T> {
    return { items: null, error: '', loading: false, at: 0, request: 0 };
}

/**
 * The error in an answer of the adapter (`{ error }`), or an empty string
 *
 * @param answer the answer
 */
export function answerError(answer: unknown): string {
    const error = answer && typeof answer === 'object' ? (answer as { error?: unknown }).error : undefined;
    if (error === undefined || error === null || error === '') {
        return '';
    }
    return typeof error === 'string' ? error : JSON.stringify(error);
}

/** Asks the instance with `sendTo` */
export type Ask = (command: string, data?: Record<string, unknown>) => Promise<unknown>;

/** The lists of one instance, shared by all panels of an element */
export class ListStore {
    public bouquets = emptyState<Option>();
    public channels = emptyState<Channel>();
    public timers = emptyState<Timer>();
    public movies = emptyState<Movie>();
    /** The bouquet of the channel list; empty: the first one */
    public bouquet: string;
    readonly #ask: Ask;
    readonly #listeners = new Set<() => void>();
    #notifying = false;

    /**
     * @param ask asks the instance with `sendTo`
     * @param bouquet the bouquet of the channel list; empty: the first one
     */
    public constructor(ask: Ask, bouquet: string) {
        this.#ask = ask;
        this.bouquet = bouquet;
    }

    /**
     * Calls the listener after every change
     *
     * @param listener the listener
     * @returns a function that removes the listener
     */
    public subscribe(listener: () => void): () => void {
        this.#listeners.add(listener);
        return () => this.#listeners.delete(listener);
    }

    /**
     * Calls the listeners once after the current task: a listener may start a request, which changes the store again,
     * and so must not be called while the store changes
     */
    #notify(): void {
        if (this.#notifying) {
            return;
        }
        this.#notifying = true;
        queueMicrotask(() => {
            this.#notifying = false;
            for (const listener of this.#listeners) {
                listener();
            }
        });
    }

    async #load<T>(state: ListState<T>, command: string, data?: Record<string, unknown>): Promise<void> {
        const request = ++state.request;
        state.loading = true;
        state.error = '';
        this.#notify();
        try {
            const answer = await this.#ask(command, data);
            if (request !== state.request) {
                return;
            }
            if (!Array.isArray(answer)) {
                throw new Error(answerError(answer) || 'unexpected answer');
            }
            state.items = answer as T[];
            state.at = Date.now();
        } catch (e) {
            if (request === state.request) {
                state.error = (e as Error).message || String(e);
            }
        } finally {
            if (request === state.request) {
                state.loading = false;
                this.#notify();
            }
        }
    }

    /**
     * Reads a list again
     *
     * @param kind the list
     */
    public reload(kind: ListKind): Promise<void> {
        switch (kind) {
            case 'channels':
                return Promise.all([
                    this.#load(this.bouquets, 'getBouquets'),
                    this.#load(this.channels, 'getChannels', { bouquet: this.bouquet }),
                ]).then(() => undefined);
            case 'timers':
                return this.#load(this.timers, 'getTimers');
            case 'movies':
                return this.#load(this.movies, 'getMovies');
        }
    }

    /**
     * Reads a list that was never read and did not fail
     *
     * @param kind the list
     */
    public ensure(kind: ListKind): void {
        const state = this.#state(kind);
        if (state.items === null && !state.loading && !state.error) {
            void this.reload(kind);
        }
    }

    /**
     * Reads the channels again if they are older than `CHANNELS_MAX_AGE`: their current events have changed
     */
    public refreshEvents(): void {
        if (this.channels.items && !this.channels.loading && Date.now() - this.channels.at > CHANNELS_MAX_AGE) {
            void this.#load(this.channels, 'getChannels', { bouquet: this.bouquet });
        }
    }

    /** Forgets the errors, e.g. when the instance runs again; the visible panels read their lists again */
    public clearErrors(): void {
        for (const state of [this.bouquets, this.channels, this.timers, this.movies]) {
            state.error = '';
        }
        this.#notify();
    }

    /**
     * Shows the channels of another bouquet
     *
     * @param bouquet the service reference of the bouquet; empty: the first one
     */
    public setBouquet(bouquet: string): void {
        if (bouquet !== this.bouquet) {
            this.bouquet = bouquet;
            this.channels.items = null;
            void this.#load(this.channels, 'getChannels', { bouquet });
        }
    }

    #state(kind: ListKind): ListState<unknown> {
        return kind === 'channels' ? this.channels : kind === 'timers' ? this.timers : this.movies;
    }
}

/** What a panel needs of its element */
export interface ListHost {
    /** The lists of the instance */
    store: ListStore;
    /** A text in the language of the system */
    t(key: WordKey): string;
    /** The language of the system, for dates */
    lang(): string;
    /** Whether the lists can be read: the instance runs */
    ready(): boolean;
    /** Whether the element is arranged in the editor of its host: no clicks */
    editMode(): boolean;
    /** The service reference of the current channel */
    currentRef(): string;
    /** Switches to a channel or plays a recording */
    zap(ref: string): void;
    /** Deletes a timer after a question */
    deleteTimer(timer: Timer): void;
}

const TABS: { kind: ListKind; icon: IconName; label: WordKey }[] = [
    { kind: 'channels', icon: 'channels', label: 'channels' },
    { kind: 'timers', icon: 'timers', label: 'timers' },
    { kind: 'movies', icon: 'recordings', label: 'recordings' },
];

/**
 * Escapes a text for HTML
 *
 * @param text the text
 */
export function escapeHtml(text: string | number | null | undefined): string {
    return String(text ?? '').replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);
}

/**
 * The first ten fields of a service reference, in upper case: the name at the end and the case differ between the
 * lists of the receiver
 *
 * @param ref the service reference
 */
export function normalizeRef(ref: string): string {
    return ref.split(':').slice(0, 10).join(':').toUpperCase();
}

/** One list with its tabs (inline) or without (in a dialog) */
export class ListPanel {
    public readonly element: HTMLDivElement;
    readonly #host: ListHost;
    #kind: ListKind;
    #filter = '';
    /** What the items were drawn from: drawn again only when it changes */
    #signature = '';
    /** The items as drawn, by their index in the list */
    #shown: (Channel | Timer | Movie)[] = [];
    #visible = false;
    readonly #observer: IntersectionObserver | null;
    readonly #unsubscribe: () => void;
    readonly #parts: {
        tabs: HTMLElement;
        select: HTMLSelectElement;
        filter: HTMLInputElement;
        items: HTMLElement;
    };

    /**
     * @param host what the panel needs of its element
     * @param kind the list shown first
     * @param withTabs with tabs to show the other lists (inline), or without (in a dialog)
     */
    public constructor(host: ListHost, kind: ListKind, withTabs: boolean) {
        this.#host = host;
        this.#kind = kind;
        this.element = document.createElement('div');
        this.element.className = 'list';
        const tabs = TABS.map(
            tab =>
                `<button type="button" class="tab" data-tab="${tab.kind}" role="tab">${icon(tab.icon)}<span>${escapeHtml(host.t(tab.label))}</span></button>`,
        ).join('');
        const refresh = escapeHtml(host.t('refresh'));
        this.element.innerHTML = `
<div class="tabs" role="tablist">${withTabs ? tabs : ''}<span class="grow"></span><button type="button" class="icon-btn" data-refresh title="${refresh}" aria-label="${refresh}">${icon('refresh')}</button></div>
<div class="tools"><select aria-label="${escapeHtml(host.t('bouquet'))}"></select><input type="search" placeholder="${escapeHtml(host.t('search'))}" aria-label="${escapeHtml(host.t('search'))}"></div>
<div class="items" role="list"></div>`;
        this.#parts = {
            tabs: this.element.querySelector<HTMLElement>('.tabs')!,
            select: this.element.querySelector('select')!,
            filter: this.element.querySelector('input')!,
            items: this.element.querySelector<HTMLElement>('.items')!,
        };
        this.element.addEventListener('click', event => this.#onClick(event));
        this.#parts.filter.addEventListener('input', () => {
            this.#filter = this.#parts.filter.value.trim().toLowerCase();
            this.update();
        });
        this.#parts.select.addEventListener('change', () => host.store.setBouquet(this.#parts.select.value));
        // a picon that does not load (no OpenWebif, a password, HTTPS) gives way to an icon
        this.element.addEventListener(
            'error',
            event => {
                if (event.target instanceof HTMLImageElement) {
                    event.target.parentElement!.innerHTML = icon('tv');
                }
            },
            true,
        );
        this.#unsubscribe = host.store.subscribe(() => this.update());
        // a hidden panel (the third column in a narrow box) reads nothing
        if (typeof IntersectionObserver === 'function') {
            this.#observer = new IntersectionObserver(entries => {
                this.#visible = entries.some(entry => entry.isIntersecting);
                if (this.#visible) {
                    this.update();
                }
            });
            this.#observer.observe(this.element);
        } else {
            this.#observer = null;
            this.#visible = true;
        }
    }

    /** Stops listening to the store */
    public dispose(): void {
        this.#unsubscribe();
        this.#observer?.disconnect();
    }

    /** Draws the panel again if something it shows changed; reads its list when it is visible */
    public update(): void {
        const host = this.#host;
        const store = host.store;
        if (this.#visible && host.ready()) {
            store.ensure(this.#kind);
        }

        for (const tab of this.#parts.tabs.querySelectorAll<HTMLElement>('[data-tab]')) {
            const active = tab.dataset.tab === this.#kind;
            tab.classList.toggle('active', active);
            tab.setAttribute('aria-selected', String(active));
        }
        this.#parts.select.hidden = this.#kind !== 'channels';
        this.#updateBouquets();

        const state =
            this.#kind === 'channels' ? store.channels : this.#kind === 'timers' ? store.timers : store.movies;
        const current = this.#kind === 'channels' ? normalizeRef(host.currentRef()) : '';
        const signature = JSON.stringify([
            this.#kind,
            this.#filter,
            current,
            state.at,
            state.loading,
            state.error,
            host.lang(),
            host.ready(),
        ]);
        if (signature === this.#signature) {
            return;
        }
        this.#signature = signature;

        const items = this.#parts.items;
        if (!host.ready() && !state.items) {
            this.#shown = [];
            items.innerHTML = `<div class="empty">${escapeHtml(host.t('notRunning'))}</div>`;
            return;
        }
        if (state.error) {
            this.#shown = [];
            items.innerHTML = `<div class="empty error">${escapeHtml(format(host.t('listError'), state.error))}</div>`;
            return;
        }
        if (!state.items) {
            this.#shown = [];
            items.innerHTML = `<div class="empty">${escapeHtml(host.t('loading'))}</div>`;
            return;
        }
        const filter = this.#filter;
        const match = (...texts: (string | undefined)[]): boolean =>
            !filter || texts.some(text => text?.toLowerCase().includes(filter));

        if (this.#kind === 'channels') {
            const list = (state.items as Channel[]).filter(channel => match(channel.label, channel.event));
            this.#shown = list;
            items.innerHTML = list.length
                ? list.map((channel, index) => this.#channelHtml(channel, index, current)).join('')
                : `<div class="empty">${escapeHtml(host.t('noChannels'))}</div>`;
        } else if (this.#kind === 'timers') {
            const list = (state.items as Timer[]).filter(timer => match(timer.name, timer.channel, timer.description));
            this.#shown = list;
            items.innerHTML = list.length
                ? list.map((timer, index) => this.#timerHtml(timer, index)).join('')
                : `<div class="empty">${escapeHtml(host.t('noTimers'))}</div>`;
        } else {
            const list = (state.items as Movie[]).filter(movie => match(movie.title, movie.channel, movie.description));
            this.#shown = list;
            items.innerHTML = list.length
                ? list.map((movie, index) => this.#movieHtml(movie, index)).join('')
                : `<div class="empty">${escapeHtml(host.t('noRecordings'))}</div>`;
        }
    }

    #updateBouquets(): void {
        const store = this.#host.store;
        const select = this.#parts.select;
        const bouquets = store.bouquets.items ?? [];
        const key = JSON.stringify([bouquets, store.bouquet]);
        if (select.dataset.key === key) {
            return;
        }
        select.dataset.key = key;
        const options = bouquets.length
            ? bouquets
            : [{ value: store.bouquet, label: store.bouquet ? store.bouquet : this.#host.t('bouquet') }];
        select.innerHTML = options
            .map(option => `<option value="${escapeHtml(option.value)}">${escapeHtml(option.label)}</option>`)
            .join('');
        // an empty setting stands for the first bouquet
        select.value = store.bouquet || options[0]?.value || '';
    }

    #date(seconds: number): string {
        if (!seconds) {
            return '';
        }
        try {
            return new Intl.DateTimeFormat(this.#host.lang(), {
                weekday: 'short',
                day: '2-digit',
                month: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
            }).format(new Date(seconds * 1000));
        } catch {
            return new Date(seconds * 1000).toLocaleString();
        }
    }

    #time(seconds: number): string {
        try {
            return new Intl.DateTimeFormat(this.#host.lang(), { hour: '2-digit', minute: '2-digit' }).format(
                new Date(seconds * 1000),
            );
        } catch {
            return new Date(seconds * 1000).toLocaleTimeString();
        }
    }

    #channelHtml(channel: Channel, index: number, current: string): string {
        const isCurrent = !!current && normalizeRef(channel.value) === current;
        const logo = channel.picon ? `<img src="${escapeHtml(channel.picon)}" alt="" loading="lazy">` : icon('tv');
        let sub = '';
        let bar = '';
        if (channel.event) {
            sub = channel.start ? `${this.#time(channel.start)} ${channel.event}` : channel.event;
            if (channel.start && channel.duration) {
                const percent = Math.min(
                    100,
                    Math.max(0, ((Date.now() / 1000 - channel.start) / channel.duration) * 100),
                );
                bar = `<span class="bar"><i style="width: ${percent.toFixed(0)}%"></i></span>`;
            }
        }
        const title = escapeHtml(`${this.#host.t('zap')}: ${channel.label}`);
        return `<button type="button" class="item${isCurrent ? ' current' : ''}" data-index="${index}" role="listitem" title="${title}"${isCurrent ? ' aria-current="true"' : ''}>
<span class="logo">${logo}</span><span class="main"><span class="title">${escapeHtml(channel.label)}</span>${sub ? `<span class="sub">${escapeHtml(sub)}</span>` : ''}${bar}</span></button>`;
    }

    #timerHtml(timer: Timer, index: number): string {
        const host = this.#host;
        const minutes =
            timer.end > timer.begin ? format(host.t('minutes'), Math.round((timer.end - timer.begin) / 60)) : '';
        const sub = [timer.channel, this.#date(timer.begin), minutes].filter(Boolean).join(' · ');
        let badge: string;
        if (timer.disabled) {
            badge = `<span class="badge">${escapeHtml(host.t('timerDisabled'))}</span>`;
        } else if (timer.state === 2) {
            badge = `<span class="badge recording">${escapeHtml(host.t('recording'))}</span>`;
        } else if (timer.state === 3) {
            badge = `<span class="badge">${escapeHtml(host.t('timerDone'))}</span>`;
        } else {
            badge = `<span class="badge waiting">${escapeHtml(host.t('timerWaiting'))}</span>`;
        }
        const label = escapeHtml(host.t('deleteTimer'));
        return `<div class="item${timer.disabled ? ' disabled' : ''}" role="listitem">
<span class="main"><span class="title">${escapeHtml(timer.name || timer.channel)}</span><span class="sub">${escapeHtml(sub)}</span></span>${badge}
<button type="button" class="icon-btn" data-delete="${index}" title="${label}" aria-label="${label}">${icon('delete')}</button></div>`;
    }

    #movieHtml(movie: Movie, index: number): string {
        const sub = [movie.channel, this.#date(movie.time), movie.length].filter(Boolean).join(' · ');
        const title = escapeHtml(`${this.#host.t('play')}: ${movie.title}`);
        return `<button type="button" class="item" data-index="${index}" role="listitem" title="${title}">
<span class="logo">${icon('play')}</span><span class="main"><span class="title">${escapeHtml(movie.title || movie.serviceRef)}</span><span class="sub">${escapeHtml(sub)}</span></span></button>`;
    }

    #onClick(event: Event): void {
        const target = event.target instanceof Element ? event.target : null;
        if (!target) {
            return;
        }
        const tab = target.closest<HTMLElement>('[data-tab]');
        if (tab) {
            this.#kind = tab.dataset.tab as ListKind;
            this.update();
            return;
        }
        if (target.closest('[data-refresh]')) {
            if (this.#host.ready()) {
                void this.#host.store.reload(this.#kind);
            }
            return;
        }
        if (this.#host.editMode()) {
            return;
        }
        const remove = target.closest<HTMLElement>('[data-delete]');
        if (remove) {
            const timer = this.#shown[Number(remove.dataset.delete)] as Timer | undefined;
            if (timer) {
                this.#host.deleteTimer(timer);
            }
            return;
        }
        const item = target.closest<HTMLElement>('.item[data-index]');
        if (item) {
            const entry = this.#shown[Number(item.dataset.index)];
            if (entry && this.#kind === 'channels') {
                this.#host.zap((entry as Channel).value);
            } else if (entry && this.#kind === 'movies') {
                this.#host.zap((entry as Movie).serviceRef);
            }
        }
    }
}

/** The labels of the tabs, for the titles of the dialogs */
export const LIST_TITLES: Record<ListKind, WordKey> = {
    channels: 'channels',
    timers: 'timers',
    movies: 'recordings',
};
