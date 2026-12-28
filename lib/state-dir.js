// Where Brynfort keeps its settings, key, logs and history. The same rule is written in shell in install.sh, uninstall.sh
// and claude/common.sh (test/state-dir.test.js compares them):
//   1. DEVMON_HOME, when set
//   2. next to the app, when a config.json is already there (a clone)
//   3. ~/.brynfort, once Brynfort lives there (it holds a config.json or a token)
//   4. ~/.devmon, when it exists: installs from before 0.11 stay where they are; nothing is moved
//   5. ~/.brynfort: a new install
const fs = require('fs');
const os = require('os');
const path = require('path');

const NEW = '.brynfort', OLD = '.devmon';
const lives = (d) => ['config.json', 'token'].some((f) => fs.existsSync(path.join(d, f)));
function homeState(home = os.homedir()) {
  const now = path.join(home, NEW), old = path.join(home, OLD);
  return !lives(now) && fs.existsSync(old) ? old : now;
}
const stateDir = (app, env = process.env, home = os.homedir()) => env.DEVMON_HOME || (fs.existsSync(path.join(app, 'config.json')) ? app : homeState(home));
module.exports = { stateDir, homeState, NEW, OLD };
