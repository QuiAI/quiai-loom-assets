// Read-only report. A different registry version never changes a lockfile or release.
import { appendFileSync, readFileSync } from 'node:fs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const json = file => JSON.parse(read(file));
const versions = json('versions.json');
const packages = [];
for (const id of ['dbhub', 'context7', 'web-electron-verify']) {
  const dir = 'packages/' + id;
  const { dependencies } = json(dir + '/package.json');
  const lock = json(dir + '/package-lock.json');
  for (const [name, pinned] of Object.entries(dependencies)) {
    packages.push({
      id, name, pinned, locked: lock.packages['node_modules/' + name]?.version,
      url: 'https://registry.npmjs.org/' + encodeURIComponent(name) + '/latest',
    });
  }
}
packages.push({
  id: 'graphify', name: 'graphifyy', pinned: json('packages/graphify/runtime.json').version,
  locked: read('packages/graphify/requirements-win32-x64.lock').match(/^graphifyy==(\S+)/m)?.[1],
  url: 'https://pypi.org/pypi/graphifyy/json',
});

async function upstream({ id, name, url }) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000), redirect: 'error' });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const data = await response.json();
  const metadata = id === 'graphify' ? data.info : data;
  // Only print a version, never upstream release notes or error bodies.
  if (metadata?.name !== name || !/^\d[\d.a-zA-Z+-]{0,79}$/.test(metadata.version)) {
    throw new Error('Unexpected registry metadata');
  }
  return metadata.version;
}

const found = await Promise.allSettled(packages.map(upstream));
const lines = [
  '## Upstream runtime versions', '',
  '| Runtime | Package | Pinned | Latest | Status |',
  '| --- | --- | --- | --- | --- |',
];
for (const [index, { id, name, pinned, locked }] of packages.entries()) {
  const combined = packages.filter(pkg => pkg.id === id).map(pkg => pkg.pinned).join('+');
  const result = found[index];
  let status;
  if (combined !== versions[id] || pinned !== locked) {
    status = 'Local pins disagree';
    process.exitCode = 1;
  } else if (result.status === 'rejected') {
    status = 'Registry check failed';
    process.exitCode = 1;
  } else {
    status = result.value === pinned ? 'Unchanged' : '**Review change**';
  }
  lines.push('| ' + [id, name, pinned, result.value ?? 'Unavailable', status].join(' | ') + ' |');
}
lines.push('', 'Review changes manually before rebuilding. No assets or version pins were modified.', '');
const report = lines.join('\n');
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
