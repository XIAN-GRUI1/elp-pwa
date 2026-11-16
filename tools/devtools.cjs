const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const channel = process.argv[2] || 'msedge';
const target = process.argv[3] || 'star-map.html';
if (!['star-map.html', 'three-preview.html', 'index.html'].includes(target)) {
  console.error('Page must be star-map.html, three-preview.html or index.html');
  process.exit(1);
}
if (!['msedge', 'chrome', 'chromium'].includes(channel)) {
  console.error('Usage: node tools/devtools.cjs [msedge|chrome|chromium]');
  process.exit(1);
}

async function main() {
  // Python's standard server chooses a free port; never reuse a daily learning origin.
  const server = spawn('python', ['-u', '-m', 'http.server', '0', '--bind', '127.0.0.1'], {
    cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let browser;
  const stopServer = () => server.kill();
  const shutdown = () => { if (browser) void browser.close().catch(() => {}); stopServer(); };
  process.once('exit', stopServer);
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  try {
    const port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Local server did not start within 10 seconds.')), 10_000);
      let output = '';
      server.stdout.on('data', data => {
        output += data;
        const match = output.match(/Serving HTTP on .* port (\d+)/);
        if (match) { clearTimeout(timer); resolve(Number(match[1])); }
      });
      server.stderr.on('data', data => process.stderr.write(data));
      server.once('error', error => { clearTimeout(timer); reject(error); });
      server.once('exit', code => { clearTimeout(timer); reject(new Error('Local server exited: ' + code)); });
    });
    // A fresh, non-persistent context keeps debugging separate from personal learning data.
    browser = await chromium.launch({ headless: false, args: ['--auto-open-devtools-for-tabs'], ...(channel === 'chromium' ? {} : { channel }) });
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
    const page = await context.newPage();
    page.on('pageerror', error => console.error('[page error]', error.message));
    const closed = new Promise(resolve => browser.once('disconnected', resolve));
    const url = 'http://127.0.0.1:' + port;
    console.log('DevTools: ' + channel + ' | ' + url);
    console.log('Close the browser or press Ctrl+C to stop. Debug data is temporary.');
    await page.goto(url + '/' + target);
    await closed;
  } finally {
    if (browser) await browser.close().catch(() => {});
    stopServer();
    process.removeListener('exit', stopServer);
    process.removeListener('SIGINT', shutdown);
    process.removeListener('SIGTERM', shutdown);
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
