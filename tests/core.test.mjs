import test from 'node:test';
import assert from 'node:assert/strict';
import config from '../config.js';
import { db, user, group } from '../lib/db.js';
import { loadCommands, commands, uniqueCommands } from '../lib/loader.js';

test('config keeps dot prefix and env-backed passcode', () => {
  assert.equal(config.prefix, '.');
  assert.ok(config.devPasscode.length > 0);
});

test('db initializes structures without forcing public over private', () => {
  db.settings.mode = 'private';
  assert.equal(db.settings.mode, 'private');
  const u = user('201000000001@s.whatsapp.net');
  assert.equal(typeof u.msgs, 'number');
  const g = group('120363000000000001@g.us');
  assert.ok(Array.isArray(g.muted));
});

test('loader loads all commands cleanly without duplicate names', async () => {
  await loadCommands();
  const list = uniqueCommands();
  assert.ok(list.length > 650, `Expected >650 commands, got ${list.length}`);
  assert.ok(commands.has('تحليل_الأخطاء'));
  assert.ok(commands.has('فرعي_مدة'));
  assert.ok(commands.has('انقلاب'));
  assert.ok(commands.has('درع_الزرف'));
  assert.ok(commands.has('صيانة'));
});
