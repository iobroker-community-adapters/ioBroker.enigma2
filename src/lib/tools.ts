/**
 * Reads a boolean of the XML API. xml2js delivers every value as an array of strings.
 *
 * @param value value of xml2js, e.g. `['true\n']`
 */
export function parseBool(value: string[]): boolean {
    const cleanedString = value[0].replace(/(\r|\t\n|\n|\t)/gm, '').toLowerCase();
    return cleanedString === 'true' || cleanedString === 'yes' || cleanedString === '1';
}

/**
 * Formats seconds as `MM:SS` or `HH:MM:SS`. `0` gives `'0'`, a value that is not a number gives `'NaN:NaN:NaN'`.
 *
 * @param sec duration in seconds
 */
export function sec2HMS(sec: number): string {
    if (sec === 0) {
        return '0';
    }

    const secNum = parseInt(String(sec), 10);
    const hours = Math.floor(secNum / 3600);
    const minutes = Math.floor((secNum - hours * 3600) / 60);
    const seconds = secNum - hours * 3600 - minutes * 60;

    const mm = minutes < 10 ? `0${minutes}` : String(minutes);
    const ss = seconds < 10 ? `0${seconds}` : String(seconds);
    if (hours === 0) {
        return `${mm}:${ss}`;
    }
    const hh = hours < 10 ? `0${hours}` : String(hours);
    return `${hh}:${mm}:${ss}`;
}

/**
 * Formats a Unix timestamp as local time `H:MM`, e.g. `9:05` or `20:15`.
 *
 * @param timestamp seconds since 1970
 */
export function formatTime(timestamp: number): string {
    const date = new Date(timestamp * 1000);
    return `${date.getHours()}:${`0${date.getMinutes()}`.slice(-2)}`;
}

/**
 * Turns a service reference into the name of its picon: `1:0:19:283D:3FB:1:C00000:0:0:0:` gives
 * `1_0_19_283D_3FB_1_C00000_0_0_0`.
 *
 * @param serviceReference service reference of enigma2
 */
export function serviceRefToName(serviceReference: string): string {
    return serviceReference.replace(/:/g, '_').slice(0, -1);
}
