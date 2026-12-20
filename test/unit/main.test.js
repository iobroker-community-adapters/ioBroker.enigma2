'use strict';

const assert = require('node:assert/strict');
const sinon = require('sinon');
const { loadAdapter, createHttp, receiver, settle, paths } = require('./helpers');

/**
 * Starts an adapter against the simulated receiver.
 *
 * @param {{ http?: any, config?: Record<string, any> }} [options]
 */
async function startAdapter(options = {}) {
    const loaded = loadAdapter(options);
    const adapter = loaded.createAdapter();
    await adapter.trigger('ready');
    return { adapter, http: loaded.http };
}

/**
 * Runs the polling interval once and waits for all answers.
 *
 * @param {any} adapter
 * @param {any} http
 */
async function poll(adapter, http) {
    await adapter.intervals[0].callback();
    await settle(http);
}

describe('start', () => {
    it('exports a factory that keeps the instance options', () => {
        const { createAdapter, instances } = loadAdapter();
        const adapter = createAdapter({ instance: 3 });
        assert.equal(adapter, instances[0]);
        assert.equal(adapter.options.instance, 3);
        assert.equal(adapter.options.name, 'enigma2');
    });

    it('creates the states, sets the message defaults and starts polling', async () => {
        const { adapter, http } = await startAdapter();
        assert.equal(adapter.objects['enigma2.PROGRAMM'].common.role, 'state');
        assert.equal(adapter.objects['enigma2.VOLUME'].common.role, 'level.volume');
        assert.equal(adapter.objects['enigma2.BOX_IP'].common.role, 'info.ip');
        assert.ok(adapter.objects['enigma2.CHANNEL_PICON'], 'OpenWebif has picons');
        assert.equal(adapter.objects['enigma2.TIMER_LIST'], undefined);
        assert.equal(adapter.objects['enigma2.MOVIE_LIST'], undefined);
        assert.equal(adapter.objects['Alexa_Command.Mute'], undefined);
        sinon.assert.calledWith(adapter.delObjectAsync, 'Alexa_Command.Standby');

        assert.deepEqual(adapter.states['Message.Type'], { val: 1, ack: true });
        assert.deepEqual(adapter.states['Message.Timeout'], { val: 15, ack: true });
        assert.deepEqual(adapter.states['enigma2-CONNECTION'], { val: false, ack: true });
        sinon.assert.calledOnceWithExactly(adapter.subscribeStatesAsync, '*');

        assert.deepEqual(
            adapter.intervals.map(interval => interval.ms),
            [5000, 30_000, 30 * 60_000],
        );
        assert.equal(http.calls.length, 0, 'the first request is sent by the polling interval');
    });

    it('creates the states of the switched on settings', async () => {
        const { adapter } = await startAdapter({
            config: { Alexa: true, timerliste: true, movieliste: true, Webinterface: 'false' },
        });
        assert.ok(adapter.objects['Alexa_Command.Standby']);
        assert.ok(adapter.objects['Alexa_Command.Mute']);
        assert.ok(adapter.objects['enigma2.TIMER_LIST']);
        assert.ok(adapter.objects['enigma2.MOVIE_LIST']);
        assert.equal(adapter.objects['enigma2.CHANNEL_PICON'], undefined);
    });

    it('stores checkboxes of version 1.x as booleans and waits for the restart', async () => {
        const { createAdapter, http } = loadAdapter({
            config: { timerliste: 'true', movieliste: 'false', Alexa: 'false' },
        });
        const adapter = createAdapter();
        adapter.foreignObjects['system.adapter.enigma2.0'] = {
            native: { timerliste: 'true', movieliste: 'false', Alexa: 'false' },
        };
        await adapter.trigger('ready');
        assert.deepEqual(adapter.foreignObjects['system.adapter.enigma2.0'].native, {
            timerliste: true,
            movieliste: false,
            Alexa: false,
        });
        assert.equal(adapter.intervals.length, 0);
        assert.equal(http.calls.length, 0);
    });
});

