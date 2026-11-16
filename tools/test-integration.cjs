const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const candidates = [
  chromium.executablePath(),
  path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe'),
  path.join(process.env.ProgramFiles || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'),
];
const browserPath = process.env.PLAYWRIGHT_CHROME_PATH || candidates.find(file => fs.existsSync(file));
if (!browserPath || !fs.existsSync(browserPath)) {
  console.error('Install a browser with: npx playwright install chromium, or set PLAYWRIGHT_CHROME_PATH.');
  process.exit(1);
}
console.log('Integration browser: ' + browserPath);
const files = fs.readdirSync(path.join(root, 'tests')).filter(name => name.endsWith('.integration.cjs')).sort().map(name => path.join('tests', name));
const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...files], {
  cwd: root, stdio: 'inherit', env: { ...process.env, PLAYWRIGHT_CHROME_PATH: browserPath }, windowsHide: true,
});
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
