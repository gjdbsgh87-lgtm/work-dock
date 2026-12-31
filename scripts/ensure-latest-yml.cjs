const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const relDir = 'release';
const files = fs.readdirSync(relDir);
console.log('Built release files:', files);

const ymlPath = path.join(relDir, 'latest.yml');
if (!fs.existsSync(ymlPath)) {
  const setupName = files.find((f) => /^SideNote-Setup-.*\.exe$/i.test(f));
  if (!setupName) {
    throw new Error('Setup exe not found in release/');
  }
  const full = path.join(relDir, setupName);
  const buf = fs.readFileSync(full);
  const sha512 = crypto.createHash('sha512').update(buf).digest('base64');
  const yml = [
    `version: ${pkg.version}`,
    'files:',
    `  - url: ${setupName}`,
    `    sha512: ${sha512}`,
    `    size: ${buf.length}`,
    `path: ${setupName}`,
    `sha512: ${sha512}`,
    `releaseDate: '${new Date().toISOString()}'`,
    ''
  ].join('\n');
  fs.writeFileSync(ymlPath, yml, 'utf8');
  console.log('Generated fallback latest.yml for', setupName);
}

console.log('--- latest.yml ---');
console.log(fs.readFileSync(ymlPath, 'utf8'));