describe('polling', () => {
    it('reads all values when the receiver answers', async () => {
        const { adapter, http } = await startAdapter();
        await poll(adapter, http);

        // the first answer starts the queries after connecting, they run next to the polling
        for (const expected of [
            '/web/powerstate',
            '/web/messageanswer?getanswer=now',
            '/web/about',
            '/web/vol',
            '/web/getcurrent',
            '/web/timerlist',
            '/web/getlocations',
            '/web/deviceinfo',
        ]) {
            assert.ok(paths(http).includes(expected), `${expected} was not requested`);
        }
        assert.equal(
            http.calls[0].headers.Authorization,
            `Basic ${Buffer.from('root:dreambox').toString('base64')}`,
        );

        assert.deepEqual(adapter.states['enigma2-CONNECTION'], { val: true, ack: true });
        assert.equal(adapter.val('enigma2.STANDBY'), false);
        assert.equal(adapter.val('enigma2.MESSAGE_ANSWER'), 'No answer in time');
        assert.equal(adapter.val('enigma2.CHANNEL'), 'Das Erste HD');
        assert.equal(adapter.val('enigma2.VOLUME'), 42);
        assert.equal(adapter.val('enigma2.MUTED'), false);
        assert.equal(adapter.val('enigma2.PROGRAMM'), 'Tatort');
        assert.equal(adapter.val('enigma2.PROGRAMM_INFO'), 'Ein Fall in Münster');
        assert.equal(adapter.val('enigma2.PROGRAMM_AFTER'), 'Tagesthemen');
        assert.equal(adapter.val('enigma2.PROGRAMM_AFTER_INFO'), 'N/A');
        assert.equal(adapter.val('enigma2.EVENTDESCRIPTION'), 'Krimi');
        assert.equal(adapter.val('enigma2.EVENTDURATION'), '01:30:00');
        assert.equal(adapter.val('enigma2.EVENTDURATION_MIN'), 90);
        assert.equal(adapter.val('enigma2.EVENTREMAINING'), '30:00');
        assert.equal(adapter.val('enigma2.EVENTREMAINING_MIN'), 30);
        assert.equal(adapter.val('enigma2.EVENT_PROGRESS_PERCENT'), 67);
        assert.equal(adapter.val('enigma2.EVENT_TIME_PASSED'), '01:00:00');
        assert.match(adapter.val('enigma2.EVENT_TIME_START'), /^\d{1,2}:\d\d$/);
        assert.match(adapter.val('enigma2.EVENT_TIME_END'), /^\d{1,2}:\d\d$/);
        assert.equal(adapter.val('enigma2.CHANNEL_SERVICEREFERENCE'), '1:0:19:283D:3FB:1:C00000:0:0:0:');
        assert.equal(adapter.val('enigma2.CHANNEL_SERVICEREFERENCE_NAME'), '1_0_19_283D_3FB_1_C00000_0_0_0');
        assert.equal(
            adapter.val('enigma2.CHANNEL_PICON'),
            'http://192.168.0.1:80/picon/1_0_19_283D_3FB_1_C00000_0_0_0.png',
        );
        assert.equal(adapter.val('enigma2.Timer_is_set'), true);
        assert.equal(adapter.val('enigma2.isRecording'), false);
        assert.equal(adapter.val('enigma2.MODEL'), 'solo4k');
        assert.equal(adapter.val('enigma2.WEB_IF_VERSION'), 'OWIF 2.2.0');
        assert.equal(adapter.val('enigma2.NETWORK'), 'eth0');
        assert.equal(adapter.val('enigma2.BOX_IP'), '192.168.0.1');
    });

    it('writes the timer list in ms when it is switched on', async () => {
        const { adapter, http } = await startAdapter({ config: { timerliste: true } });
        await poll(adapter, http);
        const list = JSON.parse(adapter.val('enigma2.TIMER_LIST'));
        assert.deepEqual(list, [
            {
                title: 'Tatort',
                channel: 'Das Erste HD',
                serviceRef: '1:0:19:283D:3FB:1:C00000:0:0:0:',
                serviceRefName: '1_0_19_283D_3FB_1_C00000_0_0_0',
                starTime: '1766250000000',
                endTime: '1766255400000',
                duration: '5400',
                subtitle: 'Krimi',
                description: 'Ein Fall in Münster',
            },
        ]);
    });

    it('reports a recording', async () => {
        const recording = receiver({
            '/web/timerlist': '<e2timerlist><e2timer><e2state>2</e2state></e2timer></e2timerlist>',
        });
        const http = createHttp(recording);
        const { adapter } = await startAdapter({ http });
        await poll(adapter, http);
        assert.equal(adapter.val('enigma2.isRecording'), true);
        assert.equal(adapter.val('enigma2.Timer_is_set'), true);
    });

    it('resets the values when the receiver does not answer any more', async () => {
        let online = true;
        const answer = receiver();
        const http = createHttp(call => (online ? answer(call) : new Error('connect EHOSTUNREACH')));
        const { adapter } = await startAdapter({ http });
        await poll(adapter, http);
        assert.equal(adapter.val('enigma2.CHANNEL'), 'Das Erste HD');

        online = false;
        await poll(adapter, http);
        assert.deepEqual(adapter.states['enigma2-CONNECTION'], { val: false, ack: true });
        assert.equal(adapter.val('enigma2.CHANNEL'), '');
        assert.equal(adapter.val('enigma2.PROGRAMM'), '');
        assert.equal(adapter.val('enigma2.STANDBY'), true);
        assert.equal(adapter.val('enigma2.VOLUME'), 0);
        assert.equal(adapter.val('enigma2.isRecording'), false);
    });

    it('reads the hard disks and deletes the second one when it is missing', async () => {
        const { adapter, http } = await startAdapter();
        await poll(adapter, http);
        await adapter.intervals[1].callback();
        await settle(http);
        assert.equal(adapter.val('enigma2.HDD_CAPACITY'), '931.513 GB');
        assert.equal(adapter.val('enigma2.HDD_FREE'), '500.0 GB');
        sinon.assert.calledWith(adapter.delObjectAsync, 'enigma2.HDD2_CAPACITY');
    });
});

