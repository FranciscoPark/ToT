/*
 * Starts Google Chrome for the browser checks.
 *
 * On an Apple Silicon Mac, an Intel build of Node runs under Rosetta, and the Chrome it starts inherits that: every
 * page is several times slower. Start Chrome natively instead (through `arch -arm64`); E2E_ROSETTA=1 keeps the
 * emulated browser on purpose.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CHROME_APP = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function translated() {
  if (process.platform !== 'darwin') return false;
  try {
    return execFileSync('/usr/sbin/sysctl', ['-n', 'sysctl.proc_translated'], { encoding: 'utf8' }).trim() === '1';
  } catch {
    return false; // An Intel Mac has no such key.
  }
}

/** Launch headless Chrome, natively when this Node is translated. */
export function launchChrome(chromium) {
  const rosetta = translated();
  const forceRosetta = /^(1|true|yes)$/i.test(process.env.E2E_ROSETTA ?? '');
  let nativeChrome = null;
  if (rosetta && !forceRosetta && existsSync(CHROME_APP)) {
    nativeChrome = path.join(os.tmpdir(), 'tot-e2e-chrome-arm64.sh');
    writeFileSync(nativeChrome, `#!/bin/sh\nexec /usr/bin/arch -arm64 "${CHROME_APP}" "$@"\n`, { mode: 0o755 });
  }
  return chromium.launch(nativeChrome ? { executablePath: nativeChrome, headless: true } : { channel: 'chrome', headless: true });
}
