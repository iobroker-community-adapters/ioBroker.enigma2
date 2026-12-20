/*
 * ioBroker adapter for enigma2 receivers (VU+, Dreambox, EDISON, ...)
 */
import * as http from 'node:http';
import * as utils from '@iobroker/adapter-core';
import { Parser } from 'xml2js';
import { parseBouquets, parseChannels, parseMovies, parseTimers, xmlText } from './lib/lists';
import { formatTime, parseBool, sec2HMS, serviceRefToName } from './lib/tools';

const PATH = {
    MESSAGEANSWER: '/web/messageanswer?getanswer=now',
    DEVICEINFO: '/web/deviceinfo',
    REMOTE_CONTROL: '/web/remotecontrol?command=',
    VOLUME: '/web/vol',
    VOLUME_SET: '/web/vol?set=',
    ABOUT: '/web/about',
    GET_CURRENT: '/web/getcurrent',
    POWERSTATE: '/web/powerstate',
    MESSAGE: '/web/message?text=',
    TIMERLIST: '/web/timerlist',
    MAIN_COMMAND: '/web/powerstate?newstate=',
    ZAP: '/web/zap?sRef=',
    ISRECORD: '/web/timerlist',
    GETLOCATIONS: '/web/getlocations',
    GETALLSERVICES: '/web/getallservices',
    GETSERVICES: '/web/getservices',
    EPGNOW: '/web/epgnow?bRef=',
    TIMERDELETE: '/web/timerdelete',
    MOVIELIST: '/web/movielist',
} as const;

/** Key codes of the buttons in the channel `command` */
const COMMANDS: Record<string, number> = {
    CHANNEL_DOWN: 403,
    CHANNEL_UP: 402,
    DOWN: 108,
    EPG: 358,
    EXIT: 174,
    LEFT: 105,
    MENU: 139,
    MUTE_TOGGLE: 113,
    OK: 352,
    PLAY_PAUSE: 164,
    RADIO: 385,
    REC: 167,
    RIGHT: 106,
    STANDBY_TOGGLE: 116,
    STOP: 128,
    TV: 377,
    UP: 103,
};

/** Key codes after which the receiver is asked for the volume at once */
const VOLUME_KEYS = new Set([113, 114, 115]);

/** Values of `newstate` for the buttons in the channel `main_command` */
const MAIN_COMMANDS: Record<string, number> = {
    DEEP_STANDBY: 1,
    REBOOT: 2,
    RESTART_GUI: 3,
    WAKEUP_FROM_STANDBY: 4,
    STANDBY: 5,
};

/** Prefix of a value that js-controller encrypted */
const ENCRYPTED_PREFIX = '$/aes-192-cbc:';

/** Service reference that the receiver reports when no service runs */
const NO_SERVICE_REFERENCE = '-1:8087252:0:77132724:2:0:C:0:0:77040804:';

type Query = [command: string, path: string];

/**
 * Commands of `sendTo` that answer with a list or a result, used by the web component. Every other command shows a
 * message on the screen (Blockly block "Send message to enigma2").
 */
const QUERY_COMMANDS = ['getBouquets', 'getChannels', 'getTimers', 'deleteTimer', 'getMovies'] as const;
type QueryCommand = (typeof QUERY_COMMANDS)[number];

/** Queried on every polling interval */
const STATUS_QUERIES: Query[] = [
    ['GETSTANDBY', PATH.POWERSTATE],
    ['MESSAGEANSWER', PATH.MESSAGEANSWER],
    ['GETINFO', PATH.ABOUT],
    ['GETVOLUME', PATH.VOLUME],
    ['GETCURRENT', PATH.GET_CURRENT],
    ['ISRECORD', PATH.ISRECORD],
    ['TIMERLIST', PATH.TIMERLIST],
];

/** Queried by the button enigma2.Update */
const UPDATE_QUERIES: Query[] = [...STATUS_QUERIES, ['GETMOVIELIST', PATH.GETLOCATIONS]];

/** Queried when the receiver answers again */
const CONNECT_QUERIES: Query[] = [...UPDATE_QUERIES, ['DEVICEINFO', PATH.DEVICEINFO]];

/** Polling interval in ms when the setting is invalid */
const DEFAULT_POLLING_INTERVAL = 5000;
/** Shortest polling interval in ms */
const MIN_POLLING_INTERVAL = 1000;
/** A request without an answer within this time in ms is given up */
const REQUEST_TIMEOUT = 30_000;
/** Message type "Info" */
const DEFAULT_MESSAGE_TYPE = 1;
/** Message timeout in s */
const DEFAULT_MESSAGE_TIMEOUT = 15;
/** Interval of the query of the hard disks in ms */
const DEVICE_INFO_INTERVAL = 30_000;
/** Interval of the query of the movie list in ms */
const MOVIE_LIST_INTERVAL = 30 * 60_000;

/**
 * Answer of the receiver: the object of xml2js for the XML API, the parsed JSON for the OpenWebif API
 * (`/api/...`), or null when the request failed.
 */
type Answer = any;

/**
 * Common part of a read-only state
 *
 * @param type type of the value
 * @param role role of the state
 * @param name name of the state
 * @param expert whether admin shows the state in the expert mode only
 */
function readOnly(type: ioBroker.CommonType, role: string, name: string, expert?: boolean): ioBroker.StateCommon {
    const common: ioBroker.StateCommon = { type, role, name, read: true, write: false };
    if (expert) {
        common.expert = true;
    }
    return common;
}

/**
 * States that are created on every start. The states of the channels Message, command and main_command are
 * instanceObjects of io-package.json.
 */
