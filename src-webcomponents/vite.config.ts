import { resolve } from 'node:path';
import { checkManifest } from '@iobroker/web-components';
import type { Plugin, UserConfig } from 'vite';

// with the extension: Vite may load its config natively, without a bundler that would add it
import { MANIFEST_FILE, MODULE_FILE } from './src/constants.ts';
import { buildManifest } from './src/manifest.ts';

/**
 * The web component `<iob-enigma2-remote>`: one ES module, `enigma2-remote.js`, and its manifest
 * `enigma2-remote.json` next to it, written into `admin/webcomponents/` (`common.webComponents`), which every host
 * reads as `/adapter/enigma2/webcomponents/`. Plain DOM: no framework, nothing shared with the host but the socket.
 */

/** Writes `enigma2-remote.json` next to the module, checked like a host checks it */
function manifestFile(): Plugin {
    return {
        name: 'enigma2-web-component-manifest',
        generateBundle() {
            const manifest = buildManifest();
            const problem = checkManifest(manifest);
            if (problem) {
                this.error(`${MANIFEST_FILE}: ${problem}`);
            }
            this.emitFile({
                type: 'asset',
                fileName: MANIFEST_FILE,
                source: `${JSON.stringify(manifest, null, 4)}\n`,
            });
        },
    };
}

export default {
    root: import.meta.dirname,
    plugins: [manifestFile()],
    build: {
        target: 'es2022',
        outDir: resolve(import.meta.dirname, '../admin/webcomponents'),
        emptyOutDir: true,
        lib: {
            entry: resolve(import.meta.dirname, 'src/index.ts'),
            formats: ['es'],
            fileName: (): string => MODULE_FILE,
        },
        rollupOptions: {
            output: {
                // library mode keeps whitespace for the bundler of a consumer; this module is loaded as it is
                minify: true,
            },
        },
    },
} satisfies UserConfig;
