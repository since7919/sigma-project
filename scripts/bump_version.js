/**
 * SIGMA Cache-Busting Version Bumper (scripts/bump_version.js)
 * Usage:
 *   node scripts/bump_version.js           # Updates ?v= in index.html & tsd_popup.html
 *   node scripts/bump_version.js --dry-run # Reports how many refs would be updated
 *   node scripts/bump_version.js --ver=2.1.0
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TARGETS = [
    path.join(ROOT, 'SIGMA_SIM/index.html'),
    path.join(ROOT, 'SIGMA_SIM/tsd_popup.html')
];

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const verArg = args.find(a => a.startsWith('--ver='));
const newVer = verArg ? verArg.split('=')[1].trim() : String(Date.now());

if (!newVer) {
    console.error('Invalid version token.');
    process.exit(1);
}

const pattern = /((?:src|href)="(?:js|css)\/[^"?]+\.(?:js|css))\?v=[^"]+"/g;
let totalMatches = 0;

for (const filePath of TARGETS) {
    if (!fs.existsSync(filePath)) continue;
    const raw = fs.readFileSync(filePath, 'utf8');
    let count = 0;
    const updated = raw.replace(pattern, (_m, base) => {
        count++;
        return `${base}?v=${newVer}"`;
    });
    totalMatches += count;
    if (!dryRun && count > 0) {
        fs.writeFileSync(filePath, updated, 'utf8');
    }
    console.log(`${dryRun ? '[DRY-RUN]' : '[BUMPED]'} ${path.relative(ROOT, filePath)} (${count} refs -> v=${newVer})`);
}

if (totalMatches === 0) {
    console.warn('No local asset ?v= references found.');
}
