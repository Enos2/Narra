/**
 * File: backend/tests/core.test.js
 * Purpose: End-to-end checks of sign-in, roles, buying, tipping, blocking,
 *   playlists and go-live, against a real MongoDB.
 *
 *   It ERASES the test database, so the database name must contain "test".
 *   Stop your dev server first, then from backend (PowerShell):
 *     $env:TEST_MONGO_URI="mongodb+srv://USER:PASS@CLUSTER/narra_test"
 *     node --test tests/core.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spawn } = require('node:child_process');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const URI = process.env.TEST_MONGO_URI || '';
const DB_NAME = URI.split('?')[0].split('/')[3] || '';
const PORT = 10099;
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'Str0ng!Passw0rd';

const id = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const hex = (n) => String(n).padStart(24, '0');

const call = async (method, url, token, body) => {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};

const seed = async () => {
  const db = mongoose.connection.db;
  await db.dropDatabase();
  for (const model of ['User', 'Video', 'Live', 'Playlist', 'WalletTransaction', 'Block']) {
    await require(`../models/${model}`).init(); // builds the unique indexes
  }
  const password = await bcrypt.hash(PASSWORD, 12);
  const user = (n, username, role, balance = 0, extra = {}) => ({
    _id: id(n), firstName: 'Test', lastName: 'Person', username, email: `${username}@test.local`, password, role,
    balance, dateOfBirth: new Date('1995-01-01'), isBanned: false, isDeactivated: false, isDeleted: false,
    tokenVersion: 0, followers: [], following: [], twins: [], createdAt: new Date(), ...extra,
  });
  await db.collection('users').insertMany([
    user(1, 'viewer', 'user', 1000),
    user(2, 'creator', 'user', 0, { canGoLive: true, canGoLiveReason: 'manual_admin_approval' }),
    user(3, 'boss', 'superadmin'),
  ]);
  await db.collection('videos').insertOne({
    _id: id(101), title: 'Paid film', description: 'd', type: 'movie', creator: id(2), status: 'released',
    isDeleted: false, isShadowBanned: false, isPrivate: false, ageRating: 'G', genre: ['Drama'], views: 0,
    isPaid: true, price: 100, currency: 'KES', videoUrl: 'https://secret.example/film.mp4', purchases: [],
    createdAt: new Date(), uploadedAt: new Date(),
  });
  await db.collection('lives').insertOne({
    _id: id(201), host: id(2), title: 'Show', status: 'live', approved: true, isDeleted: false, isRemoved: false,
    adminEnded: false, isShadowBanned: false, chatEnabled: true, ageRating: 'G', startedAt: new Date(), createdAt: new Date(),
  });
};

test('Narra core flows', { timeout: 120000 }, async (t) => {
  assert.ok(/test/i.test(DB_NAME), 'Set TEST_MONGO_URI to a database whose name contains "test".');
  await mongoose.connect(URI);
  await seed();

  const server = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    stdio: 'ignore',
    env: {
      ...process.env,
      MONGO_URI: URI,
      MONGODB_URI: URI,
      PORT: String(PORT),
      JWT_SECRET: process.env.JWT_SECRET || 'test-only-secret-that-is-long-enough-0123456789',
      WALLET_CURRENCY: 'KES',
      SMTP_HOST: '', // never send real e-mail or money from a test
      MPESA_PASSKEY: '',
      MPESA_SECURITY_CREDENTIAL: '',
      CLOUDINARY_CLOUD_NAME: 'test', // tests never upload to your account
      CLOUDINARY_API_KEY: 'test',
      CLOUDINARY_API_SECRET: 'test',
    },
  });

  t.after(async () => {
    server.kill();
    await mongoose.disconnect();
  });

  for (let i = 0; ; i += 1) {
    if (await fetch(`${BASE}/api/lives`).then((r) => r.ok).catch(() => false)) break;
    assert.ok(i < 60, 'The server did not start.');
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  const signIn = async (name, url = '/api/auth/login', password = PASSWORD) =>
    call('POST', url, null, { email: `${name}@test.local`, password });
  const viewer = (await signIn('viewer')).data.token;
  const creator = (await signIn('creator')).data.token;
  const boss = (await signIn('boss')).data.token;

  await t.test('sign-in works for users and admins on the normal page', () => {
    assert.ok(viewer && creator && boss);
  });
  await t.test('a wrong password is refused', async () => {
    assert.equal((await signIn('viewer', '/api/auth/login', 'wrong')).status, 401);
  });
  await t.test('users cannot use admin login or admin data', async () => {
    assert.notEqual((await signIn('viewer', '/api/auth/admin/login')).status, 200);
    assert.equal((await call('GET', '/api/payments/admin/revenue', viewer)).status, 403);
    assert.equal((await call('GET', '/api/payments/admin/revenue', boss)).status, 200);
  });

  await t.test('a paid film is hidden until bought, and charged once', async () => {
    const before = await call('GET', `/api/videos/${hex(101)}`, viewer);
    assert.ok(!JSON.stringify(before.data).includes('secret.example'));
    assert.ok((await call('POST', `/api/videos/${hex(101)}/purchase`, viewer, {})).status < 300);
    await call('POST', `/api/videos/${hex(101)}/purchase`, viewer, {});
    const after = await call('GET', `/api/videos/${hex(101)}`, viewer);
    assert.ok(JSON.stringify(after.data).includes('secret.example'));
    assert.equal((await call('GET', '/api/payments/wallet', viewer)).data.balance, 900);
  });

  await t.test('a repeated tip is charged once', async () => {
    const tip = { amount: 50, idempotencyKey: 'core-test-tip-1' };
    assert.equal((await call('POST', `/api/payments/live/${hex(201)}/tip`, viewer, tip)).status, 201);
    assert.equal((await call('POST', `/api/payments/live/${hex(201)}/tip`, viewer, tip)).status, 200);
    assert.equal((await call('GET', '/api/payments/wallet', viewer)).data.balance, 850);
  });

  await t.test('playlists never expose video files or buyers', async () => {
    await call('POST', '/api/playlists/add', viewer, { videoId: hex(101) });
    const lists = (await call('GET', '/api/playlists', viewer)).data.playlists;
    const inside = await call('GET', `/api/playlists/${lists[0]._id}/videos`, viewer);
    assert.equal(inside.status, 200);
    assert.ok(!/secret\.example|purchases/.test(JSON.stringify(inside.data)));
  });

  await t.test('blocking stops follows, messages, comments and tips', async () => {
    assert.equal((await call('POST', `/api/users/${hex(2)}/block`, viewer)).status, 200);
    assert.equal((await call('POST', `/api/users/${hex(2)}/follow`, viewer)).status, 403);
    assert.equal((await call('POST', '/api/messages/conversations', creator, { recipientId: hex(1) })).status, 403);
    assert.equal((await call('POST', `/api/comments/${hex(101)}`, viewer, { content: 'hi' })).status, 403);
    assert.equal((await call('POST', `/api/payments/live/${hex(201)}/tip`, viewer, { amount: 20, idempotencyKey: 'core-test-tip-2' })).status, 403);
    await call('DELETE', `/api/users/${hex(2)}/block`, viewer);
  });

  await t.test('a new stream stays off the feed until video arrives', async () => {
    const made = await call('POST', '/api/lives', creator, { title: 'Ready show', ageRating: 'G' });
    assert.equal(made.status, 201);
    const feed = (await call('GET', '/api/lives')).data.lives;
    assert.ok(!feed.some((live) => live._id === made.data.live._id));
  });

  await t.test('a revoked session stops working', async () => {
    await mongoose.connection.db.collection('users').updateOne({ _id: id(1) }, { $inc: { tokenVersion: 1 } });
    assert.equal((await call('GET', '/api/auth/me', viewer)).status, 401);
  });
});

// ═══ END OF FILE: backend/tests/core.test.js ═══