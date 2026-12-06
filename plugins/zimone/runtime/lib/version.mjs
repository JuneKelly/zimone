import fs from 'node:fs';

// The plugin's version, from its manifest. The server reports it to the page and the watcher, and
// records it in server.json, so that parts from different zimone versions notice each other.
const manifest = new URL('../../.claude-plugin/plugin.json', import.meta.url);
const { version } = JSON.parse(fs.readFileSync(manifest, 'utf8'));
if (typeof version !== 'string' || !version) throw new Error(`${manifest.pathname}: "version" must be a non-empty string`);

export const PLUGIN_VERSION = version;
