/*
 * The lists that the web component asks the adapter for with `sendTo`: bouquets, the channels of a bouquet with
 * their current event, timers and recordings. They are read from the XML API, which OpenWebif and the Dream web
 * interface both have.
 */
import { serviceRefToName } from './tools';

/** An option of a `selectSendTo` setting, as JSON-Config and the web components take it */
export interface Option {
    /** The service reference */
    value: string;
    /** The name */
    label: string;
}

/** A channel of a bouquet */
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

/** A timer of the receiver */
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

/** A recording on the hard disk of the receiver */
export interface Movie {
    /** Plays the recording with /web/zap */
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

/** Texts the receiver writes when it has no value */
const NO_VALUE = new Set(['None', 'N/A']);

/**
 * The text of an XML element: xml2js delivers every value as an array of strings, an element with attributes as
 * an object with `_`.
 *
 * @param value value of xml2js
 */
export function xmlText(value: unknown): string {
    if (Array.isArray(value)) {
        return xmlText(value[0]);
    }
    if (typeof value === 'string') {
        const text = value.trim();
        return NO_VALUE.has(text) ? '' : text;
    }
    if (value && typeof value === 'object' && '_' in value) {
        return xmlText(value._);
    }
    return '';
}

/**
 * A number of an XML element, or undefined when there is none
 *
 * @param value value of xml2js
 */
function xmlNumber(value: unknown): number | undefined {
    const number = parseInt(xmlText(value), 10);
    return Number.isFinite(number) ? number : undefined;
}

/**
 * The entries of a list in an answer, e.g. `e2servicelist.e2service`. An empty list is an empty string in xml2js.
 *
 * @param list the element of the list
 * @param entry name of the entries
 */
function entries(list: unknown, entry: string): Record<string, unknown>[] {
    const element: unknown = Array.isArray(list) ? list[0] : list;
    if (!element || typeof element !== 'object') {
        return [];
    }
    const items = (element as Record<string, unknown>)[entry];
    return Array.isArray(items) ? (items as Record<string, unknown>[]) : [];
}

/**
 * Whether a service reference is a marker (a heading in a bouquet) and not a channel
 *
 * @param serviceRef the service reference
 */
function isMarker(serviceRef: string): boolean {
    // the second field holds the flags; 64 is a marker
    return (parseInt(serviceRef.split(':')[1], 10) & 64) === 64;
}

/**
 * The bouquets in the answer of /web/getservices
 *
 * @param xml the answer
 */
export function parseBouquets(xml: any): Option[] {
    return entries(xml?.e2servicelist, 'e2service')
        .map(service => ({ value: xmlText(service.e2servicereference), label: xmlText(service.e2servicename) }))
        .filter(bouquet => bouquet.value);
}

/**
 * The channels in the answer of /web/getservices?sRef=<bouquet>, with the current events of /web/epgnow
 *
 * @param xml the answer of /web/getservices
 * @param epg the answer of /web/epgnow, or null
 * @param piconBase URL of the picons with a slash at the end, e.g. `http://192.168.0.1:80/picon/`; empty without
 */
export function parseChannels(xml: any, epg: any, piconBase: string): Channel[] {
    const events = new Map<string, { event: string; start?: number; duration?: number }>();
    for (const event of entries(epg?.e2eventlist, 'e2event')) {
        events.set(xmlText(event.e2eventservicereference), {
            event: xmlText(event.e2eventtitle),
            start: xmlNumber(event.e2eventstart),
            duration: xmlNumber(event.e2eventduration),
        });
    }
    const channels: Channel[] = [];
    for (const service of entries(xml?.e2servicelist, 'e2service')) {
        const value = xmlText(service.e2servicereference);
        if (!value || isMarker(value)) {
            continue;
        }
        const channel: Channel = { value, label: xmlText(service.e2servicename) || value };
        const now = events.get(value);
        if (now?.event) {
            channel.event = now.event;
            channel.start = now.start;
            channel.duration = now.duration;
        }
        if (piconBase) {
            channel.picon = `${piconBase}${serviceRefToName(value)}.png`;
        }
        channels.push(channel);
    }
    return channels;
}

/**
 * The timers in the answer of /web/timerlist
 *
 * @param xml the answer
 */
export function parseTimers(xml: any): Timer[] {
    return entries(xml?.e2timerlist, 'e2timer').map(timer => ({
        serviceRef: xmlText(timer.e2servicereference),
        channel: xmlText(timer.e2servicename),
        name: xmlText(timer.e2name),
        description: xmlText(timer.e2description),
        begin: xmlNumber(timer.e2timebegin) ?? 0,
        end: xmlNumber(timer.e2timeend) ?? 0,
        state: xmlNumber(timer.e2state) ?? 0,
        disabled: xmlText(timer.e2disabled) === '1',
    }));
}

/**
 * The recordings in the answer of /web/movielist, newest first
 *
 * @param xml the answer
 */
export function parseMovies(xml: any): Movie[] {
    return entries(xml?.e2movielist, 'e2movie')
        .map(movie => ({
            serviceRef: xmlText(movie.e2servicereference),
            title: xmlText(movie.e2title),
            description: xmlText(movie.e2description),
            channel: xmlText(movie.e2servicename),
            time: xmlNumber(movie.e2time) ?? 0,
            length: xmlText(movie.e2length),
        }))
        .filter(movie => movie.serviceRef)
        .sort((a, b) => b.time - a.time);
}
