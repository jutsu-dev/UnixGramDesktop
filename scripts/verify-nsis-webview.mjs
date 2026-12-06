import { spawn, execFileSync } from 'node:child_process';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';

const env = process.env;
if (process.platform !== 'win32' || env.GITHUB_ACTIONS !== 'true'
    || env.RUNNER_ENVIRONMENT !== 'github-hosted' || env.RUNNER_ARCH !== 'X64'
    || !/^\d+$/.test(env.GITHUB_RUN_ID ?? '') || !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? '')) {
  throw new Error('WebView2 upgrade verification requires a GitHub-hosted Windows runner.');
}
const [mode, executable, preferences] = process.argv.slice(2);
const id = 'com.unixgram.desktop.community';
const roaming = join(env.APPDATA, id);
const local = join(env.LOCALAPPDATA, id);
const install = join(env.LOCALAPPDATA, 'UnixGram Desktop', 'unixgram-desktop.exe');
if (!['seed', 'verify'].includes(mode) || !executable || resolve(executable) !== install
    || !preferences || resolve(preferences) !== join(roaming, 'client-preferences.json')) {
  throw new Error('Unexpected installed executable or fixture settings path.');
}

const markerName = 'unixgram_ci_upgrade';
const markerUrl = 'https://unixgram-upgrade-fixture.invalid/';
const markers = new Map([[1, 'main-synthetic'], [3, 'third-synthetic']]);
const roots = new Map([
  [1, local],
  [2, join(roaming, 'account-profiles', 'account-2')],
  [3, join(roaming, 'account-profiles', 'account-3')],
]);
const diagnostics = new Map();
let launchedAt = 0;
const legacyBytes = await readFile(preferences);
const legacy = JSON.parse(legacyBytes.toString('utf8').replace(/^\uFEFF/, ''));
if (legacy.activeAccount !== 3 || legacy.accounts?.length !== 3
    || !legacy.accounts.every(({ label }) => label.startsWith('Synthetic '))) {
  throw new Error('Preferences do not contain the expected synthetic fixture.');
}

async function until(description, check, milliseconds = 75_000) {
  const end = Date.now() + milliseconds;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await sleep(350);
  }
  console.error(JSON.stringify({ webviewDiagnostics: [...diagnostics.values()] }));
  throw new Error('Timed out waiting for ' + description);
}

function connection(socketUrl, method, params) {
  return new Promise((resolveReply, reject) => {
    const socket = new WebSocket(socketUrl);
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('WebView2 DevTools timeout: ' + method));
    }, 10_000);
    socket.addEventListener('open', () => socket.send(JSON.stringify({ id: 1, method, params })));
    socket.addEventListener('message', ({ data }) => {
      const reply = JSON.parse(data);
      if (reply.id !== 1) return;
      clearTimeout(timer);
      socket.close();
      if (reply.error) reject(new Error('WebView2 DevTools command failed: ' + method));
      else resolveReply(reply.result);
    });
    socket.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('WebView2 DevTools connection failed'));
    }, { once: true });
  });
}

async function findPorts(root) {
  const entries = await readdir(root, { withFileTypes: true, recursive: true }).catch(() => []);
  const ports = new Set();
  for (const entry of entries) {
    if (!entry.isFile() || entry.name !== 'DevToolsActivePort') continue;
    const portFile = join(entry.parentPath, entry.name);
    const info = await stat(portFile).catch(() => null);
    if (!info || info.mtimeMs < launchedAt - 1000) continue;
    const value = await readFile(portFile, 'utf8').catch(() => '');
    const port = Number(value.split(/\r?\n/)[0]);
    if (port > 1024 && port < 65536) ports.add(port);
  }
  return ports;
}

let listenerCheckedAt = 0;
let slotListeners = [];
function browserListeners(root) {
  if (Date.now() - listenerCheckedAt > 2500) {
    listenerCheckedAt = Date.now();
    const script = `
      $roots = $env:UNIXGRAM_TEST_ROOTS | ConvertFrom-Json
      $listeners = Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -ErrorAction SilentlyContinue
      $browsers = @(Get-CimInstance Win32_Process -Filter "Name = 'msedgewebview2.exe'")
      $owned = foreach ($browser in $browsers) {
        $match = [regex]::Match($browser.CommandLine, '--user-data-dir=(?:"([^"]+)"|([^" ]+))')
        if (!$match.Success) { continue }
        $path = $match.Groups[1].Value + $match.Groups[2].Value
        foreach ($root in $roots) {
          if ($path -eq $root -or $path -eq (Join-Path $root "EBWebView")) {
            $ports = @($listeners | Where-Object OwningProcess -eq $browser.ProcessId | ForEach-Object LocalPort)
            [pscustomobject]@{ root=$root; pid=$browser.ProcessId; ports=$ports }
          }
        }
      }
      ConvertTo-Json -InputObject @($owned) -Compress
    `;
    try {
      slotListeners = JSON.parse(execFileSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        env: { ...env, UNIXGRAM_TEST_ROOTS: JSON.stringify([...roots.values()]) },
        encoding: 'utf8', windowsHide: true, timeout: 5000,
      }));
    } catch {
      slotListeners = [];
    }
  }
  return slotListeners.filter((record) => record.root === root).flatMap((record) => record.ports);
}

