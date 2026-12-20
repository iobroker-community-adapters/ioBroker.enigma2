/**
 * `<iob-enigma2-remote>`: controls an enigma2 receiver of the adapter enigma2, for every host of web components
 * (admin, vis-2, devices, Aura).
 *
 * It shows the receiver with its channel and picon, the current and the next programme, the volume, a complete
 * remote control (navigation, numbers, colour keys, playback) and the power options. Wide enough (e.g. the tab of
 * the adapter in admin), it lists the channels of a bouquet, the timers and the recordings beside it; narrower, they
 * open as dialogs.
 *
 * A key writes a state of the instance with ack=false, like a script: its key code into `command.REMOTE-CONTROL`,
 * the volume into `command.SET_VOLUME` or `command.VOLUME_UP`/`VOLUME_DOWN`, a channel or a recording into
 * `command.ZAP`, a power option into `main_command.*`, a message into `Message.*`. The lists come from the adapter
 * (`sendTo` commands `getBouquets`, `getChannels`, `getTimers`, `deleteTimer`, `getMovies`).
 */
import { defineWebComponent, getThemeCssVariables, IobWebComponent } from '@iobroker/web-components/element';
import { ADAPTER, KEY, MESSAGE_TYPES, SEND_TO_TIMEOUT, TAG } from './constants.ts';
import { format, WORDS, type WordKey } from './i18n.ts';
import { icon, type IconName } from './icons.ts';
import { answerError, escapeHtml, LIST_TITLES, ListPanel, ListStore, type ListKind, type Timer } from './lists.ts';
import { STYLES } from './styles.ts';

interface RemoteSettings {
    [key: string]: string | number | boolean | undefined;
    /** e.g. `enigma2.0` */
    instance?: string;
    /** The bouquet of the channel list; empty: the first one */
    bouquet?: string;
    showNowPlaying?: boolean;
    showNumbers?: boolean;
    showColorKeys?: boolean;
    showMediaKeys?: boolean;
    showLists?: boolean;
    confirmPower?: boolean;
}

type KeyName = keyof typeof KEY;

/** The event that closes an element dialog of the host (`DIALOG_CLOSE_EVENT` of `@iobroker/web-components`) */
const DIALOG_CLOSE_EVENT = 'iob-dialog-close';

/** The states of the instance the element shows, below `<instance>.` */
const STATES = [
    'enigma2-CONNECTION',
    'enigma2.STANDBY',
    'enigma2.CHANNEL',
    'enigma2.CHANNEL_SERVICEREFERENCE',
    'enigma2.CHANNEL_PICON',
    'enigma2.PROGRAMM',
    'enigma2.PROGRAMM_AFTER',
    'enigma2.EVENTDESCRIPTION',
    'enigma2.EVENT_TIME_START',
    'enigma2.EVENT_TIME_END',
    'enigma2.EVENT_PROGRESS_PERCENT',
    'enigma2.EVENTREMAINING_MIN',
    'enigma2.VOLUME',
    'enigma2.MUTED',
    'enigma2.isRecording',
    'enigma2.Timer_is_set',
    'enigma2.MODEL',
] as const;

type StateName = (typeof STATES)[number];

/** The power options: the button of `main_command` and whether it asks first */
const POWER_OPTIONS: { action: string; label: WordKey; icon: IconName; confirm?: WordKey; danger?: boolean }[] = [
    { action: 'WAKEUP_FROM_STANDBY', label: 'wakeUp', icon: 'power' },
    { action: 'STANDBY', label: 'standby', icon: 'moon' },
    { action: 'RESTART_GUI', label: 'restartGui', icon: 'restart', confirm: 'reallyRestartGui' },
    { action: 'REBOOT', label: 'reboot', icon: 'refresh', confirm: 'reallyReboot', danger: true },
    { action: 'DEEP_STANDBY', label: 'deepStandby', icon: 'power', confirm: 'reallyDeepStandby', danger: true },
];

/**
 * The instance of the settings, e.g. `enigma2.0`, or an empty string if it is not valid
 *
 * @param settings the settings
 */
