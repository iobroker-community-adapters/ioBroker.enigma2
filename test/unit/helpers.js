'use strict';

// Stand-ins for @iobroker/adapter-core and node:http, so the compiled adapter in build/ runs
// without js-controller and without a receiver.

const { EventEmitter } = require('node:events');
const path = require('node:path');
const sinon = require('sinon');
const proxyquire = require('proxyquire').noCallThru();

const MAIN = path.join(__dirname, '..', '..', 'build', 'main.js');

/** Configuration of a new instance, with the checkboxes stored as booleans */
const DEFAULT_CONFIG = {
    IPAddress: '192.168.0.1',
    Port: '80',
    Username: 'root',
    Password: 'dreambox',
    timerliste: false,
    timercheck: 5000,
    Alexa: false,
    Webinterface: 'true',
    movieliste: false,
    PollingInterval: 5000,
};

/**
 * Creates a replacement for utils.Adapter. Every created adapter is pushed to `instances`.
 *
 * @param {Record<string, any>} config configuration of the instance
 */
function createAdapterClass(config) {
    const instances = [];

    class FakeAdapter extends EventEmitter {
        constructor(options) {
            super();
            this.options = options;
            this.namespace = `${options.name}.0`;
            this.config = { ...config };
            this.log = { debug: sinon.stub(), info: sinon.stub(), warn: sinon.stub(), error: sinon.stub() };
            /** Objects by local ID, as the adapter wrote them */
            this.objects = {};
            /** Last state by local ID, as the adapter wrote it */
            this.states = {};
            /** Objects of other namespaces by ID, e.g. system.adapter.enigma2.0 */
            this.foreignObjects = {};
            /** Intervals created with this.setInterval */
            this.intervals = [];
            /** Timers created with this.setTimeout */
            this.timers = [];

            this.getStateAsync = sinon.spy(async id => this.states[id] ?? null);
            this.setStateAsync = sinon.spy(async (id, state, ack) => {
                const value =
                    state !== null && typeof state === 'object' && !Array.isArray(state)
                        ? state
                        : { val: state, ack: !!ack };
                // like js-controller: a state without val keeps the old value
                const old = this.states[id];
                this.states[id] = 'val' in value ? { ...value } : { ...value, val: old ? old.val : null };
            });
            this.setObjectNotExistsAsync = sinon.spy(async (id, obj) => {
                if (!this.objects[id]) {
                    this.objects[id] = obj;
                }
            });
            this.delObjectAsync = sinon.spy(async id => {
                // like js-controller: the value goes only with its object
                if (this.objects[id]) {
                    delete this.objects[id];
                    delete this.states[id];
                }
            });
            this.delStateAsync = sinon.spy(async id => {
                delete this.states[id];
            });
            this.getObjectAsync = sinon.spy(async id => this.objects[id] ?? null);
            this.extendObjectAsync = sinon.spy(async (id, obj) => {
                const old = this.objects[id] ?? {};
                this.objects[id] = { ...old, ...obj, common: { ...old.common, ...obj.common } };
            });
            /** Answers of sendTo by command */
            this.answers = [];
            this.sendTo = sinon.spy((to, command, message, callback) => {
                this.answers.push({ to, command, message });
                if (typeof callback === 'function') {
                    callback(message);
                }
            });
            this.getForeignObjectAsync = sinon.spy(async id => this.foreignObjects[id] ?? null);
            this.setForeignObjectAsync = sinon.spy(async (id, obj) => {
                this.foreignObjects[id] = obj;
            });
            this.updateConfig = sinon.spy(async newConfig => {
                const id = `system.adapter.${this.namespace}`;
                const obj = this.foreignObjects[id] ?? { native: {} };
                // stands for the encryption of js-controller
                const encrypted = { ...newConfig, Password: `$/aes-192-cbc:${newConfig.Password}` };
                this.foreignObjects[id] = { ...obj, native: { ...obj.native, ...encrypted } };
            });
            this.subscribeStatesAsync = sinon.stub().resolves();
            this.setInterval = sinon.spy((callback, ms) => {
                const interval = { callback, ms, cleared: false };
                this.intervals.push(interval);
                return interval;
            });
            this.clearInterval = sinon.spy(interval => {
                if (interval) {
                    interval.cleared = true;
                }
            });
            this.setTimeout = sinon.spy((callback, ms) => {
                const timer = { callback, ms, cleared: false };
                this.timers.push(timer);
                return timer;
            });
            this.clearTimeout = sinon.spy(timer => {
                if (timer) {
                    timer.cleared = true;
                }
            });
            this.delay = sinon.stub().resolves();
            instances.push(this);
        }

        /** Calls the handlers of an event and waits for them */
        async trigger(event, ...args) {
            for (const listener of this.listeners(event)) {
                await listener(...args);
            }
        }

        /** Writes a state like a user: not acknowledged */
        async write(localId, val) {
            await this.trigger('stateChange', `${this.namespace}.${localId}`, { val, ack: false });
        }

        /** Value of a state, or undefined when it was never written */
        val(localId) {
            return this.states[localId]?.val;
        }
    }

    return { FakeAdapter, instances };
}

