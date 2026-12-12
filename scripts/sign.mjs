import fs from 'node:fs';
import { createHash, createPublicKey, sign } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const tag = process.argv[2];
if (!/^resources-\d{8}\.[1-9]\d*$/.test(tag)) throw new Error('Use resources-YYYYMMDD.N');
const dir = fileURLToPath(new URL('../release/', import.meta.url));
const key = fs.readFileSync(process.env.LOOM_RESOURCE_SIGNING_KEY);
const pub = createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64');
if (pub !== 'MCowBQYDK2VwAyEAYt+VA3CxHre5y2WCCnQxMnkrCpFyaw88MNCz+5no/DM=') throw new Error('Unexpected signing key');
const assets = [];
const seen = new Set();
for (const name of fs.readdirSync(dir).filter(file => file.endsWith('.qlr.gz.json')).sort()) {
  const record = JSON.parse(fs.readFileSync(path.join(dir, name)));
  if (record.file + '.json' !== name || record.file !== [record.id, record.version, record.target].join('-') + '.qlr.gz') {
    throw new Error('Invalid file index ' + name);
  }
  const k = record.id + ':' + record.target;
  if (seen.has(k)) throw new Error('Duplicate asset ' + k);
  seen.add(k);
  const hash = createHash('sha256');
  for await (const data of fs.createReadStream(path.join(dir, record.file))) hash.update(data);
  if (hash.digest('hex') !== record.sha256) throw new Error('Unexpected content ' + name);
  assets.push(record);
}
if (!assets.length) throw new Error('Empty catalog');
const catalog = { format: 1, tag, assets };
const signature = sign(null, Buffer.from(JSON.stringify(catalog)), key).toString('base64');
fs.writeFileSync(path.join(dir, 'catalog-v1.json'), JSON.stringify({ catalog, signature }, null, 2) + '\n');
console.log('Signed', tag, assets.length, 'assets');
