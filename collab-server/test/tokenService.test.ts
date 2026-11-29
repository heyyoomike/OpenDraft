import { after, before, beforeEach, describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// config reads the environment when it is first imported, so these come before
// the app modules, which are required below for that reason.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'opendraft-collab-test-'));
process.env.DATA_DIR = dataDir;
process.env.DB_TYPE = 'sqlite';
process.env.JWT_SECRET = 'test-only-secret-test-only-secret-test-only';

/* eslint-disable @typescript-eslint/no-require-imports */
const { config } = require('../src/config') as typeof import('../src/config');
const { initDB, getDB } = require('../src/db') as typeof import('../src/db');
const tokens = require('../src/services/tokenService') as typeof import('../src/services/tokenService');
const devices = require('../src/services/deviceService') as typeof import('../src/services/deviceService');

const USER = 'user-1';
const DEVICE = 'device-1';

async function liveCount(): Promise<number> {
  const row = await getDB().get<{ n: number }>('SELECT COUNT(*) AS n FROM refresh_tokens WHERE revoked = 0');
  return Number(row?.n);
}

/** Pretend every renewal so far happened `ms` ago. */
async function ageRotations(ms: number): Promise<void> {
  await getDB().run(
    'UPDATE refresh_tokens SET rotated_at = ? WHERE rotated_at IS NOT NULL',
    [new Date(Date.now() - ms).toISOString()],
  );
}

async function signIn(): Promise<string> {
  return (await tokens.generateRefreshToken(USER, DEVICE)).token;
}

async function renew(token: string) {
  const result = await tokens.rotateRefreshToken(token);
  assert.ok(result, 'renewal was refused');
  return result;
}

before(async () => {
  // Never touch the developer's own database.
  assert.equal(path.resolve(config.dataDir), path.resolve(dataDir));
  await initDB();
});

after(async () => {
  await getDB().close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await getDB().run('DELETE FROM refresh_tokens');
  await getDB().run('DELETE FROM users');
  const now = new Date().toISOString();
  await getDB().run(
    `INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
    [USER, 'writer@opendraft.test', 'Writer', now, now],
  );
});

describe('renewing a session', () => {
  it('hands out a new token, keeps the device, and leaves one live session', async () => {
    const r1 = await signIn();
    const second = await renew(r1);
    assert.equal(second.retried, false);
    assert.notEqual(second.refreshToken, r1);
    assert.match(second.refreshToken, /^[A-Za-z0-9_-]{64}$/);
    assert.equal(await liveCount(), 1);
    const row = await getDB().get<{ device_id: string }>('SELECT device_id FROM refresh_tokens WHERE revoked = 0');
    assert.equal(row?.device_id, DEVICE);
    const third = await renew(second.refreshToken);
    assert.equal(third.retried, false);
    assert.notEqual(third.refreshToken, second.refreshToken);
  });

  it('refuses a token it never issued', async () => {
    assert.equal(await tokens.rotateRefreshToken('A'.repeat(64)), null);
    assert.equal(await tokens.rotateRefreshToken('nonsense'), null);
  });
});

describe('retrying a renewal whose reply was lost', () => {
  it('gives back the same replacement, still one live session', async () => {
    const r1 = await signIn();
    const lost = await renew(r1);
    const retry = await renew(r1);
    assert.equal(retry.retried, true);
    assert.equal(retry.refreshToken, lost.refreshToken);
    assert.equal(await liveCount(), 1);
    // The session carries on from there.
    await renew(retry.refreshToken);
  });

  it('works just inside the grace period and not after it', async () => {
    const r1 = await signIn();
    await renew(r1);
    await ageRotations(tokens.REFRESH_RETRY_GRACE_MS - 5_000);
    await renew(r1);
    await ageRotations(tokens.REFRESH_RETRY_GRACE_MS + 1);
    assert.equal(await tokens.rotateRefreshToken(r1), null);
  });

  it('does not extend the grace period', async () => {
    const r1 = await signIn();
    await renew(r1);
    await ageRotations(tokens.REFRESH_RETRY_GRACE_MS - 5_000);
    const spentAt = async () => (await getDB().get<{ rotated_at: string }>(
      'SELECT rotated_at FROM refresh_tokens WHERE rotated_at IS NOT NULL',
    ))?.rotated_at;
    const before = await spentAt();
    await renew(r1);
    assert.equal(await spentAt(), before);
  });

  it('is refused once the replacement has been used', async () => {
    const r1 = await signIn();
    const { refreshToken } = await renew(r1);
    await renew(refreshToken);
    assert.equal(await tokens.rotateRefreshToken(r1), null);
  });

  it('gives racing renewals the same replacement', async () => {
    const r1 = await signIn();
    const results = await Promise.all([renew(r1), renew(r1), renew(r1)]);
    assert.equal(new Set(results.map((r) => r.refreshToken)).size, 1);
    assert.equal(await liveCount(), 1);
  });

  it('completes a renewal the server stopped halfway through', async () => {
    const r1 = await signIn();
    const { refreshToken } = await renew(r1);
    // As left by a stop between storing the replacement and spending r1.
    await getDB().run('UPDATE refresh_tokens SET revoked = 0, rotated_at = NULL WHERE rotated_at IS NOT NULL');
    assert.equal(await liveCount(), 2);
    assert.equal((await renew(r1)).refreshToken, refreshToken);
    assert.equal(await liveCount(), 1);
  });
});

describe('ending a session leaves nothing to retry', () => {
  it('sign-out with the current token', async () => {
    const r1 = await signIn();
    const { refreshToken } = await renew(r1);
    await tokens.revokeRefreshToken(refreshToken);
    assert.equal(await tokens.rotateRefreshToken(r1), null);
    assert.equal(await tokens.rotateRefreshToken(refreshToken), null);
  });

  it('sign-out with the spent token, when the reply was lost', async () => {
    const r1 = await signIn();
    const { refreshToken } = await renew(r1);
    assert.deepEqual(await tokens.revokeRefreshToken(r1), { userId: USER, deviceId: DEVICE });
    assert.equal(await tokens.rotateRefreshToken(r1), null);
    assert.equal(await tokens.rotateRefreshToken(refreshToken), null);
    assert.equal(await liveCount(), 0);
  });

  it('sign-out before any renewal', async () => {
    const r1 = await signIn();
    await tokens.revokeRefreshToken(r1);
    assert.equal(await tokens.rotateRefreshToken(r1), null);
  });

  it('signing out everywhere (password change or reset, an admin)', async () => {
    const r1 = await signIn();
    await renew(r1);
    const untouched = await signIn();
    await tokens.revokeAllRefreshTokens(USER);
    assert.equal(await tokens.rotateRefreshToken(r1), null);
    assert.equal(await tokens.rotateRefreshToken(untouched), null);
    assert.equal(await liveCount(), 0);
  });

  it('removing the device', async () => {
    const r1 = await signIn();
    await renew(r1);
    await devices.deleteDevice(USER, DEVICE);
    assert.equal(await tokens.rotateRefreshToken(r1), null);
    assert.equal(await liveCount(), 0);
  });
});
