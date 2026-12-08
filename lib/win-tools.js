// The Windows programs Cortex starts (PowerShell, reg), by their full path in System32: never a name looked up in
// the current folder or the PATH, where a file put there by someone else would be run in their place.
'use strict';
const path = require('path');

const systemRoot = (env = process.env) => env.SystemRoot || env.SYSTEMROOT || env.windir || 'C:\\Windows';
const system32 = (exe, env) => path.win32.join(systemRoot(env), 'System32', exe);
const powershell = (env) => system32(path.win32.join('WindowsPowerShell', 'v1.0', 'powershell.exe'), env);

module.exports = { systemRoot, system32, powershell, POWERSHELL: powershell(), REG: system32('reg.exe') };