describe('commands', () => {
    /** Starts an adapter that is connected to the receiver and forgets the requests so far */
    async function connected(options = {}) {
        const started = await startAdapter(options);
        await poll(started.adapter, started.http);
        started.http.calls.length = 0;
        return started;
    }

    it('sends the key code of a button', async () => {
        const { adapter, http } = await connected();
        await adapter.write('command.OK', true);
        await settle(http);
        assert.deepEqual(paths(http), ['/web/remotecontrol?command=352&rcu=advanced']);
    });

    it('sends a main command', async () => {
        const { adapter, http } = await connected();
        await adapter.write('main_command.REBOOT', true);
        await settle(http);
        assert.deepEqual(paths(http), ['/web/powerstate?newstate=2']);
    });

    it('sets the volume and reads it back', async () => {
        const { adapter, http } = await connected();
        await adapter.write('command.SET_VOLUME', 30);
        await settle(http);
        assert.deepEqual(paths(http), ['/web/vol?set=set30', '/web/vol']);
        assert.deepEqual(adapter.states['command.SET_VOLUME'], { val: 30, ack: true });
    });

    it('sends a remote control code', async () => {
        const { adapter, http } = await connected();
        await adapter.write('command.REMOTE-CONTROL', 139);
        await settle(http);
        assert.deepEqual(paths(http), ['/web/remotecontrol?command=139&rcu=advanced']);
        assert.deepEqual(adapter.states['command.REMOTE-CONTROL'], { val: 139, ack: true });
    });

    it('shows a message with the type and timeout of the states', async () => {
        const { adapter, http } = await connected();
        await adapter.write('Message.Type', 2);
        await adapter.write('Message.Timeout', 30);
        await adapter.write('Message.Text', 'Essen ist fertig & warm');
        await settle(http);
        assert.deepEqual(paths(http), ['/web/message?text=Essen%20ist%20fertig%20%26%20warm&type=2&timeout=30']);
        assert.deepEqual(adapter.states['Message.Text'], { val: 'Essen ist fertig & warm', ack: true });
        assert.deepEqual(adapter.states['Message.Type'], { val: 2, ack: true });
    });

    it('ignores acknowledged states', async () => {
        const { adapter, http } = await connected();
        await adapter.trigger('stateChange', 'enigma2.0.command.OK', { val: true, ack: true });
        await settle(http);
        assert.equal(http.calls.length, 0);
    });

    it('takes a message of the Blockly block', async () => {
        const { adapter } = await connected();
        await adapter.trigger('message', {
            command: 'send',
            message: { message: 'Hallo', timeout: '20', msgType: 3 },
        });
        assert.deepEqual(adapter.states['Message.Timeout'], { val: 20, ack: true });
        assert.deepEqual(adapter.states['Message.Type'], { val: 3, ack: true });
        assert.deepEqual(adapter.states['Message.Text'], { val: 'Hallo', ack: false });
    });
});

