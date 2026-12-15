'use strict';

// Optional browser regression check for the classic-script client. Playwright is
// not a runtime dependency. Use a local installation or point PW_PATH at one:
//   PW_PATH=D:\path\to\node_modules\playwright node test/panel.cjs
const { chromium } = require(process.env.PW_PATH || 'playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 950, height: 610 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setContent(`<style>
      body{background:#161619;--dsw-font-family:system-ui;--dsw-alias-bg-base:#232327;--dsw-alias-label-primary:#fff;--dsw-alias-label-secondary:#bbb;--dsw-alias-label-caption:#aaa;--dsw-alias-label-tertiary:#999;--dsw-alias-label-dimmed:#777;--dsw-alias-state-business-primary:#82acfc;--dsw-alias-state-warn-label:#fcc76f;--dsw-alias-state-warn-primary:#fcc76f;--dsw-alias-state-warn-tertiary:#494030;--dsw-alias-border-l1:#333;--dsw-alias-border-l2:#555;--dsw-alias-border-l3:#666;--dsw-alias-interactive-bg-hover:#ffffff12;--dsw-alias-button-ghost-active-fill:#333;--dsw-alias-state-error-primary:#ef8383;--dsw-alias-state-success-primary:#82d9a0;--dsw-alias-state-success-tertiary:#243c2c;--dsw-alias-link:#82acfc;--dsw-alias-switch-thumb:#fff;--dsw-alias-brand-primary:#4d6bfe;--dsw-radius-lg:14px;--dsw-radius-xs:5px;--dsw-radius-sm:6px}
    </style>`);

    await page.evaluate(() => {
      window.__ModuleLoader__ = { load(module) { window.factory = module.factory; } };
      window.mock = { scans: 0, failed: false, killed: false, sent: [] };
      const entry = (port, pid, kind, startedAt, orphan = false) => ({
        port, pid, kind, startedAt, bindings: ['127.0.0.1'], flags: { orphan }, killable: true,
        project: { name: '演示项目', root: 'D:/demo', key: 'demo', source: 'cwd' },
        processName: 'node.exe', uptimeMs: 120000, workingSetBytes: 128000000,
      });
      window.fetch = async (url, init = {}) => {
        if (init.method === 'POST') {
          const body = JSON.parse(init.body);
          window.mock.sent.push(body);
          window.mock.killed = true;
          return Response.json({
            ok: true, killed: body.targets.length,
            results: body.targets.map(target => ({ port: target.port, pid: target.pid, ok: true })),
            failed: [],
          });
        }
        window.mock.scans += 1;
        if (window.mock.failed) return new Response('fail', { status: 503 });
        const ports = [entry(8010, 25, 'app', '2026-12-14T01:00:00.000Z', true)];
        if (!window.mock.killed) ports.push(entry(5173, 123, 'dev-server', '2026-12-14T01:00:00.000Z'));
        if (!window.mock.killed) ports.push(entry(5174, 123, 'dev-server', '2026-12-14T01:00:00.000Z'));
        // Second scan: new PID 456, plus PID 123 restarted with the same listeners.
        if (window.mock.scans > 1 && !window.mock.killed) {
          ports[1].startedAt = '2026-12-14T02:00:00.000Z';
          ports[2].startedAt = '2026-12-14T02:00:00.000Z';
          ports.push(entry(3000, 456, 'python', '2026-12-14T02:00:00.000Z'));
        }
        return Response.json({
          ok: true, ports,
          stats: { portCount: ports.length, projectCount: 1, orphanCount: 1 },
          generatedAt: new Date().toISOString(),
        });
      };
    });
    await page.addScriptTag({ path: path.resolve(__dirname, '../lib/client.js') });
    await page.evaluate(() => {
      window.factory().apply({ effect(start) { window.cleanup = start(); } });
    });
    const locator = selector => page.locator(selector);
    const click = selector => locator(selector).click();

    await click('.pv-pill');
    await locator('[data-port="5173"]').waitFor();
    await locator('input').fill('5173');
    assert.equal(await locator('.pv-row').count(), 1);
    // Escape used to cancel an active IME composition must not wipe the existing query.
    await page.evaluate(() => {
      document.querySelector('.pv-search input').dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Escape', bubbles: true, cancelable: true, isComposing: true,
      }));
    });
    assert.equal(await locator('input').inputValue(), '5173');
    assert.equal(await locator('.pv-row').count(), 1);
    assert.equal(await locator('.pv-drawer').isVisible(), true);
    await locator('input').fill('');
    assert.equal(await locator('.pv-row').count(), 3);
    assert.deepEqual(
      await locator('.pv-filter').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-pressed'))),
      ['true', 'false', 'false', 'false'],
    );
    await click('[data-filter=dev]');
    assert.equal(await locator('.pv-row').count(), 2);
    await click('[data-filter=orphan]');
    assert.equal(await locator('.pv-row').count(), 1);
    await click('[data-filter=added]');
    assert.equal(await locator('.pv-row').count(), 0);

    // Added compares by port+PID+start time, so a restarted service is visible too.
    await click('[aria-label="重新扫描端口"]');
    await page.waitForFunction(() => document.querySelector('[data-filter=added] span').textContent === '3');
    assert.equal(await locator('.pv-row').count(), 3);
    assert.equal(await locator('.pv-row [data-tone=info]').filter({ hasText: '新增' }).count(), 3);
    await click('[data-filter=all]');
    await locator('input').fill('5173');
    await click('.pv-kill');
    assert.match(await locator('.pv-impact').textContent(), /5173、5174/);
    await page.keyboard.press('Escape');
    assert.equal(await locator('input').inputValue(), '5173');
    await page.keyboard.press('Escape');
    assert.equal(await locator('input').inputValue(), '');

    // Closing a group mirrors the real host contract: one target per PID, all of its ports.
    await click('.pv-group[data-kind="project"] .pv-gkill');
    assert.match(await locator('.pv-impact').textContent(), /2 个进程/);
    await click('.pv-btn-danger');
    await page.waitForFunction(() => window.mock.sent.length === 1);
    const payload = await page.evaluate(() => window.mock.sent[0]);
    assert.deepEqual(payload.targets.find(target => target.pid === 123), {
      port: 5173, pid: 123, startedAt: '2026-12-14T02:00:00.000Z', ports: [5173, 5174],
    });
    assert.deepEqual(payload.targets.find(target => target.pid === 456), {
      port: 3000, pid: 456, startedAt: '2026-12-14T02:00:00.000Z', ports: [3000],
    });
    await page.waitForFunction(() => document.querySelector('.pv-notice')?.textContent.includes('已结束 2 个进程'));

    // A failed refresh keeps the rows visible but locks every destructive action.
    await page.evaluate(() => { window.mock.failed = true; });
    await click('[aria-label="重新扫描端口"]');
    await locator('.pv-stats-stale').waitFor();
    assert.equal(await locator('.pv-kill:enabled').count(), 0);
    assert.equal(await locator('.pv-gkill:enabled').count(), 0);
    // Recovery clears the warning and re-enables closing.
    await page.evaluate(() => { window.mock.failed = false; });
    await click('[aria-label="重新扫描端口"]');
    await page.waitForFunction(() => !document.querySelector('.pv-stats-stale') && document.querySelectorAll('.pv-kill:enabled').length === 1);

    await page.evaluate(() => document.dispatchEvent(new CustomEvent('dsh-mode-switch:leave-harness')));
    assert.equal(await locator('.pv-drawer').isVisible(), false);
    await page.evaluate(() => window.cleanup());
    assert.equal(await locator('.pv-pill').count(), 0);
    assert.deepEqual(errors, []);
    console.log('PASS filters, IME Escape, restart detection, shared ports, confirmation, stale lockout/recovery, mode switch and cleanup');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
