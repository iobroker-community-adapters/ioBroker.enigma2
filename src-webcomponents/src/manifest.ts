/**
 * The manifest of `<iob-enigma2-remote>`. Run by the build only (`vite.config.ts`), which writes it as
 * `enigma2-remote.json` next to the module: a host reads that file for its palette and its settings without loading
 * the module.
 */
import type { WebComponentManifest } from '@iobroker/web-components';

// with the extension: `vite.config.ts` imports this file
import { ADAPTER, MODULE_FILE, TAG } from './constants.ts';
import { WORDS } from './i18n.ts';

/** The manifest, as the build writes it into `enigma2-remote.json` */
export function buildManifest(): WebComponentManifest {
    return {
        $schema: 'https://raw.githubusercontent.com/ioBroker/web-components/main/schemas/manifest.json',
        manifestVersion: 1,
        tag: TAG,
        name: WORDS.name,
        description: WORDS.description,
        // admin/enigma2.png, relative to admin/webcomponents/
        icon: '../enigma2.png',
        module: MODULE_FILE,
        size: { width: 360, height: 760 },
        settings: {
            type: 'panel',
            items: {
                instance: { type: 'instance', adapter: ADAPTER, label: WORDS.instance, default: `${ADAPTER}.0` },
                showNowPlaying: { type: 'checkbox', label: WORDS.showNowPlaying, default: true },
                showNumbers: { type: 'checkbox', label: WORDS.showNumbers, default: true },
                showColorKeys: { type: 'checkbox', label: WORDS.showColorKeys, default: true },
                showMediaKeys: { type: 'checkbox', label: WORDS.showMediaKeys, default: true },
                showLists: { type: 'checkbox', label: WORDS.showLists, default: true },
                bouquet: {
                    type: 'selectSendTo',
                    label: WORDS.bouquet,
                    help: WORDS.bouquetHelp,
                    command: 'getBouquets',
                    instance: '${data.instance}',
                    alsoDependsOn: ['instance'],
                    hidden: '!data.showLists',
                },
                confirmPower: { type: 'checkbox', label: WORDS.confirmPower, default: true },
            },
        },
    };
}