describe('fixes', () => {
    /** Starts an adapter that is connected to the receiver and forgets the requests so far */
    async function connected(options = {}) {
        const started = await startAdapter(options);
        await poll(started.adapter, started.http);
        started.http.calls.length = 0;
        return started;
    }

    it('zaps to a recording whose path contains spaces (#447)', async () => {
        const { adapter, http } = await connected();
        const recording = '1:0:0:0:0:0:0:0:0:0:/media/hdd/movie/My Show/Season 01/2026 - Title.ts';
        await adapter.write('command.ZAP', recording);
        await settle(http);
        assert.deepEqual(paths(http), [`/web/zap?sRef=${encodeURIComponent(recording)}`]);
        assert.deepEqual(adapter.states['command.ZAP'], { val: recording, ack: true });
    });

    it('does not zap to an empty service reference (#447)', async () => {
        const { adapter, http } = await connected();
        await adapter.write('command.ZAP', '');
        await settle(http);
        assert.equal(http.calls.length, 0);
        assert.deepEqual(adapter.states['command.ZAP'], { val: '', ack: true });
    });

    it('survives a request that node:http refuses before sending it (#447)', async () => {
        const { adapter, http } = await startAdapter({ config: { Port: 'abc' } });
        await poll(adapter, http);
        await adapter.write('command.OK', true);
        assert.equal(http.calls.length, 0);
        sinon.assert.calledWithMatch(adapter.log.warn, /Cannot send request '\/web\/powerstate'/);
        assert.deepEqual(adapter.states['command.OK'], { val: true, ack: true });
    });

    it('presses a button only once when a client resets it to false (#447)', async () => {
        const { adapter, http } = await connected();
        await adapter.write('command.PLAY_PAUSE', true);
        await adapter.write('command.PLAY_PAUSE', false);
        await adapter.write('main_command.STANDBY', false);
        await adapter.write('command.VOLUME_UP', false);
        await adapter.write('enigma2.Update', false);
        await settle(http);
        assert.deepEqual(paths(http), ['/web/remotecontrol?command=164&rcu=advanced']);
        assert.deepEqual(adapter.states['command.PLAY_PAUSE'], { val: false, ack: true });
        assert.deepEqual(adapter.states['main_command.STANDBY'], { val: false, ack: true });
        assert.deepEqual(adapter.states['command.VOLUME_UP'], { val: false, ack: true });
    });

    it('raises the volume when VOLUME_UP is pressed', async () => {
        const { adapter, http } = await connected();
        await adapter.write('command.VOLUME_UP', true);
        await settle(http);
        assert.deepEqual(paths(http), ['/web/vol?set=up', '/web/vol']);
    });

    it('does not take the status enigma2.STANDBY for the button main_command.STANDBY', async () => {
        const { adapter, http } = await connected();
        await adapter.write('enigma2.STANDBY', true);
        await settle(http);
        assert.equal(http.calls.length, 0);
    });

    it('toggles mute for Alexa only when the sound has to change (#447)', async () => {
        const { adapter, http } = await connected({ config: { Alexa: true } });
        assert.equal(adapter.val('enigma2.MUTED'), false);

        await adapter.write('Alexa_Command.Mute', true);
        await settle(http);
        assert.deepEqual(paths(http), ['/web/vol'], 'sound is on already');

        http.calls.length = 0;
        await adapter.write('Alexa_Command.Mute', false);
        await settle(http);
        assert.deepEqual(paths(http), ['/web/remotecontrol?command=113', '/web/vol']);
    });

    it('calls the unload callback and clears the intervals', async () => {
        const { adapter } = await startAdapter();
        const callback = sinon.stub();
        await adapter.trigger('unload', callback);
        sinon.assert.calledOnceWithExactly(callback);
        assert.ok(adapter.intervals.every(interval => interval.cleared));
    });

    it('fills the movie list with the API of OpenWebif', async () => {
        const { adapter, http } = await startAdapter({ config: { movieliste: true } });
        await poll(adapter, http);
        assert.ok(paths(http).includes('/api/movielist?dirname=/media/hdd/movie/'));
        const list = JSON.parse(adapter.val('enigma2.MOVIE_LIST'));
        assert.equal(list.length, 1);
        assert.equal(list[0].eventname, 'Tatort');
        assert.equal(list[0].service, '1:0:19:283D:3FB:1:C00000:0:0:0:');
        assert.equal(list[0].serviceRefName, '1_0_19_283D_3FB_1_C00000_0_0_0');
    });

    it('does not write the password into the log', async () => {
        const { adapter } = await startAdapter();
        for (const level of ['debug', 'info', 'warn', 'error']) {
            for (const call of adapter.log[level].getCalls()) {
                assert.ok(!String(call.args[0]).includes('dreambox'), `password logged: ${call.args[0]}`);
            }
        }
    });

    it('gives up a request without answer and skips polling while a query runs', async () => {
        const http = createHttp(() => null);
        const { adapter } = await startAdapter({ http });
        const running = adapter.intervals[0].callback();
        await settle(http);
        assert.equal(http.calls.length, 1);
        assert.equal(http.calls[0].options.timeout, 30_000);

        await adapter.intervals[0].callback();
        assert.equal(http.calls.length, 1, 'the second interval does not start another query');

        // the request times out, the connection is reported as lost
        http.calls[0].timedOut = true;
        http.calls[0].req.emit('timeout');
        await settle(http);
        assert.deepEqual(adapter.states['enigma2-CONNECTION'], { val: false, ack: true });
        assert.ok(http.calls.length > 1, 'the query goes on with the next request');

        // let the other requests of the query time out as well
        while (http.calls.some(call => !call.timedOut)) {
            for (const call of http.calls.filter(call => !call.timedOut)) {
                call.timedOut = true;
                call.req.emit('timeout');
            }
            await settle(http);
        }
        await running;
    });

    it('goes on when an answer breaks off', async () => {
        const http = createHttp(
            receiver({ '/web/getcurrent': { statusCode: 200, body: '<e2currentserviceinformation>', abort: true } }),
        );
        const { adapter } = await startAdapter({ http });
        await poll(adapter, http);
        assert.equal(adapter.val('enigma2.CHANNEL'), 'Das Erste HD');
        assert.equal(adapter.val('enigma2.Timer_is_set'), true, 'the requests after the broken one are sent');

        // the polling is not blocked
        http.calls.length = 0;
        await poll(adapter, http);
        assert.ok(paths(http).includes('/web/powerstate'));
    });

    it('uses 5 s for an invalid polling interval', async () => {
        const { adapter } = await startAdapter({ config: { PollingInterval: '' } });
        assert.equal(adapter.intervals[0].ms, 5000);
        sinon.assert.calledWithMatch(adapter.log.warn, /Invalid polling interval/);
    });

    it('ignores a message without text', async () => {
        const { adapter } = await startAdapter();
        await adapter.trigger('message', { command: 'send', message: { timeout: 10 } });
        await adapter.trigger('message', { command: 'send', message: 'Hallo' });
        assert.equal(adapter.states['Message.Text'], undefined);
        assert.equal(adapter.val('Message.Timeout'), 15);
        sinon.assert.calledTwice(adapter.log.warn);
    });

    it('keeps type and timeout when the message has none', async () => {
        const { adapter } = await startAdapter();
        await adapter.trigger('message', { command: 'send', message: { message: 'Hallo' } });
        assert.deepEqual(adapter.states['Message.Timeout'], { val: 15, ack: true });
        assert.deepEqual(adapter.states['Message.Type'], { val: 1, ack: true });
        assert.deepEqual(adapter.states['Message.Text'], { val: 'Hallo', ack: false });
    });

    it('updates the timer list with Timer.Update', async () => {
        const { adapter, http } = await connected({ config: { timerliste: true } });
        await adapter.delObjectAsync('enigma2.TIMER_LIST');
        await adapter.write('Timer.Update', true);
        await settle(http);
        assert.deepEqual(paths(http), ['/web/timerlist']);
        assert.equal(JSON.parse(adapter.val('enigma2.TIMER_LIST'))[0].title, 'Tatort');
    });
});

