import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { injectTag, RoundStore, startServer } from '../src/server.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('injectTag goes right after <head>', () => {
  assert.equal(injectTag('<!doctype html><html><head><title>x</title></head></html>', '<T>'), '<!doctype html><html><head><T><title>x</title></head></html>');
  assert.equal(injectTag('<!doctype html><p>hi', '<T>'), '<!doctype html><T><p>hi');
  assert.equal(injectTag('<p>hi', '<T>'), '<T><p>hi');
});

test('RoundStore saves rounds and hands them over oldest first', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vv-'));
  const s = new RoundStore(dir);
  s.add({ text: 'first', shots: [{ dataUrl: PNG, at: 1 }, { dataUrl: 'junk' }] });
  s.add({ text: 'second', shots: [] });
  const r1 = s.nextUndelivered();
  assert.equal(r1.text, 'first');
  assert.equal(r1.shots.length, 1);
  assert.ok(fs.existsSync(r1.shots[0].file));
  s.markDelivered(r1.round);
  assert.equal(s.nextUndelivered().text, 'second');
  // state survives a restart
  const s2 = new RoundStore(dir);
  assert.equal(s2.nextUndelivered().text, 'second');
});

test('server injects the overlay and the feedback round trip works', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vv-'));
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'vv-site-'));
  fs.writeFileSync(path.join(site, 'index.html'), '<html><head></head><body>hi</body></html>');
  const server = await startServer({ dir: site, port: 0, host: '127.0.0.1', dataDir });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const html = await (await fetch(base + '/')).text();
    assert.match(html, /__vibe\/overlay\.js/);
    assert.equal((await fetch(base + '/__vibe/modern-screenshot.js')).status, 200);
    const waiting = fetch(base + '/__vibe/next?timeout=5000').then((r) => r.json());
    await fetch(base + '/__vibe/feedback', { method: 'POST', body: JSON.stringify({ text: 'button is ugly', shots: [{ dataUrl: PNG }] }) });
    const got = await waiting;
    assert.equal(got.round, 1);
    assert.match(got.markdown, /button is ugly/);
    assert.match(got.markdown, /shot-01\.png/);
    const st = await (await fetch(base + '/__vibe/status', { method: 'POST', body: JSON.stringify({ state: 'fixed', message: 'ok' }) })).json();
    assert.equal(st.state, 'fixed');
  } finally {
    server.close();
  }
});