/** Answers of a receiver with OpenWebif, by path without query */
const RECEIVER = {
    '/web/powerstate': '<e2powerstate><e2instandby>false\n</e2instandby></e2powerstate>',
    '/web/messageanswer':
        '<e2simplexmlresult><e2state>False</e2state><e2statetext>No answer in time</e2statetext></e2simplexmlresult>',
    '/web/about': '<e2abouts><e2about><e2servicename>Das Erste HD</e2servicename></e2about></e2abouts>',
    '/web/vol':
        '<e2volume><e2result>True</e2result><e2resulttext>State</e2resulttext><e2current>42</e2current><e2ismuted>False</e2ismuted></e2volume>',
    '/web/getcurrent': `<e2currentserviceinformation>
        <e2eventlist>
            <e2event>
                <e2eventservicereference>1:0:19:283D:3FB:1:C00000:0:0:0:</e2eventservicereference>
                <e2eventstart>1766250000</e2eventstart>
                <e2eventduration>5400</e2eventduration>
                <e2eventremaining>1800</e2eventremaining>
                <e2eventname>Tatort</e2eventname>
                <e2eventdescription>Krimi</e2eventdescription>
                <e2eventdescriptionextended>Ein Fall in Münster</e2eventdescriptionextended>
            </e2event>
            <e2event>
                <e2eventservicereference>1:0:19:283D:3FB:1:C00000:0:0:0:</e2eventservicereference>
                <e2eventstart>1766255400</e2eventstart>
                <e2eventduration>1800</e2eventduration>
                <e2eventremaining>1800</e2eventremaining>
                <e2eventname>Tagesthemen</e2eventname>
                <e2eventdescription>Nachrichten</e2eventdescription>
                <e2eventdescriptionextended>N/A</e2eventdescriptionextended>
            </e2event>
        </e2eventlist>
    </e2currentserviceinformation>`,
    '/web/timerlist': `<e2timerlist>
        <e2timer>
            <e2servicereference>1:0:19:283D:3FB:1:C00000:0:0:0:</e2servicereference>
            <e2servicename>Das Erste HD</e2servicename>
            <e2name>Tatort</e2name>
            <e2description>Krimi</e2description>
            <e2descriptionextended>Ein Fall in Münster</e2descriptionextended>
            <e2timebegin>1766250000</e2timebegin>
            <e2timeend>1766255400</e2timeend>
            <e2duration>5400</e2duration>
            <e2state>0</e2state>
        </e2timer>
    </e2timerlist>`,
    '/web/getlocations': '<e2locations><e2location>/media/hdd/movie/</e2location></e2locations>',
    '/web/getallservices': `<e2servicelistrecursive>
        <e2bouquet>
            <e2servicereference>1:7:1:0:0:0:0:0:0:0:FROM BOUQUET "userbouquet.favourites.tv"</e2servicereference>
            <e2servicename>Favourites (TV)</e2servicename>
            <e2servicelist>
                <e2service>
                    <e2servicereference>1:0:19:283D:3FB:1:C00000:0:0:0:</e2servicereference>
                    <e2servicename>Das Erste HD</e2servicename>
                </e2service>
                <e2service>
                    <e2servicereference>1:0:19:283D:3FB:1:C00000:0:0:0:</e2servicereference>
                    <e2servicename>Das Erste HD</e2servicename>
                </e2service>
            </e2servicelist>
        </e2bouquet>
    </e2servicelistrecursive>`,
    '/api/movielist': JSON.stringify({
        result: true,
        movies: [
            {
                filename: '/media/hdd/movie/20261219 2015 - Das Erste HD - Tatort.ts',
                servicename: 'Das Erste HD',
                eventname: 'Tatort',
                recordingtime: 1766171700,
            },
        ],
        bookmarks: [],
    }),
    '/web/deviceinfo': `<e2deviceinfo>
        <e2webifversion>OWIF 2.2.0</e2webifversion>
        <e2devicename>solo4k</e2devicename>
        <e2network><e2interface><e2name>eth0</e2name><e2ip>192.168.0.1</e2ip></e2interface></e2network>
        <e2hdds><e2hdd><e2capacity>931.513 GB</e2capacity><e2free>500.0 GB</e2free></e2hdd></e2hdds>
    </e2deviceinfo>`,
    '/web/remotecontrol': '<e2remotecontrol><e2result>True</e2result></e2remotecontrol>',
    '/web/message':
        '<e2simplexmlresult><e2state>True</e2state><e2statetext>Message sent</e2statetext></e2simplexmlresult>',
    '/web/zap':
        '<e2simplexmlresult><e2state>True</e2state><e2statetext>Active service is now</e2statetext></e2simplexmlresult>',
    '/web/getservices': call =>
        call.path.includes('sRef=')
            ? `<e2servicelist>
        <e2service>
            <e2servicereference>1:64:1:0:0:0:0:0:0:0::Öffentlich-Rechtliche</e2servicereference>
            <e2servicename>Öffentlich-Rechtliche</e2servicename>
        </e2service>
        <e2service>
            <e2servicereference>1:0:19:283D:3FB:1:C00000:0:0:0:</e2servicereference>
            <e2servicename>Das Erste HD</e2servicename>
        </e2service>
        <e2service>
            <e2servicereference>1:0:19:2B66:3F3:1:C00000:0:0:0:</e2servicereference>
            <e2servicename>ZDF HD</e2servicename>
        </e2service>
    </e2servicelist>`
            : `<e2servicelist>
        <e2service>
            <e2servicereference>1:7:1:0:0:0:0:0:0:0:FROM BOUQUET "userbouquet.favourites.tv" ORDER BY bouquet</e2servicereference>
            <e2servicename>Favourites (TV)</e2servicename>
        </e2service>
        <e2service>
            <e2servicereference>1:7:1:0:0:0:0:0:0:0:FROM BOUQUET "userbouquet.sport.tv" ORDER BY bouquet</e2servicereference>
            <e2servicename>Sport</e2servicename>
        </e2service>
    </e2servicelist>`,
    '/web/epgnow': `<e2eventlist>
        <e2event>
            <e2eventid>4711</e2eventid>
            <e2eventstart>1766250000</e2eventstart>
            <e2eventduration>5400</e2eventduration>
            <e2eventtitle>Tatort</e2eventtitle>
            <e2eventservicereference>1:0:19:283D:3FB:1:C00000:0:0:0:</e2eventservicereference>
            <e2eventservicename>Das Erste HD</e2eventservicename>
        </e2event>
        <e2event>
            <e2eventid>None</e2eventid>
            <e2eventstart>None</e2eventstart>
            <e2eventduration>None</e2eventduration>
            <e2eventtitle>None</e2eventtitle>
            <e2eventservicereference>1:0:19:2B66:3F3:1:C00000:0:0:0:</e2eventservicereference>
            <e2eventservicename>ZDF HD</e2eventservicename>
        </e2event>
    </e2eventlist>`,
    '/web/movielist': `<e2movielist>
        <e2movie>
            <e2servicereference>1:0:0:0:0:0:0:0:0:0:/media/hdd/movie/20261218 2015 - ZDF HD - Krimi.ts</e2servicereference>
            <e2title>Krimi</e2title>
            <e2description>Folge 1</e2description>
            <e2servicename>ZDF HD</e2servicename>
            <e2time>1766085300</e2time>
            <e2length>89:58</e2length>
        </e2movie>
        <e2movie>
            <e2servicereference>1:0:0:0:0:0:0:0:0:0:/media/hdd/movie/20261219 2015 - Das Erste HD - Tatort.ts</e2servicereference>
            <e2title>Tatort</e2title>
            <e2description>Ein Fall in Münster</e2description>
            <e2servicename>Das Erste HD</e2servicename>
            <e2time>1766171700</e2time>
            <e2length>90:12</e2length>
        </e2movie>
    </e2movielist>`,
    '/web/timerdelete':
        '<e2simplexmlresult><e2state>True</e2state><e2statetext>Timer deleted</e2statetext></e2simplexmlresult>',
};