async function pageSocket(rootsToSearch, localSettings) {
  const checked = new Set();
  let offlinePage = null;
  for (const root of rootsToSearch) {
    const ports = await findPorts(root);
    if (!ports.size) {
      for (const port of browserListeners(root)) ports.add(port);
    }
    if (!ports.size) {
      const browserPids = slotListeners.filter((record) => record.root === root).map((record) => record.pid);
      diagnostics.set(root, { profile: root, state: 'DevTools listener not found', browserPids });
    }
    for (const port of ports) {
      if (checked.has(port)) continue;
      checked.add(port);
      try {
        const response = await fetch('http://127.0.0.1:' + port + '/json/list', {
          redirect: 'error', signal: AbortSignal.timeout(1500),
        });
        if (!response.ok) {
          diagnostics.set(root, { profile: root, port, http: response.status });
          continue;
        }
        const tabs = await response.json();
        const targets = tabs.map((tab) => {
          try {
            const parsed = new URL(tab.url);
            return [tab.type, parsed.protocol, parsed.hostname];
          } catch {
            return [tab.type, 'unavailable'];
          }
        });
        diagnostics.set(root, { profile: root, port, targets });
        for (const tab of tabs) {
          if (tab.type !== 'page' || !tab.webSocketDebuggerUrl) continue;
          const page = new URL(tab.url);
          const socket = new URL(tab.webSocketDebuggerUrl);
          if (socket.protocol !== 'ws:' || !['localhost', '127.0.0.1'].includes(socket.hostname)
              || Number(socket.port) !== port || !socket.pathname.startsWith('/devtools/page/')) continue;
          if (!localSettings && page.protocol === 'https:'
              && ['unixgram.com', 'www.unixgram.com'].includes(page.hostname)) return socket.href;
          // The synthetic cookie belongs to this slot even if remote DNS or TLS is unavailable.
          if (!localSettings && (page.href === 'about:blank' || page.protocol === 'chrome-error:')) {
            offlinePage ??= socket.href;
          }
          if (localSettings && ['tauri.localhost', 'localhost'].includes(page.hostname)
              && ['/', '/index.html'].includes(page.pathname)) {
            const response = await connection(socket.href, 'Runtime.evaluate', {
              expression: "typeof window.__TAURI_INTERNALS__?.invoke === 'function'", returnByValue: true,
            });
            if (response.result?.value === true) return socket.href;
          }
        }
      } catch (error) {
        diagnostics.set(root, { profile: root, port, cdp: error.cause?.code ?? error.name });
      }
    }
  }
  return offlinePage;
}

function committedMarker(slot) {
  const path = join(roots.get(slot), 'EBWebView', 'Default', 'Network', 'Cookies');
  let database;
  try {
    database = new DatabaseSync(path, { readOnly: true });
    const row = database.prepare('SELECT is_persistent FROM cookies WHERE name=? AND host_key=?')
      .get(markerName, new URL(markerUrl).hostname);
    return row?.is_persistent === 1;
  } catch {
    return false;
  } finally {
    database?.close();
  }
}

