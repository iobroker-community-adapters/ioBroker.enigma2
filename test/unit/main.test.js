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
        assert.equal(adapter.objects['Message.Type'].common.max, 3);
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