/**
 * Answers a request like a receiver with OpenWebif. Override single paths with `answers`.
 *
 * @param {Record<string, any>} [answers] answers by path without query: a body, an object with statusCode and body,
 *  an Error for a failed connection, or a function of the call that returns one of them
 */
function receiver(answers = {}) {
    const all = { ...RECEIVER, ...answers };
    return call => {
        let answer = all[call.path.split('?')[0]];
        if (typeof answer === 'function') {
            answer = answer(call);
        }
        if (answer === undefined) {
            return { statusCode: 404, body: '' };
        }
        return typeof answer === 'string' ? { statusCode: 200, body: answer } : answer;
    };
}

/**
 * Creates a replacement for node:http. `respond` gets `{ path, headers }` and returns `{ statusCode, body }`,
 * an Error for a failed connection, or null for a receiver that never answers.
 *
 * @param {(call: {path: string, headers: Record<string, unknown>}) => any} respond
 */
function createHttp(respond) {
    const calls = [];
    const state = { pending: 0 };
    const get = sinon.spy((options, onResponse) => {
        // like node:http, both are thrown before the request is sent
        const port = Number(options.port);
        if (!Number.isInteger(port) || port < 0 || port > 65535) {
            const error = new RangeError(`options.port should be >= 0 and < 65536. Received ${options.port}.`);
            /** @type {any} */ (error).code = 'ERR_SOCKET_BAD_PORT';
            throw error;
        }
        if (/[^\u0021-\u00ff]/.test(options.path)) {
            const error = new TypeError('Request path contains unescaped characters');
            /** @type {any} */ (error).code = 'ERR_UNESCAPED_CHARACTERS';
            throw error;
        }
        const req = /** @type {any} */ (new EventEmitter());
        req.destroy = sinon.spy(error => {
            if (error) {
                setImmediate(() => req.emit('error', error));
            }
        });
        req.setTimeout = sinon.spy((ms, callback) => {
            req.timeout = { ms, callback };
        });
        const call = { path: options.path, headers: options.headers ?? {}, options, req };
        calls.push(call);
        state.pending++;
        setImmediate(() => {
            const answer = respond(call);
            if (answer === null) {
                // never answers; state.pending stays up until the request is given up
                req.once('error', () => state.pending--);
                return;
            }
            state.pending--;
            if (answer instanceof Error) {
                req.emit('error', answer);
                return;
            }
            const res = /** @type {any} */ (new EventEmitter());
            res.statusCode = answer.statusCode ?? 200;
            res.headers = answer.headers ?? {};
            res.setEncoding = () => {};
            res.resume = () => {};
            onResponse(res);
            if (answer.body) {
                res.emit('data', answer.body);
            }
            if (answer.abort) {
                // the connection breaks off in the middle of the answer
                res.emit('error', new Error('aborted'));
                req.emit('close');
                return;
            }
            res.emit('end');
            req.emit('close');
        });
        return req;
    });
    return { get, calls, state };
}

