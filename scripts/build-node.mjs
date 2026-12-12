// Build on the target OS/architecture. npm is needed on the builder only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'out');
const registry = 'https://registry.npmjs.org/';
const targets = {
  dbhub: { '@bytebase/dbhub': 'dbhub' },
  context7: { '@upstash/context7-mcp': 'context7-mcp' },
  'web-electron-verify': { '@playwright/cli': 'playwright-cli', 'chrome-devtools-mcp': 'chrome-devtools-mcp' },
};
const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
const npm = [
  process.env.npm_execpath,
  resolve(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'),
  resolve(dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js'),
  '/usr/share/nodejs/npm/bin/npm-cli.js',
].find(path => path && path.endsWith('npm-cli.js') && existsSync(path));
assert(npm, 'Run the build with Node.js and npm installed together');

function smokeTest(directory, manifest, bin, name) {
  const base = join(directory, 'node_modules', name);
  const pkg = readJson(join(base, 'package.json'));
  assert.equal(pkg.version, manifest.dependencies[name]);
  const entry = join(base, typeof pkg.bin === 'string' ? pkg.bin : pkg.bin[bin]);
  const mcp = bin === 'dbhub' || bin === 'context7-mcp';
  const args = bin === 'dbhub' ? ['--demo', '--transport', 'stdio'] : mcp ? [] : ['--version'];
  const env = { PATH: '', CI: '1', CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS: '1', CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: '1' };
  const input = mcp ? JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'initialize', params: {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'loom-build', version: '1' },
    },
  }) + '\n' : '';
  for (const key of ['SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'LOCALAPPDATA']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const result = execFileSync(process.execPath, [entry, ...args], {
    cwd: output, env, input, stdio: 'pipe', encoding: 'utf8', timeout: 20_000, windowsHide: true,
  });
  const version = mcp ? JSON.parse(result).result.serverInfo.version : result.trim();
  assert.equal(version, pkg.version);
  console.log(name, version, mcp ? 'MCP initialize OK' : '--version OK');
}

function build(id) {
  const source = join(root, 'packages', id);
  const manifest = readJson(join(source, 'package.json'));
  const lock = readJson(join(source, 'package-lock.json'));
  assert.equal(lock.lockfileVersion, 3);
  assert.deepEqual(Object.keys(manifest.dependencies).sort(), Object.keys(targets[id]).sort());
  for (const [key, pkg] of Object.entries(lock.packages)) {
    if (!key) continue;
    assert(pkg.resolved?.startsWith(registry) && pkg.integrity?.startsWith('sha512-'), 'Invalid source or integrity: ' + key);
  }

  // Never mix developer dependencies, npm configs or stale build files into the payload.
  const stage = mkdtempSync(join(output, '.node-' + id + '-'));
  try {
    for (const name of ['package.json', 'package-lock.json']) copyFileSync(join(source, name), join(stage, name));
    execFileSync(process.execPath, [npm, 'ci', '--registry=' + registry, '--prefer-offline', '--omit=dev', '--include=optional',
      '--ignore-scripts', '--no-bin-links', '--no-audit', '--no-fund'], { cwd: stage, windowsHide: true, stdio: 'inherit' });
    rmSync(join(stage, 'node_modules', '.package-lock.json'), { force: true });
    // npm treats a failed optional download as success. All packages in these locks are cross-platform.
    for (const key of Object.keys(lock.packages)) {
      assert(existsSync(join(stage, key, 'package.json')), 'Missing locked dependency: ' + key);
    }
    // ssh2 publishes disposable test keys; neither the fixtures nor tests belong in a runtime.
    if (id === 'dbhub') rmSync(join(stage, 'node_modules', 'ssh2', 'test'), { recursive: true, force: true });
    for (const [name, bin] of Object.entries(targets[id])) smokeTest(stage, manifest, bin, name);
    for (const item of readdirSync(stage, { recursive: true, withFileTypes: true })) {
      assert(!item.isSymbolicLink() && !/\.(?:key|pem|p12|pfx)$/i.test(item.name) && !['.bin', '.npmrc', '.env', '.git'].includes(item.name),
        'Unexpected runtime file: ' + join(item.parentPath, item.name));
    }

    const destination = join(output, id);
    if (existsSync(destination)) {
      assert.equal(readJson(join(destination, 'package.json')).name, manifest.name, 'Refusing to replace an unrelated directory');
      rmSync(destination, { recursive: true, maxRetries: 3 });
    }
    renameSync(stage, destination);
    console.log('Ready:', id, process.platform, process.arch);
  } finally {
    rmSync(stage, { force: true, recursive: true, maxRetries: 3 });
  }
}

const requested = process.argv.slice(2);
mkdirSync(output, { recursive: true });
for (const id of requested.length ? requested : Object.keys(targets)) {
  assert(Object.hasOwn(targets, id), 'Unknown Node runtime: ' + id);
  build(id);
}
