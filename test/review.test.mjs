import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('Express submissions and reviews persist in one SQLite table', { timeout: 30_000 }, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'relay-test-'));
  const database = join(directory, 'submissions.sqlite');
  let server;
  t.after(async () => {
    if (server) await stop(server.child);
    rmSync(database, { force: true });
    rmdirSync(directory);
  });
  server = await launch(database);
  const collection = '/api/submissions';
  const valid = {
    title: 'Search service',
    repoUrl: 'https://github.com/team/search-service',
    summary: 'Adds prefix search to the results endpoint.',
  };

  await t.test('rejects an invalid GitHub URL without inserting a record', async () => {
    const { data: demo } = await request(server, collection);
    assert.equal(demo.length, 5);
    const result = await request(server, collection, 'POST', { ...valid, repoUrl: 'https://example.com/team/search-service' });
    assert.equal(result.status, 422);
    assert.ok(result.data.fields.repoUrl);
    assert.deepEqual((await request(server, collection)).data, demo);
  });

  const created = await request(server, collection, 'POST', { ...valid, status: 'Approved' });
  assert.equal(created.status, 201);
  assert.equal(created.data.status, 'Pending');
  const reviewPath = (id) => `${collection}/${id}/review`;
  const changesPath = reviewPath(created.data.id);
  const feedback = 'Add a regression check for mixed-case search.';
  let changes;
  await t.test('requires feedback for Changes Requested and saves it when supplied', async () => {
    const missing = await request(server, changesPath, 'PATCH', { status: 'Changes Requested', feedback: '   ' });
    assert.equal(missing.status, 422);
    assert.ok(missing.data.fields.feedback);
    assert.equal((await request(server, collection)).data[0].status, 'Pending');

    const updated = await request(server, changesPath, 'PATCH', { status: 'Changes Requested', feedback });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.status, 'Changes Requested');
    assert.equal(updated.data.feedback, feedback);
    changes = updated.data;
  });

  let approved;
  await t.test('saves an approval without requiring a comment', async () => {
    const second = await request(server, collection, 'POST', { ...valid, title: 'Search documentation' });
    assert.equal(second.status, 201);
    const saved = await request(server, reviewPath(second.data.id), 'PATCH', { status: 'Approved' });
    assert.equal(saved.status, 200);
    assert.equal(saved.data.status, 'Approved');
    assert.equal(saved.data.feedback, '');
    approved = saved.data;
  });

  await t.test('restarts the server and lists both saved outcomes without reseeding', async () => {
    await stop(server.child);
    server = await launch(database);
    const result = await request(server, collection);
    assert.equal(result.status, 200);
    assert.equal(result.data.length, 7);
    assert.deepEqual(result.data.slice(0, 2), [approved, changes]);
    const db = new DatabaseSync(database, { readOnly: true });
    try {
      const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all();
      assert.deepEqual(tables.map(({ name }) => name), ['submissions']);
    } finally {
      db.close();
    }
  });
});

async function launch(database) {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], {
    env: { ...process.env, PORT: '0', RELAY_DB: database },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    const url = await new Promise((resolve, reject) => {
      let output = '';
      let errors = '';
      child.stderr.setEncoding('utf8').on('data', (chunk) => { errors += chunk; });
      child.on('error', reject);
      child.on('exit', (code) => reject(new Error(`Relay exited with code ${code}: ${errors}`)));
      child.stdout.setEncoding('utf8').on('data', (chunk) => {
        output += chunk;
        const address = output.match(/(http:\/\/127\.0\.0\.1:\d+)\r?\n/);
        if (address) resolve(address[1]);
      });
    });
    return { child, url };
  } catch (error) {
    await stop(child);
    throw error;
  }
}

async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  const exited = once(child, 'exit');
  child.kill();
  await exited;
}

async function request(server, path, method = 'GET', data) {
  const response = await fetch(server.url + path, {
    method,
    headers: data ? { 'Content-Type': 'application/json' } : undefined,
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  return { status: response.status, data: await response.json() };
}
