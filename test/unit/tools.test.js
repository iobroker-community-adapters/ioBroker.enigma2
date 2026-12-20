'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { formatTime, parseBool, sec2HMS, serviceRefToName } = require(
    path.join(__dirname, '..', '..', 'build', 'lib', 'tools.js'),
);

describe('tools', () => {
    it('parseBool reads the booleans of xml2js', () => {
        assert.equal(parseBool(['true\n']), true);
        assert.equal(parseBool(['\tTrue']), true);
        assert.equal(parseBool(['yes']), true);
        assert.equal(parseBool(['1']), true);
        assert.equal(parseBool(['false\n']), false);
        assert.equal(parseBool(['False']), false);
        assert.equal(parseBool(['']), false);
    });

    it('sec2HMS formats durations', () => {
        assert.equal(sec2HMS(0), '0');
        assert.equal(sec2HMS(59), '00:59');
        assert.equal(sec2HMS(1800), '30:00');
        assert.equal(sec2HMS(5400), '01:30:00');
        assert.equal(sec2HMS(36_000 + 61), '10:01:01');
        assert.equal(sec2HMS(NaN), 'NaN:NaN:NaN');
    });

    it('formatTime gives the local time without leading zero of the hour', () => {
        assert.equal(formatTime(new Date(2026, 11, 20, 9, 5).getTime() / 1000), '9:05');
        assert.equal(formatTime(new Date(2026, 11, 20, 20, 15).getTime() / 1000), '20:15');
    });

    it('serviceRefToName gives the name of the picon', () => {
        assert.equal(serviceRefToName('1:0:19:283D:3FB:1:C00000:0:0:0:'), '1_0_19_283D_3FB_1_C00000_0_0_0');
    });
});