function instanceOf(settings: RemoteSettings): string {
    const instance = String(settings.instance || `${ADAPTER}.0`)
        .trim()
        .replace(/^system\.adapter\./, '');
    return /^[a-z0-9][a-z0-9._-]*\.\d+$/i.test(instance) ? instance : '';
}

class Enigma2Remote extends IobWebComponent<RemoteSettings> {
    readonly #shadow: ShadowRoot;
    /** The parts that change, after the element was built */
    #parts: {
        root: HTMLElement;
        layout: HTMLElement;
        banner: HTMLElement;
        picon: HTMLElement;
        channel: HTMLElement;
        stateDot: HTMLElement;
        stateText: HTMLElement;
        rec: HTMLElement;
        timer: HTMLElement;
        model: HTMLElement;
        power: HTMLElement;
        program: HTMLElement;
        desc: HTMLElement;
        start: HTMLElement;
        end: HTMLElement;
        progress: HTMLElement;
        remaining: HTMLElement;
        next: HTMLElement;
        nextTitle: HTMLElement;
        mute: HTMLElement;
        slider: HTMLInputElement;
        volume: HTMLElement;
    } | null = null;
    /** What the element was built for: language and instance */
    #builtFor = '';
    #store: ListStore | null = null;
    #panel: ListPanel | null = null;
    #piconUrl: string | null = null;
    /** While the user drags the volume slider, the state does not move it */
    #dragging = false;
    #wasAlive: boolean | undefined;
    #lastProgram: unknown;

    public constructor() {
        super();
        this.#shadow = this.attachShadow({ mode: 'open' });
        this.#shadow.addEventListener('click', event => this.#onClick(event));
        this.#shadow.addEventListener('pointerdown', event => {
            if (event.target instanceof HTMLInputElement && event.target.type === 'range') {
                this.#dragging = true;
            }
        });
        this.#shadow.addEventListener('input', event => {
            if (event.target instanceof HTMLInputElement && event.target.type === 'range' && this.#parts) {
                this.#parts.volume.textContent = event.target.value;
            }
        });
        this.#shadow.addEventListener('change', event => {
            if (event.target instanceof HTMLInputElement && event.target.type === 'range') {
                this.#dragging = false;
                void this.#write('command.SET_VOLUME', Number(event.target.value), event.target);
            }
        });
        // the picon of the receiver is not reachable from every browser (HTTPS, password)
        this.#shadow.addEventListener(
            'error',
            event => {
                if (event.target instanceof HTMLImageElement && event.target.parentElement === this.#parts?.picon) {
                    this.#parts.picon.innerHTML = icon('tv');
                }
            },
            true,
        );
    }

    protected override getStateIds(settings: RemoteSettings): string[] {
        const instance = instanceOf(settings);
        if (!instance) {
            return [];
        }
        return [`system.adapter.${instance}.alive`, ...STATES.map(name => `${instance}.${name}`)];
    }

    // ---------- helpers ----------

    #t(key: WordKey): string {
        return this.text(WORDS[key]);
    }

    #val(name: StateName): ioBroker.StateValue | undefined {
        const instance = instanceOf(this.settings);
        return instance ? this.states[`${instance}.${name}`]?.val : undefined;
    }

    #alive(): boolean {
        const instance = instanceOf(this.settings);
        return !!instance && this.states[`system.adapter.${instance}.alive`]?.val === true;
    }

    /**
     * Writes a state of the instance and lets the button show whether it worked
     *
     * @param name ID below the instance, e.g. `command.REMOTE-CONTROL`
     * @param val the value
     * @param button the button that was pressed
     */
    #write(name: string, val: ioBroker.StateValue, button?: Element | null): Promise<boolean> {
        const instance = instanceOf(this.settings);
        if (!instance || this.editMode) {
            return Promise.resolve(false);
        }
        return this.setState(`${instance}.${name}`, val).then(
            () => {
                this.#flash(button, 'sent');
                return true;
            },
            () => {
                this.#flash(button, 'failed');
                return false;
            },
        );
    }

    #flash(button: Element | null | undefined, className: 'sent' | 'failed'): void {
        if (!button) {
            return;
        }
        button.classList.remove('sent', 'failed');
        // restart the animation
        void (button as HTMLElement).offsetWidth;
        button.classList.add(className);
    }

    /**
     * Asks the instance with `sendTo`, at most `SEND_TO_TIMEOUT` ms
     *
     * @param command the command
     * @param data what the command needs
     */
    async #ask(command: string, data?: Record<string, unknown>): Promise<unknown> {
        const socket = this.socket;
        const instance = instanceOf(this.settings);
        if (!socket || !instance || !this.#alive()) {
            throw new Error(this.#t('notRunning'));
        }
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            return await Promise.race([
                socket.sendTo(instance, command, data ?? {}),
                new Promise((_resolve, reject) => {
                    timer = setTimeout(() => reject(new Error(this.#t('noAnswer'))), SEND_TO_TIMEOUT);
                }),
            ]);
        } finally {
            clearTimeout(timer);
        }
    }

    /**
     * A dialog content: an element with its own shadow root and the theme, which the host frames
     *
     * @param className class of the content
     */
    #dialogContent(className: string): { element: HTMLElement; root: HTMLElement } {
        const element = document.createElement('div');
        // the host moves the element out of this one: the theme must come along
        for (const [name, value] of Object.entries(getThemeCssVariables(this.theme))) {
            element.style.setProperty(name, value);
        }
        const shadow = element.attachShadow({ mode: 'open' });
        shadow.innerHTML = `<style>${STYLES}</style><div class="dialog ${className}"></div>`;
        return { element, root: shadow.querySelector<HTMLElement>('.dialog')! };
    }

    /**
     * Asks the user to confirm
     *
     * @param text the question
     * @returns true if the user confirmed
     */
    async #confirm(text: string): Promise<boolean> {
        const result = await this.openDialog({
            title: this.#t('confirm'),
            form: { type: 'panel', items: { _question: { type: 'staticText', text } } },
            width: 460,
        });
        return result !== null;
    }

    // ---------- drawing ----------

    protected override render(): void {
        const instance = instanceOf(this.settings);
        if (!instance) {
            this.#parts = null;
            this.#builtFor = '';
            this.#shadow.innerHTML = `<style>${STYLES}</style><div class="root"><div class="empty"></div></div>`;
            this.#shadow.querySelector('.empty')!.textContent = this.#t('selectInstance');
            return;
        }
        const builtFor = `${this.systemLang}|${instance}`;
        if (!this.#parts || this.#builtFor !== builtFor) {
            this.#build();
            this.#builtFor = builtFor;
        }
        const parts = this.#parts!;
        const settings = this.settings;

        parts.root.classList.toggle('edit', this.editMode);
        parts.root.classList.toggle('no-now', settings.showNowPlaying === false);
        parts.root.classList.toggle('no-numbers', settings.showNumbers === false);
        parts.root.classList.toggle('no-colors', settings.showColorKeys === false);
        parts.root.classList.toggle('no-media', settings.showMediaKeys === false);
        const showLists = settings.showLists !== false;
        parts.layout.classList.toggle('with-lists', showLists);
        for (const element of parts.root.querySelectorAll<HTMLElement>('.list-buttons, .lists-col')) {
            element.hidden = !showLists;
        }

        // instance and receiver
        const alive = this.#alive();
        const connected = this.#val('enigma2-CONNECTION') === true;
        const standby = this.#val('enigma2.STANDBY') === true;
        const known = this.states[`system.adapter.${instance}.alive`] !== undefined;
        parts.banner.hidden = !known || (alive && connected);
        parts.banner.classList.toggle('error', !alive);
        parts.banner.textContent = this.#t(alive ? 'offline' : 'notRunning');

        const on = alive && connected && !standby;
        parts.stateDot.className = `dot ${!alive || !connected ? 'offline' : standby ? 'standby' : 'on'}`;
        parts.stateText.textContent = this.#t(
            !alive ? 'notRunning' : !connected ? 'offline' : standby ? 'inStandby' : 'on',
        );
        parts.power.classList.toggle('on', on);
        parts.rec.hidden = this.#val('enigma2.isRecording') !== true;
        parts.timer.hidden = this.#val('enigma2.Timer_is_set') !== true;
        const model = String(this.#val('enigma2.MODEL') ?? '');
        parts.model.hidden = !model;
        parts.model.textContent = model;
        parts.channel.textContent =
            String(this.#val('enigma2.CHANNEL') || '') || (standby ? this.#t('inStandby') : this.#t('receiver'));

        const picon = String(this.#val('enigma2.CHANNEL_PICON') || '');
        if (picon !== this.#piconUrl) {
            this.#piconUrl = picon;
            parts.picon.innerHTML = picon ? `<img src="${escapeHtml(picon)}" alt="">` : icon('tv');
        }

        // programme
        const program = String(this.#val('enigma2.PROGRAMM') || '');
        parts.program.textContent = program || this.#t('noProgram');
        parts.desc.textContent = String(this.#val('enigma2.EVENTDESCRIPTION') || '');
        parts.desc.hidden = !program || !parts.desc.textContent;
        const start = String(this.#val('enigma2.EVENT_TIME_START') || '');
        const end = String(this.#val('enigma2.EVENT_TIME_END') || '');
        parts.start.textContent = start;
        parts.end.textContent = end;
        parts.start.parentElement!.hidden = !program || (!start && !end);
        const percent = Math.min(100, Math.max(0, Number(this.#val('enigma2.EVENT_PROGRESS_PERCENT')) || 0));
        parts.progress.style.width = `${percent}%`;
        const remaining = Number(this.#val('enigma2.EVENTREMAINING_MIN'));
        parts.remaining.hidden = !program || !Number.isFinite(remaining) || remaining <= 0;
        parts.remaining.textContent = format(this.#t('minutesLeft'), remaining);
        const next = String(this.#val('enigma2.PROGRAMM_AFTER') || '');
        parts.next.hidden = !next;
        parts.nextTitle.textContent = next;

        // volume
        const muted = this.#val('enigma2.MUTED') === true;
        parts.mute.innerHTML = icon(muted ? 'volumeOff' : 'volumeUp');
        parts.mute.classList.toggle('muted', muted);
        parts.mute.setAttribute('aria-pressed', String(muted));
        const volume = Number(this.#val('enigma2.VOLUME'));
        if (!this.#dragging && Number.isFinite(volume)) {
            parts.slider.value = String(volume);
            parts.volume.textContent = String(volume);
        }

        // lists
        const store = this.#store!;
        if (settings.bouquet !== undefined && (settings.bouquet || '') !== store.bouquet) {
            store.setBouquet(settings.bouquet || '');
        }
        if (alive && this.#wasAlive === false) {
            // the instance runs again: what failed is read again
            store.clearErrors();
        }
        this.#wasAlive = alive;
        if (program !== this.#lastProgram) {
            this.#lastProgram = program;
            store.refreshEvents();
        }
        this.#panel?.update();
    }

    /** Builds the static part of the element, with the labels in the language of the system */
    #build(): void {
        this.#panel?.dispose();
        this.#store = new ListStore((command, data) => this.#ask(command, data), String(this.settings.bouquet || ''));
        this.#piconUrl = null;

        const t = (key: WordKey): string => escapeHtml(this.#t(key));
        const key = (name: KeyName, label: WordKey, content: string, className = 'key'): string =>
            `<button type="button" class="${className}" data-key="${name}" title="${t(label)}" aria-label="${t(label)}">${content}</button>`;
        const action = (name: string, label: WordKey, iconName: IconName, className = 'icon-btn'): string =>
            `<button type="button" class="${className}" data-action="${name}" title="${t(label)}" aria-label="${t(label)}">${icon(iconName)}</button>`;
        const textAction = (name: string, label: WordKey, iconName: IconName): string =>
            `<button type="button" class="text-btn" data-action="${name}">${icon(iconName)}<span>${t(label)}</span></button>`;

        this.#shadow.innerHTML = `<style>${STYLES}</style>
<div class="root"><div class="layout">
    <div class="banner" role="status" hidden></div>
    <div class="col">
        <section class="card status">
            <div class="head">
                <div class="picon"></div>
                <div class="titles">
                    <div class="channel"></div>
                    <div class="chips">
                        <span class="chip"><i class="dot"></i><span class="state-text"></span></span>
                        <span class="chip rec" hidden>${icon('record')}${t('recording')}</span>
                        <span class="chip timer" hidden>${icon('timers')}${t('timerSet')}</span>
                        <span class="chip model" hidden></span>
                    </div>
                </div>
                ${action('power', 'power', 'power', 'icon-btn power')}
                ${action('power-menu', 'powerMenu', 'more')}
            </div>
            <div class="now">
                <div class="program-row"><div class="program"></div>${action('program-info', 'programInfo', 'info')}</div>
                <div class="desc"></div>
                <div class="progress"><span class="start"></span><span class="bar"><i></i></span><span class="end"></span></div>
                <div class="remaining"></div>
                <div class="next"><span class="label">${t('next')}:</span><span class="next-title"></span></div>
            </div>
        </section>
        <section class="card volume" aria-label="${t('volume')}">
            ${action('mute', 'mute', 'volumeUp')}
            ${action('volume-down', 'volumeDown', 'volumeDown')}
            <input type="range" min="0" max="100" step="1" aria-label="${t('volume')}">
            ${action('volume-up', 'volumeUp', 'volumeUp')}
            <span class="value"></span>
        </section>
        <section class="card actions">
            ${textAction('message', 'message', 'message')}
            ${textAction('device-info', 'receiver', 'info')}
            ${textAction('refresh', 'refresh', 'refresh')}
            <span class="list-buttons">
                ${textAction('list-channels', 'channels', 'channels')}
                ${textAction('list-timers', 'timers', 'timers')}
                ${textAction('list-movies', 'recordings', 'recordings')}
            </span>
        </section>
    </div>
    <div class="col">
        <section class="card remote">
            <div class="row">
                ${key('TV', 'tv', 'TV')}${key('RADIO', 'radio', 'RADIO')}${key('VIDEO', 'pvr', 'PVR')}${key('AUDIO', 'audio', 'AUDIO')}${key('TEXT', 'text', 'TEXT')}
            </div>
            <div class="nav">
                ${key('MENU', 'menu', 'MENU', 'key corner')}${key('UP', 'up', icon('up'), 'key arrow')}${key('INFO', 'info', 'INFO', 'key corner')}
                ${key('LEFT', 'left', icon('left'), 'key arrow')}${key('OK', 'ok', t('ok'), 'key ok')}${key('RIGHT', 'right', icon('right'), 'key arrow')}
                ${key('EXIT', 'exit', 'EXIT', 'key corner')}${key('DOWN', 'down', icon('down'), 'key arrow')}${key('EPG', 'epg', 'EPG', 'key corner')}
            </div>
            <div class="row">
                ${key('CHANNEL_DOWN', 'channelDown', `${icon('down')}CH`)}${key('CHANNEL_UP', 'channelUp', `CH${icon('up')}`)}
            </div>
            <div class="row colors">
                ${key('RED', 'red', '', 'key red')}${key('GREEN', 'green', '', 'key green')}${key('YELLOW', 'yellow', '', 'key yellow')}${key('BLUE', 'blue', '', 'key blue')}
            </div>
            <div class="numbers">
                ${(['KEY_1', 'KEY_2', 'KEY_3', 'KEY_4', 'KEY_5', 'KEY_6', 'KEY_7', 'KEY_8', 'KEY_9'] as const)
                    .map((name, index) => `<button type="button" class="key" data-key="${name}">${index + 1}</button>`)
                    .join('')}
                <span></span><button type="button" class="key" data-key="KEY_0">0</button><span></span>
            </div>
            <div class="row media">
                ${key('REWIND', 'rewind', icon('rewind'))}${key('PLAY_PAUSE', 'playPause', icon('playPause'))}${key('FAST_FORWARD', 'fastForward', icon('fastForward'))}${key('STOP', 'stop', icon('stop'))}${key('RECORD', 'record', icon('record'), 'key rec')}
            </div>
        </section>
    </div>
    <section class="card lists-col"></section>
</div></div>`;

        const part = (selector: string): HTMLElement => this.#shadow.querySelector<HTMLElement>(selector)!;
        this.#parts = {
            root: part('.root'),
            layout: part('.layout'),
            banner: part('.banner'),
            picon: part('.picon'),
            channel: part('.channel'),
            stateDot: part('.dot'),
            stateText: part('.state-text'),
            rec: part('.chip.rec'),
            timer: part('.chip.timer'),
            model: part('.chip.model'),
            power: part('.power'),
            program: part('.program'),
            desc: part('.desc'),
            start: part('.progress .start'),
            end: part('.progress .end'),
            progress: part('.progress .bar > i'),
            remaining: part('.remaining'),
            next: part('.next'),
            nextTitle: part('.next-title'),
            mute: part('[data-action="mute"]'),
            slider: this.#shadow.querySelector<HTMLInputElement>('input[type="range"]')!,
            volume: part('.volume .value'),
        };
        this.#panel = new ListPanel(this.#listHost(), 'channels', true);
        part('.lists-col').appendChild(this.#panel.element);
    }

    #listHost(): ConstructorParameters<typeof ListPanel>[0] {
        return {
            store: this.#store!,
            t: key => this.#t(key),
            lang: () => this.systemLang,
            ready: () => this.#alive(),
            editMode: () => this.editMode,
            currentRef: () => String(this.#val('enigma2.CHANNEL_SERVICEREFERENCE') || ''),
            zap: ref => void this.#write('command.ZAP', ref),
            deleteTimer: timer => void this.#deleteTimer(timer),
        };
    }

    // ---------- actions ----------

    #onClick(event: Event): void {
        if (this.editMode) {
            return;
        }
        const target = event.target instanceof Element ? event.target : null;
        const keyButton = target?.closest<HTMLElement>('button[data-key]');
        if (keyButton) {
            const code = KEY[keyButton.dataset.key as KeyName];
            if (code !== undefined) {
                void this.#write('command.REMOTE-CONTROL', code, keyButton);
            }
            return;
        }
        const actionButton = target?.closest<HTMLElement>('button[data-action]');
        if (!actionButton) {
            return;
        }
        switch (actionButton.dataset.action) {
            case 'power':
                void this.#write(
                    this.#val('enigma2.STANDBY') === true ? 'main_command.WAKEUP_FROM_STANDBY' : 'main_command.STANDBY',
                    true,
                    actionButton,
                );
                break;
            case 'power-menu':
                void this.#powerMenu();
                break;
            case 'mute':
                void this.#write('command.MUTE_TOGGLE', true, actionButton);
                break;
            case 'volume-down':
                void this.#write('command.VOLUME_DOWN', true, actionButton);
                break;
            case 'volume-up':
                void this.#write('command.VOLUME_UP', true, actionButton);
                break;
            case 'refresh':
                void this.#write('enigma2.Update', true, actionButton);
                break;
            case 'program-info':
                void this.#programInfo();
                break;
            case 'device-info':
                void this.#deviceInfo();
                break;
            case 'message':
                void this.#message();
                break;
            case 'list-channels':
                void this.#listDialog('channels');
                break;
            case 'list-timers':
                void this.#listDialog('timers');
                break;
            case 'list-movies':
                void this.#listDialog('movies');
                break;
        }
    }

    /** The power options in a dialog; the dangerous ones are confirmed */
    async #powerMenu(): Promise<void> {
        const { element, root } = this.#dialogContent('menu');
        const standby = this.#val('enigma2.STANDBY') === true;
        root.innerHTML = POWER_OPTIONS.filter(option => option.action !== (standby ? 'STANDBY' : 'WAKEUP_FROM_STANDBY'))
            .map(
                option =>
                    `<button type="button" class="text-btn${option.danger ? ' danger' : ''}" data-option="${option.action}">${icon(option.icon)}<span>${escapeHtml(this.#t(option.label))}</span></button>`,
            )
            .join('');
        root.addEventListener('click', event => {
            const button = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-option]') : null;
            if (button) {
                element.dispatchEvent(
                    new CustomEvent(DIALOG_CLOSE_EVENT, {
                        detail: button.dataset.option,
                        bubbles: true,
                        composed: true,
                    }),
                );
            }
        });
        const chosen = await this.openDialog({ title: this.#t('powerMenu'), element, width: 320 });
        const option = POWER_OPTIONS.find(entry => entry.action === chosen);
        if (!option) {
            return;
        }
        if (option.confirm && this.settings.confirmPower !== false && !(await this.#confirm(this.#t(option.confirm)))) {
            return;
        }
        await this.#write(`main_command.${option.action}`, true, this.#parts?.power);
    }

    /**
     * Reads states of the instance once, for a dialog
     *
     * @param names IDs below the instance
     * @returns the values that are not empty, by ID
     */
    async #read(names: string[]): Promise<Record<string, string>> {
        const instance = instanceOf(this.settings);
        const socket = this.socket;
        const values: Record<string, string> = {};
        if (!socket || !instance) {
            return values;
        }
        await Promise.all(
            names.map(async name => {
                try {
                    const state = await socket.getState(`${instance}.${name}`);
                    if (state && state.val !== null && state.val !== undefined && state.val !== '') {
                        values[name] = String(state.val);
                    }
                } catch {
                    // a state that does not exist is left out
                }
            }),
        );
        return values;
    }

    /** The current and the next programme with their long descriptions */
    async #programInfo(): Promise<void> {
        const values = await this.#read([
            'enigma2.PROGRAMM',
            'enigma2.EVENTDESCRIPTION',
            'enigma2.PROGRAMM_INFO',
            'enigma2.EVENT_TIME_START',
            'enigma2.EVENT_TIME_END',
            'enigma2.EVENTDURATION_MIN',
            'enigma2.PROGRAMM_AFTER',
            'enigma2.PROGRAMM_AFTER_INFO',
            'enigma2.CHANNEL',
        ]);
        const { element, root } = this.#dialogContent('info');
        const times = [values['enigma2.EVENT_TIME_START'], values['enigma2.EVENT_TIME_END']]
            .filter(Boolean)
            .join(' · ');
        const duration = values['enigma2.EVENTDURATION_MIN']
            ? format(this.#t('minutes'), values['enigma2.EVENTDURATION_MIN'])
            : '';
        const meta = [values['enigma2.CHANNEL'], times, duration].filter(Boolean).join(' · ');
        let html = `<h3>${escapeHtml(values['enigma2.PROGRAMM'] || this.#t('noProgram'))}</h3>`;
        if (meta) {
            html += `<p class="muted">${escapeHtml(meta)}</p>`;
        }
        if (values['enigma2.EVENTDESCRIPTION']) {
            html += `<p><b>${escapeHtml(values['enigma2.EVENTDESCRIPTION'])}</b></p>`;
        }
        if (values['enigma2.PROGRAMM_INFO']) {
            html += `<p>${escapeHtml(values['enigma2.PROGRAMM_INFO'])}</p>`;
        }
        if (values['enigma2.PROGRAMM_AFTER']) {
            html += `<h4>${escapeHtml(this.#t('next'))}</h4><p><b>${escapeHtml(values['enigma2.PROGRAMM_AFTER'])}</b></p>`;
            if (values['enigma2.PROGRAMM_AFTER_INFO']) {
                html += `<p>${escapeHtml(values['enigma2.PROGRAMM_AFTER_INFO'])}</p>`;
            }
        }
        root.innerHTML = html;
        await this.openDialog({ title: this.#t('programInfo'), element, width: 600 });
    }

    /** The receiver: model, web interface, network, hard disks and the last answer to a message */
    async #deviceInfo(): Promise<void> {
        const values = await this.#read([
            'enigma2.MODEL',
            'enigma2.WEB_IF_VERSION',
            'enigma2.BOX_IP',
            'enigma2.NETWORK',
            'enigma2.HDD_CAPACITY',
            'enigma2.HDD_FREE',
            'enigma2.HDD2_CAPACITY',
            'enigma2.HDD2_FREE',
            'enigma2.MESSAGE_ANSWER',
        ]);
        const rows: [string, string | undefined][] = [
            [this.#t('model'), values['enigma2.MODEL']],
            [this.#t('webif'), values['enigma2.WEB_IF_VERSION']],
            [this.#t('ip'), values['enigma2.BOX_IP']],
            [this.#t('network'), values['enigma2.NETWORK']],
        ];
        for (const [prefix, label] of [
            ['HDD', this.#t('hdd')],
            ['HDD2', `${this.#t('hdd')} 2`],
        ]) {
            const capacity = values[`enigma2.${prefix}_CAPACITY`];
            if (capacity) {
                rows.push([label, format(this.#t('free'), values[`enigma2.${prefix}_FREE`] ?? '?', capacity)]);
            }
        }
        rows.push([this.#t('lastAnswer'), values['enigma2.MESSAGE_ANSWER']]);
        const { element, root } = this.#dialogContent('info');
        root.innerHTML = `<dl class="info-grid">${rows
            .filter(([, value]) => value)
            .map(([label, value]) => `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd>`)
            .join('')}</dl>`;
        await this.openDialog({ title: this.#t('receiver'), element, width: 480 });
    }

    /** Shows a message on the TV: type and display time first, then the text, which sends it */
    async #message(): Promise<void> {
        const current = await this.#read(['Message.Type', 'Message.Timeout']);
        const typeLabels: WordKey[] = ['typeYesNo', 'typeInfo', 'message', 'typeAttention'];
        const result = await this.openDialog({
            title: this.#t('sendMessage'),
            form: {
                type: 'panel',
                items: {
                    text: { type: 'text', label: this.#t('messageText'), minRows: 3 },
                    msgType: {
                        type: 'select',
                        label: this.#t('messageType'),
                        options: MESSAGE_TYPES.map(value => ({
                            value: String(value),
                            label: this.#t(typeLabels[value]),
                        })),
                    },
                    timeout: { type: 'number', label: this.#t('timeout'), min: 0, max: 3600 },
                },
            },
            data: {
                text: '',
                msgType: current['Message.Type'] ?? '1',
                timeout: Number(current['Message.Timeout'] ?? 15),
            },
            width: 520,
        });
        const text = String(result?.text ?? '').trim();
        if (!result || !text) {
            return;
        }
        const button = this.#shadow.querySelector('[data-action="message"]');
        const type = Number(result.msgType);
        const timeout = Number(result.timeout);
        if (
            (Number.isFinite(type) && !(await this.#write('Message.Type', type))) ||
            (Number.isFinite(timeout) && !(await this.#write('Message.Timeout', timeout)))
        ) {
            this.#flash(button, 'failed');
            return;
        }
        await this.#write('Message.Text', text, button);
    }

    /**
     * A list in a dialog, for a box too narrow for the third column
     *
     * @param kind the list
     */
    async #listDialog(kind: ListKind): Promise<void> {
        const { element, root } = this.#dialogContent('list-dialog');
        const panel = new ListPanel(this.#listHost(), kind, false);
        root.appendChild(panel.element);
        panel.update();
        try {
            await this.openDialog({ title: this.#t(LIST_TITLES[kind]), element, width: 640 });
        } finally {
            panel.dispose();
        }
    }

    /**
     * Deletes a timer after a question
     *
     * @param timer the timer
     */
    async #deleteTimer(timer: Timer): Promise<void> {
        if (!(await this.#confirm(format(this.#t('reallyDeleteTimer'), timer.name || timer.channel)))) {
            return;
        }
        const store = this.#store;
        try {
            const answer = await this.#ask('deleteTimer', {
                serviceRef: timer.serviceRef,
                begin: timer.begin,
                end: timer.end,
            });
            if (!answer || typeof answer !== 'object') {
                throw new Error('unexpected answer');
            }
            const error = answerError(answer);
            if (error) {
                throw new Error(error);
            }
        } catch (e) {
            await this.openDialog({
                title: this.#t('deleteTimer'),
                form: { type: 'panel', items: { _error: { type: 'staticText', text: (e as Error).message } } },
                width: 460,
            });
        }
        await store?.reload('timers');
    }
}

defineWebComponent(TAG, Enigma2Remote);
