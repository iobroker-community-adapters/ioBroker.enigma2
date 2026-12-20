/** The custom element */
export const TAG = 'iob-enigma2-remote';
/** The module and its manifest in `admin/webcomponents/` (`common.webComponents` in io-package.json) */
export const MODULE_FILE = 'enigma2-remote.js';
export const MANIFEST_FILE = 'enigma2-remote.json';
export const ADAPTER = 'enigma2';

/**
 * Key codes of the receiver (Linux input codes), written into `command.REMOTE-CONTROL`. The adapter sends them with
 * `/web/remotecontrol?command=<code>&rcu=advanced`.
 */
export const KEY = {
    KEY_1: 2,
    KEY_2: 3,
    KEY_3: 4,
    KEY_4: 5,
    KEY_5: 6,
    KEY_6: 7,
    KEY_7: 8,
    KEY_8: 9,
    KEY_9: 10,
    KEY_0: 11,
    UP: 103,
    LEFT: 105,
    RIGHT: 106,
    DOWN: 108,
    MUTE: 113,
    VOLUME_DOWN: 114,
    VOLUME_UP: 115,
    STOP: 128,
    MENU: 139,
    PLAY_PAUSE: 164,
    RECORD: 167,
    REWIND: 168,
    EXIT: 174,
    FAST_FORWARD: 208,
    OK: 352,
    INFO: 358,
    EPG: 365,
    TV: 377,
    RADIO: 385,
    TEXT: 388,
    AUDIO: 392,
    VIDEO: 393,
    RED: 398,
    GREEN: 399,
    YELLOW: 400,
    BLUE: 401,
    CHANNEL_UP: 402,
    CHANNEL_DOWN: 403,
} as const;

/** Values of `Message.Type` */
export const MESSAGE_TYPES = [0, 1, 2, 3] as const;

/** How long the component waits for an answer of the adapter in ms */
export const SEND_TO_TIMEOUT = 20_000;

/** The list of channels is read again when it is older than this in ms and the programme changes */
export const CHANNELS_MAX_AGE = 5 * 60_000;
