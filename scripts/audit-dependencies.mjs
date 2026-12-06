import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const registry = 'https://registry.npmjs.org';
const cratesSource = 'registry+https://github.com/rust-lang/crates.io-index';
const target = 'x86_64-pc-windows-msvc';
const batchSize = 100;

function npmPackages() {
  const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  return Object.entries(packages).filter(([path]) => path).map(([path, record]) => {
    const name = record.name ?? path.split('node_modules/').at(-1);
    if (!name || !record.version || new URL(record.resolved).origin !== registry
        || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(record.integrity)) {
      throw new Error(`Unexpected source or integrity for npm package ${path}`);
    }
    return { ecosystem: 'npm', name, version: record.version };
  });
}

function lockedRustPackages() {
  const lock = readFileSync('src-tauri/Cargo.lock', 'utf8');
  const [, ...records] = lock.split(/^\[\[package\]\][ \t]*\r?$/m);
  const headers = lock.match(/^[ \t]*\[\[/gm) ?? [];
  if (!records.length || headers.length !== records.length) throw new Error('Unrecognized Cargo.lock layout');
  return records.flatMap((record) => {
    const [, name, version] = /^name = "([a-zA-Z0-9_-]+)"\r?\nversion = "([^"\r\n]+)"/m.exec(record) ?? [];
    const source = /^source = "([^"\r\n]+)"/m.exec(record)?.[1];
    if (!name || !version) throw new Error('Unrecognized Cargo.lock package record');
    if (!source && name === 'unixgram-desktop') return [];
    if (source !== cratesSource || !/^checksum = "[a-f0-9]{64}"\r?$/m.test(record)) {
      throw new Error(`Unexpected source or checksum for crate ${name}`);
    }
    return [{ ecosystem: 'crates.io', name, version }];
  });
}

function windowsRustPackages() {
  // Unlike metadata's package inventory, tree shows the activated feature graph.
  const args = ['tree', '--locked', '--color', 'never', '--manifest-path', 'src-tauri/Cargo.toml',
    '--target', target, '--edges', 'normal,build,dev', '--prefix', 'none', '--format', '{p}'];
  const output = execFileSync('cargo', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  const [project, ...entries] = output.trim().split(/\r?\n/);
  if (!/^unixgram-desktop v\S+ \(.*\)$/.test(project)) throw new Error('Cargo tree has no project root');
  return entries.map((line) => {
    const [, name, version] = /^([a-zA-Z0-9_-]+) v(\S+)(?: \(proc-macro\))?(?: \(\*\))?$/.exec(line) ?? [];
    if (!name || !version) throw new Error(`Unrecognized cargo tree entry: ${line}`);
    return { ecosystem: 'crates.io', name, version };
  });
}

function packageKey({ ecosystem, name, version }) {
  return `${ecosystem}:${name}@${version}`;
}

async function auditBatch(packages, windowsCrates) {
  const response = await fetch('https://api.osv.dev/v1/querybatch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      queries: packages.map(({ ecosystem, name, version }) => ({ package: { ecosystem, name }, version })),
    }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) throw new Error(`OSV returned HTTP ${response.status}`);
  const { results } = await response.json();
  if (!Array.isArray(results) || results.length !== packages.length) {
    throw new Error('OSV returned an incomplete audit result');
  }

  return results.flatMap((result, index) => {
    if (!result || typeof result !== 'object' || Array.isArray(result) || result.next_page_token
        || (result.vulns !== undefined && !Array.isArray(result.vulns))) {
      throw new Error('OSV returned a partial or invalid result');
    }
    const pkg = packages[index];
    const key = packageKey(pkg);
    return (result.vulns ?? []).map(({ id }) => {
      if (!id) throw new Error('OSV returned an advisory without an ID');
      const outsideWindows = pkg.ecosystem === 'crates.io' && !windowsCrates.has(key);
      // A malicious crate in the lock is rejected even when Windows does not currently select it.
      const blocked = !outsideWindows || id.startsWith('MAL-');
      console.log(`${blocked ? 'BLOCKED' : 'Outside Windows build'}: ${key} ${id}`);
      return blocked;
    });
  });
}

try {
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error('Run the audit with npm run audit:dependencies');
  execFileSync(process.execPath, [npm, 'audit', '--package-lock-only', '--ignore-scripts',
    '--include=dev', '--audit-level=moderate', `--registry=${registry}`], { stdio: 'inherit' });

  const windowsCrates = new Set(windowsRustPackages().map(packageKey));
  const locked = new Map([...npmPackages(), ...lockedRustPackages()].map((pkg) => [packageKey(pkg), pkg]));
  if (!windowsCrates.size || [...windowsCrates].some((key) => !locked.has(key))) {
    throw new Error('The Windows dependency graph does not match Cargo.lock');
  }
  const packages = [...locked.values()];

  const batches = [];
  for (let index = 0; index < packages.length; index += batchSize) {
    batches.push(auditBatch(packages.slice(index, index + batchSize), windowsCrates));
  }
  const findings = (await Promise.all(batches)).flat();
  if (findings.some(Boolean)) throw new Error('Dependency advisories block the Windows build');
  console.log(`OSV audit passed for ${packages.length} locked versions (${windowsCrates.size} Windows crates).`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
