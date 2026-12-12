// Reproducible gzip stream: QLR1, BE index length, UTF-8 JSON index, file bodies in order.
import fs from 'node:fs';
import path from 'node:path';
import { createGzip } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
const base = fileURLToPath(new URL('../', import.meta.url));
const versions = JSON.parse(fs.readFileSync(path.join(base, 'versions.json')));
const target = process.platform + '-' + process.arch;
const dist = path.join(base, 'release');
fs.mkdirSync(dist, { recursive: true });

function addTree(root, list, dir = '') {
  for (const child of fs.readdirSync(path.join(root, dir)).sort()) {
    const name = dir ? dir + '/' + child : child;
    const stat = fs.lstatSync(path.join(root, name));
    if (stat.isSymbolicLink() || /[\\:\0-\x1f]/.test(child) || /^(\.git|\.npmrc|\.pypirc|\.env|\.installed\.json)$/i.test(child)) {
      throw new Error('Unsafe package path ' + name);
    }
    if (stat.isDirectory()) addTree(root, list, name);
    else if (stat.isFile()) list.push([name, stat.size, stat.mode & 0o111 ? 1 : 0]);
    else throw new Error('Not a regular file ' + name);
  }
}

async function pack(id) {
  if (!Object.hasOwn(versions, id)) throw new Error('Unknown runtime');
  const version = versions[id];
  const root = path.join(base, 'out', id);
  const file = id + '-' + version + '-' + target + '.qlr.gz';
  const list = [];
  addTree(root, list);
  const json = Buffer.from(JSON.stringify(list));
  if (!list.length || json.length > 12 * 1024 ** 2) throw new Error('Invalid file index');
  const header = Buffer.alloc(8);
  header.write('QLR1');
  header.writeUInt32BE(json.length, 4);
  const unpacked = 8 + json.length + list.reduce((sum, [, size]) => sum + size, 0);
  async function* bodies() {
    yield header;
    yield json;
    for (const [name, size] of list) {
      const filename = path.join(root, name);
      if (size < 1024 * 1024) yield fs.readFileSync(filename);
      else yield* fs.createReadStream(filename);
    }
  }
  const output = path.join(dist, file);
  await pipeline(bodies(), createGzip({ level: 6 }), fs.createWriteStream(output));
  const hash = createHash('sha256');
  for await (const part of fs.createReadStream(output)) hash.update(part);
  const entry = { id, version, target, file, bytes: fs.statSync(output).size, unpacked, sha256: hash.digest('hex') };
  fs.writeFileSync(output + '.json', JSON.stringify(entry, null, 2) + '\n');
  console.log(file, entry.bytes, 'bytes,', list.length, 'files');
}

const ids = process.argv.slice(2);
for (const id of ids.length ? ids : Object.keys(versions)) await pack(id);
