// ioBroker eslint template configuration file for js and ts files
import config from '@iobroker/eslint-config';

export default [
    ...config,
    {
        // specify files to exclude from linting here
        ignores: [
            '.dev-server/',
            '.vscode/',
            'test/**/*.js',
            '*.config.mjs',
            'build',
            // Blockly block, browser code
            'admin/blockly.js',
            '**/adapter-config.d.ts',
        ],
    },
];