const STATE_OBJECTS: Record<string, ioBroker.StateCommon> = {
    'enigma2-CONNECTION': readOnly('boolean', 'state', 'Connection to Receiver'),
    'enigma2.VOLUME': readOnly('number', 'level.volume', 'Volume 0-100%'),
    'enigma2.MESSAGE_ANSWER': readOnly('string', 'message', 'Message Answer'),
    'enigma2.MUTED': readOnly('boolean', 'media.mute', 'is Muted'),
    'enigma2.STANDBY': readOnly('boolean', 'state', 'Receiver in Standby'),
    'enigma2.CHANNEL': readOnly('string', 'state', 'Channel Name'),
    // technical values: in the expert mode only
    'enigma2.CHANNEL_SERVICEREFERENCE': readOnly('string', 'state', 'Servicereference Code', true),
    'enigma2.CHANNEL_SERVICEREFERENCE_NAME': readOnly('string', 'state', 'Servicereference Name'),
    'enigma2.PROGRAMM': readOnly('string', 'state', 'current Programm'),
    'enigma2.PROGRAMM_INFO': readOnly('string', 'state', 'current Programm Info'),
    'enigma2.PROGRAMM_AFTER': readOnly('string', 'state', 'Programm after'),
    'enigma2.PROGRAMM_AFTER_INFO': readOnly('string', 'state', 'Programm Info after'),
    'enigma2.EVENTDESCRIPTION': readOnly('string', 'state', 'Event description'),
    'enigma2.EVENTDURATION': readOnly('string', 'media.duration.text', 'Event Duration in H:M:S'),
    'enigma2.EVENTREMAINING': readOnly('string', 'media.elapsed.text', 'Event Remaining in H:M:S'),
    'enigma2.EVENTDURATION_MIN': readOnly('number', 'media.duration', 'Event Duration in Minute'),
    'enigma2.EVENTREMAINING_MIN': readOnly('number', 'media.elapsed', 'Event Remaining in Minute'),
    'enigma2.EVENT_PROGRESS_PERCENT': readOnly('number', 'media.progress', 'Event Progress Percent'),
    'enigma2.EVENT_TIME_PASSED': readOnly('string', 'media.broadcastDate', 'Event Time Passed'),
    'enigma2.EVENT_TIME_START': readOnly('string', 'media.broadcastDate', 'Event Start'),
    'enigma2.EVENT_TIME_END': readOnly('string', 'media.broadcastDate', 'Event End'),
    'enigma2.MODEL': readOnly('string', 'state', 'Receiver Model'),
    'enigma2.WEB_IF_VERSION': readOnly('string', 'state', 'Receiver Webinterface Version', true),
    'enigma2.NETWORK': readOnly('string', 'state', 'Receiver used Network', true),
    'enigma2.BOX_IP': readOnly('string', 'info.ip', 'Receiver IP-Adress'),
    'enigma2.isRecording': readOnly('boolean', 'state', 'Receiver is Recording'),
    'enigma2.Timer_is_set': readOnly('boolean', 'state', 'min 1 Timer is set'),
};

/** States for Alexa (setting "Alexa") */
const ALEXA_OBJECTS: Record<string, ioBroker.StateCommon> = {
    'Alexa_Command.Standby': {
        type: 'boolean',
        role: 'state',
        name: 'Receiver Standby Toggle with Alexa (true=Receiver ON / false=Receiver OFF)',
        read: true,
        write: true,
    },
    'Alexa_Command.Mute': {
        type: 'boolean',
        role: 'state',
        name: 'Receiver Mute Toggle with Alexa (true=volume ON / false=Volume OFF)',
        read: true,
        write: true,
    },
};

/** States that are reset when the receiver does not answer any more, with their value */
const DISCONNECTED_VALUES: Record<string, ioBroker.StateValue> = {
    'enigma2.BOX_IP': '',
    'enigma2.CHANNEL': '',
    'enigma2.CHANNEL_PICON': '',
    'enigma2.CHANNEL_SERVICEREFERENCE': '',
    'enigma2.EVENTDESCRIPTION': '',
    'enigma2.EVENTDURATION': '',
    'enigma2.EVENTREMAINING': '',
    'enigma2.MESSAGE_ANSWER': '',
    'enigma2.MODEL': '',
    'enigma2.MUTED': false,
    'enigma2.NETWORK': '',
    'enigma2.PROGRAMM': '',
    'enigma2.PROGRAMM_AFTER': '',
    'enigma2.PROGRAMM_AFTER_INFO': '',
    'enigma2.PROGRAMM_INFO': '',
    'enigma2.STANDBY': true,
    'enigma2.VOLUME': 0,
    'enigma2.WEB_IF_VERSION': '',
};

/**
 * Up to version 1.x the settings page stored the checkboxes as the strings "true" and "false".
 *
 * @param value value of the setting
 */
function isTrue(value: boolean | string | undefined): boolean {
    return value === true || value === 'true';
}

/**
 * Reads a value of the message of the Blockly block "Send message to enigma2" the way version 2.3 did:
 * as JSON without quotation marks.
 *
 * @param value value of the message
 */