async function launched(launchSettings, test) {
  const childEnv = Object.fromEntries(Object.entries(env).filter(([name]) => !/^WEBVIEW2_/i.test(name)));
  childEnv.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-address=127.0.0.1 --remote-debugging-port=0';
  diagnostics.clear();
  listenerCheckedAt = 0;
  slotListeners = [];
  launchedAt = Date.now();
  const client = spawn(executable, launchSettings ? ['--settings'] : [], {
    cwd: dirname(executable), env: childEnv, stdio: ['ignore', 'ignore', 'pipe'],
  });
  let clientError = '';
  client.stderr.on('data', (chunk) => { clientError = (clientError + chunk).slice(-4096); });
  const exited = new Promise((resolveExit) => {
    client.once('exit', resolveExit);
    client.once('error', resolveExit);
  });
  let cleanupFailed = false;
  try {
    await new Promise((resolveSpawn, reject) => {
      client.once('spawn', resolveSpawn);
      client.once('error', reject);
    });
    await test(async (description, check) => until(description, () => {
      if (client.exitCode !== null || client.signalCode !== null) {
        throw new Error('Installed app exited with code ' + client.exitCode + '\n' + clientError);
      }
      return check();
    }));
  } finally {
    if (client.pid && client.exitCode === null && client.signalCode === null) {
      // Only the child of this test and its descendants are stopped, on the disposable runner.
      try {
        execFileSync(join(env.SystemRoot, 'System32', 'taskkill.exe'), ['/pid', String(client.pid), '/t', '/f'],
          { windowsHide: true, stdio: 'ignore' });
      } catch {
        client.kill();
      }
    }
    await Promise.race([exited, sleep(10_000, undefined, { ref: false })]);
    cleanupFailed = Boolean(client.pid && client.exitCode === null && client.signalCode === null);
    await sleep(3000);
  }
  if (cleanupFailed) throw new Error('Installed test process did not stop');
}

async function checkCookie(wait, slot) {
  const socket = await wait('UnixGram WebView for slot ' + slot, () => pageSocket([roots.get(slot)], false));
  const result = await connection(socket, 'Network.getCookies', { urls: [markerUrl] });
  const cookies = result.cookies.filter(({ name }) => name === markerName);
  const marker = markers.get(slot);
  const correctCookie = marker ? cookies.length === 1 && cookies[0].value === marker
    && cookies[0].httpOnly && cookies[0].secure && !cookies[0].session : cookies.length === 0;
  if (!correctCookie) {
    throw new Error('Unexpected persistent fixture cookie in account slot ' + slot);
  }
  return socket;
}

async function getAccountPreferences(settings, command, args = {}) {
  const expression = 'window.__TAURI_INTERNALS__.invoke(' + JSON.stringify(command) + ',' + JSON.stringify(args) + ')';
  const result = await connection(settings, 'Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails || !result.result?.value) throw new Error('Local settings command failed: ' + command);
  return result.result.value;
}

function samePreferences(candidate, activeSlot) {
  const stableFields = ['theme', 'zoom', 'liquidGlass', 'discordPresence'];
  if (candidate.activeAccount !== activeSlot || candidate.accounts?.length !== legacy.accounts.length
      || !stableFields.every((name) => candidate[name] === legacy[name])
      || !legacy.accounts.every((account, index) => candidate.accounts[index]?.id === account.id
        && candidate.accounts[index]?.label === account.label)) {
    throw new Error('Installed 2.0 did not read the 1.3.4 settings fixture');
  }
}

if (mode === 'seed') {
  try {
    for (const [slot, value] of markers) {
      await writeFile(preferences, JSON.stringify({ ...legacy, activeAccount: slot }));
      await launched(false, async (wait) => {
        const socket = await wait('1.3.4 WebView for slot ' + slot, () => pageSocket([roots.get(slot)], false));
        const result = await connection(socket, 'Network.setCookie', {
          url: markerUrl, name: markerName, value, httpOnly: true, secure: true,
          sameSite: 'Lax', expires: Math.floor(Date.now() / 1000) + 3600,
        });
        if (result.success !== true) throw new Error('Legacy WebView did not accept the synthetic cookie');
        await wait('persistent cookie on disk for slot ' + slot, () => committedMarker(slot));
      });
    }
  } finally {
    await writeFile(preferences, legacyBytes);
  }
  console.log('The installed 1.3.4 WebView2 wrote two synthetic persistent cookies to disk.');
} else {
  for (const slot of markers.keys()) {
    if (!committedMarker(slot)) throw new Error('No persisted test cookie after upgrade in slot ' + slot);
  }
  await launched(true, async (wait) => {
    const settings = await wait('2.0 local settings WebView', () => pageSocket(roots.values(), true));
    samePreferences(await getAccountPreferences(settings, 'desktop_preferences'), 3);
    await checkCookie(wait, 3);
    for (const slot of [1, 2, 3]) {
      samePreferences(await getAccountPreferences(settings, 'desktop_switch_account', { id: slot }), slot);
      await checkCookie(wait, slot);
    }
  });
  await launched(true, async (wait) => {
    const settings = await wait('2.0 local settings after restart', () => pageSocket(roots.values(), true));
    samePreferences(await getAccountPreferences(settings, 'desktop_preferences'), 3);
    await checkCookie(wait, 3);
  });
  console.log('Installed 2.0 preserved account settings and both WebView2 cookies through switching and restart; slot 2 remained empty.');
}