describe('password', () => {
    const SECRET = 'a'.repeat(48);

    /**
     * Loads an adapter whose instance object stores the given password.
     *
     * @param {string} stored value in native.Password of the instance object
     * @param {string} [secret] secret of system.config
     */
    function withStoredPassword(stored, secret = SECRET) {
        const loaded = loadAdapter({ config: { Password: 'garbage of decrypting plain text' } });
        const adapter = loaded.createAdapter();
        adapter.foreignObjects['system.adapter.enigma2.0'] = { native: { Password: stored } };
        adapter.foreignObjects['system.config'] = { native: { secret } };
        return { adapter, http: loaded.http };
    }

    it('stores a plain-text password of version 2.3 encrypted and waits for the restart', async () => {
        const { adapter, http } = withStoredPassword('dreambox');
        await adapter.trigger('ready');
        sinon.assert.calledOnceWithExactly(adapter.updateConfig, { Password: 'dreambox' });
        assert.equal(adapter.config.Password, 'dreambox');
        assert.equal(
            adapter.foreignObjects['system.adapter.enigma2.0'].native.Password,
            '$/aes-192-cbc:dreambox',
        );
        assert.equal(adapter.intervals.length, 0);
        assert.equal(http.calls.length, 0);
    });

    it('leaves an encrypted password alone', async () => {
        const { adapter } = withStoredPassword('$/aes-192-cbc:0123456789abcdef');
        await adapter.trigger('ready');
        sinon.assert.notCalled(adapter.updateConfig);
        assert.equal(adapter.intervals.length, 3);
    });

    it('leaves the password alone when the system secret has the old format', async () => {
        const { adapter } = withStoredPassword('dreambox', 'short');
        await adapter.trigger('ready');
        sinon.assert.notCalled(adapter.updateConfig);
        assert.equal(adapter.intervals.length, 3);
    });

    it('leaves an empty password alone', async () => {
        const { adapter } = withStoredPassword('');
        await adapter.trigger('ready');
        sinon.assert.notCalled(adapter.updateConfig);
    });
});

describe('io-package.json', () => {
    const ioPackage = /** @type {any} */ (require('../../io-package.json'));

    it('stores the password encrypted and protects it', () => {
        assert.deepEqual(ioPackage.encryptedNative, ['Password']);
        assert.deepEqual(ioPackage.protectedNative, ['Password']);
        // a new instance takes the default unencrypted
        assert.equal(ioPackage.native.Password, '');
    });

    it('defines the message states with writable roles', () => {
        const common = id => ioPackage.instanceObjects.find(obj => obj._id === id).common;
        assert.equal(common('Message.Text').role, 'text');
        assert.equal(common('Message.Type').role, 'level');
        assert.deepEqual(Object.keys(common('Message.Type').states), ['0', '1', '2', '3']);
        assert.equal(common('Message.Timeout').role, 'level.timer');
        assert.equal(common('Message.Timeout').unit, 's');
    });
});