function messageValue(value: unknown): string {
    return JSON.stringify(value).replace(/"/g, '');
}

class Enigma2 extends utils.Adapter {
    /** Whether the receiver answered the last request; null before the first answer */
    private isConnected: boolean | null = null;
    /** Whether a query of the polling interval runs */
    private polling = false;
    private eventInterval: ioBroker.Interval | undefined;
    private deviceInfoInterval: ioBroker.Interval | undefined;
    private movieListInterval: ioBroker.Interval | undefined;

    public constructor(options: Partial<utils.AdapterOptions> = {}) {
        super({
            ...options,
            name: 'enigma2',
        });
        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        this.on('message', this.onMessage.bind(this));
        this.on('unload', this.onUnload.bind(this));
    }

    /**
     * Creates the states and starts polling.
     */
    private async onReady(): Promise<void> {
        if ((await this.migratePassword()) || (await this.migrateConfig())) {
            // js-controller restarts the instance with the new configuration
            return;
        }

        this.log.debug(`config IPAddress: ${this.config.IPAddress}`);
        this.log.debug(`config Port: ${this.config.Port}`);
        this.log.debug(`config Username: ${this.config.Username}`);

        await this.createStates();
        await this.setStateAsync('Message.Type', DEFAULT_MESSAGE_TYPE, true);
        await this.setStateAsync('Message.Timeout', DEFAULT_MESSAGE_TIMEOUT, true);
        await this.setStateAsync('enigma2-CONNECTION', false, true);

        await this.subscribeStatesAsync('*');

        let pollingInterval = Number(this.config.PollingInterval);
        if (!Number.isFinite(pollingInterval) || pollingInterval < MIN_POLLING_INTERVAL) {
            this.log.warn(
                `Invalid polling interval "${this.config.PollingInterval}", using ${DEFAULT_POLLING_INTERVAL} ms`,
            );
            pollingInterval = DEFAULT_POLLING_INTERVAL;
        }
        this.log.info(`starting Polling every ${pollingInterval} ms`);
        this.eventInterval = this.setInterval(() => void this.poll(), pollingInterval);
        this.deviceInfoInterval = this.setInterval(() => {
            if (this.isConnected) {
                void this.query('DEVICEINFO_HDD', PATH.DEVICEINFO);
            }
        }, DEVICE_INFO_INTERVAL);
        if (this.movieListWanted()) {
            this.movieListInterval = this.setInterval(() => {
                if (this.isConnected) {
                    void this.query('GETMOVIELIST', PATH.GETLOCATIONS);
                }
            }, MOVIE_LIST_INTERVAL);
        }
    }

    /**
     * Whether the movie list is read: it needs the setting and the API of OpenWebif. Otherwise the state
     * MOVIE_LIST does not exist and must not be written (#449).
     */
    private movieListWanted(): boolean {
        return isTrue(this.config.movieliste) && isTrue(this.config.Webinterface);
    }

    /**
     * The queries without those of switched off settings
     *
     * @param queries the queries
     */
    private wanted(queries: Query[]): Query[] {
        return this.movieListWanted() ? queries : queries.filter(([command]) => command !== 'GETMOVIELIST');
    }

    /**
     * Up to version 2.3 the password was stored as plain text. With `Password` in encryptedNative, js-controller
     * decrypts that plain text into garbage when the adapter starts, and it does not encrypt values that were
     * stored before. When the stored value is not encrypted, use it and store it encrypted.
     *
     * @returns true when the password is stored encrypted now and the instance restarts
     */
    private async migratePassword(): Promise<boolean> {
        try {
            const instance = await this.getForeignObjectAsync(`system.adapter.${this.namespace}`);
            const stored: unknown = instance?.native?.Password;
            if (typeof stored !== 'string' || !stored || stored.startsWith(ENCRYPTED_PREFIX)) {
                return false;
            }
            const systemConfig = await this.getForeignObjectAsync('system.config');
            const secret: unknown = systemConfig?.native?.secret;
            if (typeof secret !== 'string' || !/^[0-9a-f]{48}$/.test(secret)) {
                // with an old secret, encrypted values have no prefix and look like plain text
                return false;
            }
            this.config.Password = stored;
            this.log.info('The password is stored encrypted from now on');
            // encrypts all attributes of encryptedNative; js-controller restarts the instance afterwards
            await this.updateConfig({ Password: stored });
            return true;
        } catch (e) {
            this.log.warn(`Cannot check whether the password is stored encrypted: ${String(e)}`);
            return false;
        }
    }

    /**
     * Up to version 1.x the checkboxes were stored as strings. Stores them as booleans.
     *
     * @returns true when the configuration was changed and the instance restarts
     */
    private async migrateConfig(): Promise<boolean> {
        const { movieliste, timerliste, Alexa } = this.config;
        if (![movieliste, timerliste, Alexa].some(value => value === 'true' || value === 'false')) {
            return false;
        }
        const id = `system.adapter.${this.namespace}`;
        const obj = await this.getForeignObjectAsync(id);
        if (obj) {
            obj.native.movieliste = isTrue(movieliste);
            obj.native.timerliste = isTrue(timerliste);
            obj.native.Alexa = isTrue(Alexa);
            await this.setForeignObjectAsync(id, obj);
        }
        return true;
    }

    /**
     * Creates the states that do not exist yet, and deletes those of switched off settings.
     */
    private async createStates(): Promise<void> {
        for (const [id, common] of Object.entries(STATE_OBJECTS)) {
            await this.setObjectNotExistsAsync(id, { type: 'state', common, native: {} });
            if (common.expert) {
                // the objects of older versions do not have the flag yet
                const obj = await this.getObjectAsync(id);
                if (obj && !obj.common.expert) {
                    await this.extendObjectAsync(id, { common: { expert: true } });
                }
            }
        }

        if (isTrue(this.config.Alexa)) {
            for (const [id, common] of Object.entries(ALEXA_OBJECTS)) {
                await this.setObjectNotExistsAsync(id, { type: 'state', common, native: {} });
            }
        } else {
            for (const id of Object.keys(ALEXA_OBJECTS)) {
                await this.delObjectAsync(id);
            }
        }

        // openwebif api
        await this.createOrDelete(
            'enigma2.CHANNEL_PICON',
            isTrue(this.config.Webinterface),
            readOnly('string', 'state', 'Servicereference Picon'),
        );
        await this.createOrDelete(
            'enigma2.TIMER_LIST',
            isTrue(this.config.timerliste),
            readOnly('string', 'info', 'Timer List'),
        );
        await this.createOrDelete(
            'enigma2.MOVIE_LIST',
            this.movieListWanted(),
            readOnly('string', 'info', 'Movie List'),
        );
    }

    /**
     * Creates a state if it is needed and does not exist yet, deletes it if it is not needed.
     *
     * @param id ID of the state
     * @param needed whether the state is needed
     * @param common common part of the state
     */
    private async createOrDelete(id: string, needed: boolean, common: ioBroker.StateCommon): Promise<void> {
        if (needed) {
            await this.setObjectNotExistsAsync(id, { type: 'state', common, native: {} });
        } else {
            await this.delObjectAsync(id);
            // up to version 2.4 the value was written after the object had been deleted (#449); without the object
            // delObject leaves such a value in place
            try {
                await this.delStateAsync(id);
            } catch {
                // there is no value
            }
        }
    }

    /**
     * Clears the polling intervals.
     *
     * @param callback must be called under any circumstances
     */
    private onUnload(callback: () => void): void {
        try {
            this.clearInterval(this.eventInterval);
            this.eventInterval = undefined;
            this.clearInterval(this.deviceInfoInterval);
            this.deviceInfoInterval = undefined;
            this.clearInterval(this.movieListInterval);
            this.movieListInterval = undefined;
        } catch {
            // ignore errors while stopping
        }
        callback();
    }

    /**
     * Queries the status, unless the previous query still runs.
     */
    private async poll(): Promise<void> {
        if (this.polling) {
            this.log.debug('previous query still running, skipping this one');
            return;
        }
        this.polling = true;
        try {
            await this.queryAll(STATUS_QUERIES);
        } finally {
            this.polling = false;
        }
    }

    /**
     * Answers the queries of the web component, shows every other message on the screen of the receiver.
     *
     * @param obj the message
     */
    private async onMessage(obj: ioBroker.Message): Promise<void> {
        if (obj && (QUERY_COMMANDS as readonly string[]).includes(obj.command)) {
            let answer: unknown;
            try {
                answer = await this.answerQuery(obj.command as QueryCommand, obj.message);
            } catch (e) {
                answer = { error: (e as Error).message };
            }
            if (obj.callback) {
                this.sendTo(obj.from, obj.command, answer as ioBroker.MessagePayload, obj.callback);
            }
            return;
        }
        await this.showMessage(obj);
    }

    /**
     * Answers a query of the web component
     *
     * @param command the command
     * @param message what the command needs
     * @returns the answer: a list, or `{ result: true }` for deleteTimer
     */
    private async answerQuery(command: QueryCommand, message: unknown): Promise<unknown> {
        const data = message && typeof message === 'object' ? (message as Record<string, unknown>) : {};
        switch (command) {
            case 'getBouquets':
                return parseBouquets(await this.request(PATH.GETSERVICES));
            case 'getChannels': {
                let bouquet = typeof data.bouquet === 'string' ? data.bouquet : '';
                if (!bouquet) {
                    bouquet = parseBouquets(await this.request(PATH.GETSERVICES))[0]?.value ?? '';
                    if (!bouquet) {
                        return [];
                    }
                }
                const services = await this.request(`${PATH.GETSERVICES}?sRef=${encodeURIComponent(bouquet)}`);
                // without an EPG the channels are listed anyway
                const epg = await this.getResponse('EPGNOW', `${PATH.EPGNOW}${encodeURIComponent(bouquet)}`);
                const piconBase = isTrue(this.config.Webinterface)
                    ? `http://${this.config.IPAddress}:${this.config.Port}/picon/`
                    : '';
                return parseChannels(services, epg, piconBase);
            }
            case 'getTimers':
                return parseTimers(await this.request(PATH.TIMERLIST));
            case 'deleteTimer': {
                const { serviceRef } = data;
                const begin = Number(data.begin);
                const end = Number(data.end);
                if (typeof serviceRef !== 'string' || !serviceRef || !Number.isFinite(begin) || !Number.isFinite(end)) {
                    throw new Error('serviceRef, begin and end are required');
                }
                const answer = await this.request(
                    `${PATH.TIMERDELETE}?sRef=${encodeURIComponent(serviceRef)}&begin=${begin}&end=${end}`,
                );
                // the states of the timers follow at once
                const timers = await this.getResponse('TIMERLIST', PATH.TIMERLIST);
                await this.evaluateCommandResponse('ISRECORD', timers);
                await this.evaluateCommandResponse('TIMERLIST', timers);
                if (xmlText(answer?.e2simplexmlresult?.e2state).toLowerCase() !== 'true') {
                    throw new Error(
                        xmlText(answer?.e2simplexmlresult?.e2statetext) || 'The receiver did not delete the timer',
                    );
                }
                return { result: true };
            }
            case 'getMovies': {
                const dirname = typeof data.dirname === 'string' && data.dirname ? data.dirname : '';
                return parseMovies(
                    await this.request(
                        dirname ? `${PATH.MOVIELIST}?dirname=${encodeURIComponent(dirname)}` : PATH.MOVIELIST,
                    ),
                );
            }
        }
    }

    /**
     * Sends a request to the receiver for a query of the web component
     *
     * @param path path with query
     * @returns the parsed answer; throws when the receiver does not answer
     */
    private async request(path: string): Promise<Answer> {
        const answer = await this.getResponse('QUERY', path);
        if (!answer) {
            throw new Error('The receiver does not answer');
        }
        return answer;
    }

    /**
     * Shows a message of the Blockly block "Send message to enigma2"
     * (`sendTo('enigma2.0', 'send', { message, timeout, msgType })`) on the screen of the receiver.
     *
     * @param obj the message
     */
    private async showMessage(obj: ioBroker.Message): Promise<void> {
        if (!obj?.message || typeof obj.message !== 'object') {
            this.log.warn(`Ignoring message without text: ${JSON.stringify(obj?.message)}`);
            return;
        }
        const message = obj.message as Record<string, unknown>;
        this.log.debug(`enigma2 message: ${JSON.stringify(message)}`);
        if (message.message === undefined || message.message === null) {
            this.log.warn(`Ignoring message without text: ${JSON.stringify(message)}`);
            return;
        }

        // a missing timeout or type keeps the value of the state
        if (message.timeout !== undefined && message.timeout !== null) {
            const timeout = parseFloat(messageValue(message.timeout));
            this.log.debug(`enigma2 message Timeout: ${timeout}`);
            await this.setStateAsync('Message.Timeout', { val: timeout, ack: true });
        }
        if (message.msgType !== undefined && message.msgType !== null) {
            const msgType = parseFloat(messageValue(message.msgType));
            this.log.debug(`enigma2 command Message Type: ${msgType}`);
            await this.setStateAsync('Message.Type', { val: msgType, ack: true });
        }

        const text = messageValue(message.message);
        this.log.debug(`enigma2 message Text: ${text}`);
        // not acknowledged: onStateChange sends it to the receiver
        await this.setStateAsync('Message.Text', { val: text, ack: false });
    }

    /**
     * Sends the commands of the writable states to the receiver.
     *
     * @param id ID of the state
     * @param state the new state
     */
    private async onStateChange(id: string, state: ioBroker.State | null | undefined): Promise<void> {
        if (!id || !state || state.ack) {
            return;
        }
        const localId = id.substring(this.namespace.length + 1);
        const [channel, name] = localId.split('.');
        // Buttons are pressed with true. Clients like vis reset them to false afterwards; that is no second press.
        const pressed = !!state.val;

        if (channel === 'command' && Object.hasOwn(COMMANDS, name)) {
            if (pressed) {
                await this.getResponse('NONE', `${PATH.REMOTE_CONTROL}${COMMANDS[name]}&rcu=advanced`);
            }
            await this.setStateAsync(localId, { val: state.val, ack: true });
            if (pressed && VOLUME_KEYS.has(COMMANDS[name])) {
                await this.query('GETVOLUME', PATH.VOLUME);
            }
        } else if (channel === 'main_command' && Object.hasOwn(MAIN_COMMANDS, name)) {
            if (pressed) {
                await this.getResponse('NONE', `${PATH.MAIN_COMMAND}${MAIN_COMMANDS[name]}`);
            }
            await this.setStateAsync(localId, { val: state.val, ack: true });
        } else if (localId === 'Message.Type') {
            this.log.debug(`Info Message Type: ${state.val}`);
            await this.setStateAsync('Message.Type', { val: state.val, ack: true });
        } else if (localId === 'Message.Timeout') {
            this.log.debug(`Info Message Timeout: ${state.val}s`);
            await this.setStateAsync('Message.Timeout', { val: state.val, ack: true });
        } else if (localId === 'Timer.Update') {
            if (pressed) {
                await this.query('TIMERLIST', PATH.TIMERLIST);
                this.log.debug('Timer manuell aktualisiert');
            }
            await this.setStateAsync(localId, { val: state.val, ack: true });
        } else if (localId === 'Alexa_Command.Standby') {
            // true: receiver on, false: standby
            if (state.val === true) {
                await this.getResponse('NONE', `${PATH.MAIN_COMMAND}${MAIN_COMMANDS.WAKEUP_FROM_STANDBY}`);
            } else if (state.val === false) {
                await this.getResponse('NONE', `${PATH.MAIN_COMMAND}${MAIN_COMMANDS.STANDBY}`);
            }
            await this.setStateAsync('Alexa_Command.Standby', { val: state.val, ack: true });
        } else if (localId === 'Alexa_Command.Mute') {
            // true: sound on, false: muted. The receiver only knows a toggle, so send it only when the sound
            // has to change.
            const muted = (await this.getStateAsync('enigma2.MUTED'))?.val === true;
            if (typeof state.val === 'boolean' && state.val === muted) {
                await this.getResponse('NONE', `${PATH.REMOTE_CONTROL}${COMMANDS.MUTE_TOGGLE}`);
            }
            await this.setStateAsync('Alexa_Command.Mute', { val: state.val, ack: true });
            await this.query('GETVOLUME', PATH.VOLUME);
        } else if (localId === 'enigma2.Update') {
            if (pressed) {
                await this.queryAll(this.wanted(UPDATE_QUERIES));
                this.log.debug('E2 States manuell aktualisiert');
            }
            await this.setStateAsync('enigma2.Update', { val: state.val, ack: true });
        } else if (localId === 'command.SET_VOLUME') {
            await this.getResponse('NONE', `${PATH.VOLUME_SET}set${parseInt(String(state.val), 10)}`);
            await this.setStateAsync('command.SET_VOLUME', { val: state.val, ack: true });
            await this.query('GETVOLUME', PATH.VOLUME);
        } else if (localId === 'command.VOLUME_UP' || localId === 'command.VOLUME_DOWN') {
            if (pressed) {
                this.log.debug(localId === 'command.VOLUME_UP' ? ' Vol UP' : ' Vol Down');
                await this.getResponse('NONE', `${PATH.VOLUME_SET}${localId === 'command.VOLUME_UP' ? 'up' : 'down'}`);
            }
            await this.setStateAsync(localId, { val: state.val, ack: true });
            if (pressed) {
                await this.query('GETVOLUME', PATH.VOLUME);
            }
        } else if (localId === 'command.REMOTE-CONTROL') {
            this.log.debug(`Its our Command: ${state.val}`);
            await this.getResponse(
                'NONE',
                `${PATH.REMOTE_CONTROL}${encodeURIComponent(String(state.val))}&rcu=advanced`,
            );
            await this.setStateAsync('command.REMOTE-CONTROL', { val: state.val, ack: true });
            if (VOLUME_KEYS.has(Number(state.val))) {
                await this.query('GETVOLUME', PATH.VOLUME);
            }
        } else if (localId === 'Message.Text') {
            this.log.debug(`Info message: ${state.val}`);
            const text = String(state.val ?? '');
            const type = (await this.getStateAsync('Message.Type'))?.val ?? DEFAULT_MESSAGE_TYPE;
            this.log.debug(`Info Message Type: ${type}`);
            const timeout = (await this.getStateAsync('Message.Timeout'))?.val ?? DEFAULT_MESSAGE_TIMEOUT;
            this.log.debug(`Info Message Timeout: ${timeout}`);
            await this.getResponse(
                'NONE',
                `${PATH.MESSAGE}${encodeURIComponent(text)}&type=${encodeURIComponent(String(type))}&timeout=${encodeURIComponent(String(timeout))}`,
            );
            await this.setStateAsync('Message.Text', { val: text, ack: true });
        } else if (localId === 'command.ZAP') {
            this.log.debug(`Zap to: ${state.val}`);
            // a recording is played by its path, which may contain spaces and other characters
            const serviceReference = String(state.val ?? '').trim();
            if (serviceReference) {
                await this.getResponse('NONE', `${PATH.ZAP}${encodeURIComponent(serviceReference)}`);
            } else {
                this.log.debug('Empty service reference, nothing to zap to');
            }
            await this.setStateAsync('command.ZAP', { val: state.val, ack: true });
            if (serviceReference) {
                // show the new channel at once, not only after the next polling interval
                await this.queryAll([
                    ['GETINFO', PATH.ABOUT],
                    ['GETCURRENT', PATH.GET_CURRENT],
                ]);
            }
        }
    }

    /**
     * Sends a request to the web interface of the receiver.
     *
     * @param command name of the request, for the log
     * @param path path with query
     * @returns the parsed answer, or null when the receiver did not answer
     */
    private getResponse(command: string, path: string): Promise<Answer> {
        command = command || 'NONE';

        return new Promise(resolve => {
            const options: http.RequestOptions = {
                host: this.config.IPAddress,
                port: this.config.Port,
                path,
                method: 'GET',
            };

            this.log.debug(
                `creating request for command '${command}' (host: ${options.host}, port: ${options.port}, path: '${options.path}')`,
            );

            if (this.config.Username !== undefined && this.config.Password !== undefined) {
                if (this.config.Username.length > 0 && this.config.Password.length > 0) {
                    options.headers = {
                        Authorization: `Basic ${Buffer.from(`${this.config.Username}:${this.config.Password}`).toString('base64')}`,
                    };
                    this.log.debug(`using authorization with user '${this.config.Username}'`);
                } else {
                    this.log.debug('using no authorization');
                }
            }

            options.timeout = REQUEST_TIMEOUT;

            let req: http.ClientRequest;
            try {
                req = http.get(options, res => {
                    let pageData = '';
                    res.setEncoding('utf8');
                    if (res.statusCode === 200) {
                        void this.setStatus(true);
                    }

                    res.on('data', (chunk: string) => (pageData += chunk));
                    // the answer broke off, e.g. by the timeout: without a listener the error would end the process
                    res.on('error', e => {
                        this.log.debug(`answer to '${path}' broke off: ${e.message}`);
                        resolve(null);
                    });
                    res.on('end', () => {
                        if (path.includes('/api/')) {
                            // using JSON API
                            try {
                                resolve(JSON.parse(pageData));
                            } catch (err) {
                                this.log.error(`[getResponse] error: ${(err as Error).message}`);
                                this.log.error(`[getResponse] stack: ${(err as Error).stack}`);
                                resolve(null);
                            }
                        } else {
                            // using XML API
                            new Parser().parseString(pageData, (_err: Error | null, result: Answer) => resolve(result));
                        }
                    });
                });
            } catch (err) {
                // e.g. ERR_UNESCAPED_CHARACTERS or an invalid port: thrown before the request is sent
                this.log.warn(`Cannot send request '${path}' to the receiver: ${(err as Error).message}`);
                resolve(null);
                return;
            }
            let failed = false;
            req.on('timeout', () => req.destroy(new Error(`no answer within ${REQUEST_TIMEOUT / 1000} s`)));
            req.on('error', async e => {
                failed = true;
                await this.setStatus(false);
                this.log.debug(`received error: ${e.message} Box eventuell nicht erreichbar?`);
                await this.setStateAsync('enigma2.isRecording', false, true);
                resolve(null);
            });
            // closed without an answer and without an error: do not let the caller wait forever
            req.on('close', () => !failed && resolve(null));
        });
    }

    /**
     * Sends a request and evaluates the answer.
     *
     * @param command name of the request
     * @param path path with query
     */
    private async query(command: string, path: string): Promise<void> {
        const answer = await this.getResponse(command, path);
        await this.evaluateCommandResponse(command, answer);
    }

    /**
     * Sends the requests one after the other and evaluates their answers.
     *
     * @param queries the requests
     */
    private async queryAll(queries: Query[]): Promise<void> {
        for (const [command, path] of queries) {
            await this.query(command, path);
        }
    }

    /**
     * Writes the states of an answer.
     *
     * @param command name of the request
     * @param xml the answer
     */
    private async evaluateCommandResponse(command: string, xml: Answer): Promise<void> {
        if (!xml) {
            return;
        }
        try {
            this.log.debug(`evaluating response for command '${command}': ${JSON.stringify(xml)}`);

            switch (command.toUpperCase()) {
                case 'MESSAGEANSWER':
                    this.log.debug(`message answer: ${xml.e2simplexmlresult.e2statetext[0]}`);
                    await this.setStateAsync('enigma2.MESSAGE_ANSWER', {
                        val: xml.e2simplexmlresult.e2statetext[0],
                        ack: true,
                    });
                    break;
                case 'GETSTANDBY':
                    await this.evaluateStandby(xml);
                    break;
                case 'GETVOLUME':
                    await this.evaluateVolume(xml);
                    break;
                case 'GETCURRENT':
                    await this.evaluateCurrent(xml);
                    break;
                case 'GETINFO':
                    this.log.debug(`Box Sender: ${xml.e2abouts.e2about[0].e2servicename[0]}`);
                    await this.setStateAsync('enigma2.CHANNEL', {
                        val: xml.e2abouts.e2about[0].e2servicename[0],
                        ack: true,
                    });
                    break;
                case 'DEVICEINFO':
                    await this.setStateAsync('enigma2.WEB_IF_VERSION', {
                        val: xml.e2deviceinfo.e2webifversion[0],
                        ack: true,
                    });
                    await this.setStateAsync('enigma2.NETWORK', {
                        val: xml.e2deviceinfo.e2network[0].e2interface[0].e2name[0],
                        ack: true,
                    });
                    await this.setStateAsync('enigma2.BOX_IP', {
                        val: xml.e2deviceinfo.e2network[0].e2interface[0].e2ip[0],
                        ack: true,
                    });
                    await this.setStateAsync('enigma2.MODEL', { val: xml.e2deviceinfo.e2devicename[0], ack: true });
                    break;
                case 'DEVICEINFO_HDD':
                    await this.evaluateHdd(xml);
                    break;
                case 'ISRECORD':
                    await this.evaluateRecording(xml);
                    break;
                case 'TIMERLIST':
                    await this.evaluateTimerList(xml);
                    break;
                case 'GETMOVIELIST':
                    await this.evaluateMovieList(xml);
                    break;
                default:
                    this.log.info(`received unknown command '${command}' @ evaluateCommandResponse`);
                    break;
            }
        } catch (err) {
            this.log.warn(`evaluateCommandResponse: ${String(err)}`);
        }
    }

    /**
     * Evaluates the answer of /web/powerstate.
     *
     * @param xml the answer
     */
    private async evaluateStandby(xml: Answer): Promise<void> {
        const standby = parseBool(xml.e2powerstate.e2instandby);
        this.log.debug(`Box Standby: ${standby}`);
        await this.setStateAsync('enigma2.STANDBY', { val: standby, ack: true });
        if (this.config.Webinterface === 'true' && standby) {
            await this.setStateAsync('enigma2.CHANNEL_PICON', { val: '', ack: true });
        }
        if (isTrue(this.config.Alexa)) {
            await this.setStateAsync('Alexa_Command.Standby', { val: !standby, ack: true });
        }
    }

    /**
     * Evaluates the answer of /web/vol.
     *
     * @param xml the answer
     */
    private async evaluateVolume(xml: Answer): Promise<void> {
        if (!xml.e2volume || !xml.e2volume.e2current) {
            this.log.error('No e2volume found');
            return;
        }
        const muted = parseBool(xml.e2volume.e2ismuted);
        const volume = parseInt(xml.e2volume.e2current[0], 10);
        this.log.debug(`Box Volume:${volume}`);
        await this.setStateAsync('enigma2.VOLUME', { val: volume, ack: true });
        this.log.debug(`Box Muted:${muted}`);
        await this.setStateAsync('enigma2.MUTED', { val: muted, ack: true });
        if (isTrue(this.config.Alexa)) {
            await this.setStateAsync('Alexa_Command.Mute', { val: !muted, ack: true });
        }
    }

    /**
     * Writes a duration in H:M:S, or an empty string when there is none.
     *
     * @param id ID of the state
     * @param duration the duration as the receiver sent it
     */
    private async setDuration(id: string, duration: string): Promise<string> {
        const formatted = sec2HMS(parseFloat(duration));
        await this.setStateAsync(id, {
            val: formatted === 'NaN:NaN:NaN' || formatted === '0' ? '' : formatted,
            ack: true,
        });
        return formatted;
    }

    /**
     * Evaluates the answer of /web/getcurrent: the current and the next event of the current service.
     *
     * @param xml the answer
     */
    private async evaluateCurrent(xml: Answer): Promise<void> {
        const eventList = xml.e2currentserviceinformation?.e2eventlist?.[0];
        if (eventList === undefined) {
            return;
        }
        const current = eventList.e2event[0];
        const next = eventList.e2event[1];

        const durationRaw: string = current.e2eventduration[0];
        this.log.debug(`Box EVENTDURATION: ${parseInt(durationRaw, 10)}`);
        await this.setStateAsync('enigma2.EVENTDURATION_MIN', {
            val: Math.round(Number(durationRaw) / 60),
            ack: true,
        });
        await this.setDuration('enigma2.EVENTDURATION', durationRaw);

        const remainingRaw: string = current.e2eventremaining[0];
        this.log.debug(`Box EVENTREMAINING: ${parseInt(remainingRaw, 10)}`);
        await this.setStateAsync('enigma2.EVENTREMAINING_MIN', {
            val: Math.round(Number(remainingRaw) / 60),
            ack: true,
        });
        const remaining = await this.setDuration('enigma2.EVENTREMAINING', remainingRaw);

        this.log.debug(`Box Programm: ${current.e2eventname[0]}`);
        await this.setStateAsync('enigma2.PROGRAMM', { val: current.e2eventname[0].replace('N/A', ''), ack: true });

        this.log.debug(`Box Programm_danach: ${next.e2eventname[0]}`);
        await this.setStateAsync('enigma2.PROGRAMM_AFTER', { val: next.e2eventname[0].replace('N/A', ''), ack: true });

        this.log.debug(`Box Programm Info: ${current.e2eventdescriptionextended[0]}`);
        await this.setStateAsync('enigma2.PROGRAMM_INFO', { val: current.e2eventdescriptionextended[0], ack: true });

        this.log.debug(`Box Programm danach Info: ${next.e2eventdescriptionextended[0]}`);
        await this.setStateAsync('enigma2.PROGRAMM_AFTER_INFO', { val: next.e2eventdescriptionextended[0], ack: true });

        this.log.debug(`Box eventdescription: ${current.e2eventdescription[0]}`);
        await this.setStateAsync('enigma2.EVENTDESCRIPTION', { val: current.e2eventdescription[0], ack: true });

        const serviceReference: string = current.e2eventservicereference[0];
        this.log.debug(`Box Sender Servicereference: ${serviceReference}`);
        if (serviceReference === NO_SERVICE_REFERENCE || remaining === '0') {
            await this.setStateAsync('enigma2.CHANNEL_SERVICEREFERENCE', { val: '', ack: true });
            await this.setStateAsync('enigma2.CHANNEL_SERVICEREFERENCE_NAME', { val: '', ack: true });
        } else {
            await this.setStateAsync('enigma2.CHANNEL_SERVICEREFERENCE', { val: serviceReference, ack: true });
            await this.setStateAsync('enigma2.CHANNEL_SERVICEREFERENCE_NAME', {
                val: serviceRefToName(serviceReference),
                ack: true,
            });
            if (isTrue(this.config.Webinterface)) {
                const standby = await this.getStateAsync('enigma2.STANDBY');
                await this.setStateAsync('enigma2.CHANNEL_PICON', {
                    // picon of OpenWebif
                    val:
                        standby?.val === false
                            ? `http://${this.config.IPAddress}:${this.config.Port}/picon/${serviceRefToName(serviceReference)}.png`
                            : '',
                    ack: true,
                });
            }
        }

        const passed = parseFloat(durationRaw) - parseFloat(remainingRaw);
        const percent = Math.round((passed / parseFloat(durationRaw)) * 100);
        await this.setStateAsync('enigma2.EVENT_PROGRESS_PERCENT', { val: parseInt(String(percent), 10), ack: true });
        const passedFormatted = sec2HMS(parseInt(String(passed), 10));
        await this.setStateAsync('enigma2.EVENT_TIME_PASSED', {
            val: passedFormatted === 'NaN:NaN:NaN' ? '' : passedFormatted,
            ack: true,
        });

        const start = current.e2eventstart[0];
        const end = next.e2eventstart[0];
        if (start !== end) {
            await this.setStateAsync('enigma2.EVENT_TIME_START', { val: formatTime(Number(start)), ack: true });
            await this.setStateAsync('enigma2.EVENT_TIME_END', { val: formatTime(Number(end)), ack: true });
        } else {
            await this.setStateAsync('enigma2.EVENT_TIME_END', { val: '', ack: true });
            await this.setStateAsync('enigma2.EVENT_TIME_START', { val: '', ack: true });
        }
    }

    /**
     * Evaluates the hard disks in the answer of /web/deviceinfo.
     *
     * @param xml the answer
     */
    private async evaluateHdd(xml: Answer): Promise<void> {
        const hdds = xml.e2deviceinfo.e2hdds[0].e2hdd;
        if (hdds === undefined) {
            await this.delObjectAsync('enigma2.HDD2_CAPACITY');
            await this.delObjectAsync('enigma2.HDD2_FREE');
            await this.delObjectAsync('enigma2.HDD_CAPACITY');
            await this.delObjectAsync('enigma2.HDD_FREE');
            return;
        }
        await this.setHdd('HDD', 'Flash 1', hdds[0]);
        if (hdds[1] !== undefined) {
            await this.setHdd('HDD2', 'Flash 2', hdds[1]);
        } else {
            await this.delObjectAsync('enigma2.HDD2_CAPACITY');
            await this.delObjectAsync('enigma2.HDD2_FREE');
        }
    }

    /**
     * Creates and writes the states of one hard disk.
     *
     * @param prefix HDD or HDD2
     * @param label name of the disk in the object names
     * @param hdd the disk in the answer
     */
    private async setHdd(prefix: string, label: string, hdd: Answer): Promise<void> {
        await this.setObjectNotExistsAsync(`enigma2.${prefix}_CAPACITY`, {
            type: 'state',
            common: readOnly('string', 'state', `maximal Flash Capacity (${label})`),
            native: {},
        });
        await this.setObjectNotExistsAsync(`enigma2.${prefix}_FREE`, {
            type: 'state',
            common: readOnly('string', 'state', `free Flash Capacity (${label})`),
            native: {},
        });
        await this.setStateAsync(`enigma2.${prefix}_CAPACITY`, { val: hdd.e2capacity[0], ack: true });
        await this.setStateAsync(`enigma2.${prefix}_FREE`, { val: hdd.e2free[0], ack: true });
    }

    /**
     * Evaluates the answer of /web/timerlist: whether a timer records or is set.
     *
     * @param xml the answer
     */
    private async evaluateRecording(xml: Answer): Promise<void> {
        const timers = xml.e2timerlist.e2timer;
        if (timers === undefined) {
            await this.setStateAsync('enigma2.Timer_is_set', { val: false, ack: true });
            await this.setStateAsync('enigma2.isRecording', { val: false, ack: true });
            return;
        }
        let recording = false;
        let isSet = false;
        this.log.debug(`Array.length: ${timers.length}`);

        for (let i = 0; i < timers.length; i++) {
            // 0: waiting, 2: recording, 3: done
            const timerState = parseFloat(timers[i].e2state[0]);
            if (timerState === 2) {
                await this.setStateAsync('enigma2.isRecording', { val: true, ack: true });
                recording = true;
            } else if (i === timers.length - 1 && !recording) {
                await this.setStateAsync('enigma2.isRecording', { val: false, ack: true });
            }
            if (timerState === 0 || timerState === 2) {
                await this.setStateAsync('enigma2.Timer_is_set', { val: true, ack: true });
                isSet = true;
            } else if (timerState === 3 && !isSet) {
                await this.setStateAsync('enigma2.Timer_is_set', { val: false, ack: true });
            }
        }
    }

    /**
     * Writes a list as JSON into a state, if it changed.
     *
     * @param id ID of the state
     * @param list the list
     * @param name name of the list, for the log
     */
    private async setList(id: string, list: unknown[], name: string): Promise<boolean> {
        const json = JSON.stringify(list);
        const state = await this.getStateAsync(id);
        if (state && state.val !== null && json === state.val) {
            return false;
        }
        await this.setStateAsync(id, json, true);
        this.log.debug(`${name} updated`);
        return true;
    }

    /**
     * Evaluates the answer of /web/timerlist for the state TIMER_LIST.
     *
     * @param xml the answer
     */
    private async evaluateTimerList(xml: Answer): Promise<void> {
        if (!isTrue(this.config.timerliste) || !xml?.e2timerlist?.e2timer) {
            // keep the list when the receiver is in deep standby
            return;
        }
        const list = xml.e2timerlist.e2timer.map((timer: Answer) => ({
            title: String(timer.e2name),
            channel: String(timer.e2servicename),
            serviceRef: String(timer.e2servicereference),
            serviceRefName: serviceRefToName(String(timer.e2servicereference)),
            // in ms since version 1.3.4 (#59)
            starTime: String(Number(timer.e2timebegin) * 1000),
            endTime: String(Number(timer.e2timeend) * 1000),
            duration: String(timer.e2duration),
            subtitle: String(timer.e2description),
            description: String(timer.e2descriptionextended),
        }));
        if (!(await this.setList('enigma2.TIMER_LIST', list, 'timer list'))) {
            this.log.debug('no new timer found -> timer list is up to date');
        }
    }

    /**
     * Evaluates the answer of /web/getlocations: reads the movies of all locations for MOVIE_LIST.
     *
     * @param xml the answer
     */
    private async evaluateMovieList(xml: Answer): Promise<void> {
        try {
            if (!this.movieListWanted() || !xml?.e2locations?.e2location) {
                return;
            }
            this.log.debug('updating movie list');

            const movieList: Answer[] = [];
            // list of all services to get the reference of the movies (picons)
            const allServices = await this.getResponse('', PATH.GETALLSERVICES);
            const servicesList: Answer[] = [];
            if (allServices?.e2servicelistrecursive?.e2bouquet) {
                const known = new Set<string>();
                for (const bouquet of allServices.e2servicelistrecursive.e2bouquet) {
                    for (const service of bouquet?.e2servicelist ?? []) {
                        for (const entry of service.e2service ?? []) {
                            // remove duplicates
                            const reference = String(entry.e2servicereference);
                            if (!known.has(reference)) {
                                known.add(reference);
                                servicesList.push(entry);
                            }
                        }
                    }
                }
            }

            for (const dir of xml.e2locations.e2location) {
                await this.getAllMovies(dir, movieList, servicesList);
                await this.delay(500);
            }

            // newest recording first
            movieList.sort((a, b) =>
                b.recordingtime == a.recordingtime ? 0 : +(b.recordingtime > a.recordingtime) || -1,
            );

            if (!(await this.setList('enigma2.MOVIE_LIST', movieList, 'movie list'))) {
                this.log.debug('no new movies found -> movies list is up to date');
            }
        } catch (err) {
            this.log.error(`[GETMOVIELIST] error: ${(err as Error).message}`);
            this.log.error(`[GETMOVIELIST] stack: ${(err as Error).stack}`);
        }
    }

    /**
     * Reads the movies of a directory and its subdirectories with the API of OpenWebif.
     *
     * @param directory the directory
     * @param movieList the movies are added here
     * @param servicesList all services, to find the reference of a movie
     */
    private async getAllMovies(directory: string, movieList: Answer[], servicesList: Answer[]): Promise<void> {
        this.log.debug(`get movies from directory: ${directory}`);

        try {
            // the Dream web interface has no such API
            if (!isTrue(this.config.movieliste) || !isTrue(this.config.Webinterface)) {
                return;
            }
            const result = await this.getResponse('', `/api/movielist?dirname=${encodeURI(directory)}`);
            if (!result) {
                return;
            }
            for (const movie of result.movies ?? []) {
                const service = servicesList.find(entry => String(entry.e2servicename) === String(movie.servicename));
                if (service) {
                    movie.service = String(service.e2servicereference);
                    movie.serviceRefName = serviceRefToName(String(service.e2servicereference));
                }
                movieList.push(movie);
            }
            for (const subDir of result.bookmarks ?? []) {
                await this.getAllMovies(`${directory + subDir}/`, movieList, servicesList);
                await this.delay(500);
            }
        } catch (err) {
            this.log.error(`[getAllMovies] dir: ${directory}, error: ${(err as Error).message}`);
            this.log.error(`[getAllMovies] stack: ${(err as Error).stack}`);
        }
    }

    /**
     * Writes the connection state. When the receiver answers again, all values are read; when it does not
     * answer any more, they are reset.
     *
     * @param status whether the receiver answered
     */
    private async setStatus(status: boolean): Promise<void> {
        if (status === this.isConnected) {
            return;
        }
        this.isConnected = status;
        if (status) {
            this.log.info('enigma2 Verbunden!');
            await this.setStateAsync('enigma2-CONNECTION', true, true);
            await this.queryAll(this.wanted(CONNECT_QUERIES));
        } else {
            this.log.info(`enigma2: ${this.config.IPAddress}:${this.config.Port} ist nicht erreichbar!`);
            await this.setStateAsync('enigma2-CONNECTION', false, true);
            await this.setStateAsync('enigma2.isRecording', false, true);
            for (const [id, val] of Object.entries(DISCONNECTED_VALUES)) {
                // the picon exists with OpenWebif only (#449)
                if (id !== 'enigma2.CHANNEL_PICON' || isTrue(this.config.Webinterface)) {
                    await this.setStateAsync(id, val, true);
                }
            }
        }
    }
}

if (require.main !== module) {
    // Export the constructor in compact mode
    module.exports = (options: Partial<utils.AdapterOptions> | undefined) => new Enigma2(options);
} else {
    // otherwise start the instance directly
    (() => new Enigma2())();
}