/**
 * Loads build/main.js with the replacements and returns the factory of the adapter.
 *
 * @param {{ http?: ReturnType<typeof createHttp>, config?: Record<string, any> }} [options]
 */
function loadAdapter(options = {}) {
    const { FakeAdapter, instances } = createAdapterClass({ ...DEFAULT_CONFIG, ...options.config });
    const http = options.http ?? createHttp(receiver());
    const createAdapter = proxyquire(MAIN, {
        '@iobroker/adapter-core': { Adapter: FakeAdapter },
        'node:http': { get: http.get },
    });
    return { createAdapter, instances, http };
}

/**
 * Waits until the adapter has handled all answers of the receiver.
 *
 * @param {ReturnType<typeof createHttp>} http
 */
async function settle(http) {
    let idle = 0;
    for (let i = 0; i < 5000 && idle < 20; i++) {
        await new Promise(resolve => setImmediate(resolve));
        idle = http.state.pending === 0 ? idle + 1 : 0;
    }
}

/**
 * Paths of all requests, with query
 *
 * @param {ReturnType<typeof createHttp>} http
 */
function paths(http) {
    return http.calls.map(call => call.path);
}

module.exports = { DEFAULT_CONFIG, RECEIVER, loadAdapter, createHttp, receiver, settle, paths };
