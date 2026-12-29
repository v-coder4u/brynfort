[Brynfort](../README.md) / [Guides](README.md)

# Development

How to run, test and change Brynfort.

No dependencies and no build step. Edit `server.js` and restart it, or edit `index.html` and reload the page.

- `npm test` runs the tests with Node's built-in runner. They use throwaway folders, so they never touch your Brynfort settings or your agents' settings files.
- `npm run check` checks the syntax of every script.
- `node docs/demo/demo-server.js` serves the dashboard with made-up data on port 7790, for UI work and screenshots. Nothing on your machine is read or changed.
- `PORT=7788 DEVMON_HOME=/tmp/brynfort-test node server.js` runs a second, separate copy. Add `DEVMON_SIMULATE_FREE=8` to fake low memory and make the hooks fire.

Issues and pull requests are welcome. [CLAUDE.md](../CLAUDE.md) describes how the code fits together.

## Screenshots

`node docs/demo/screenshots.js` takes every picture in the README and these guides from the demo, with a throwaway Chrome profile. Never take them from a real Brynfort: that would show your folders and prompts.
