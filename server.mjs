import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.mjs';
import { createRepositoryVerifier } from './github.mjs';

const databasePath = resolve(process.env.RELAY_DB ?? fileURLToPath(new URL('./data/relay.sqlite', import.meta.url)));
mkdirSync(dirname(databasePath), { recursive: true });
const db = new DatabaseSync(databasePath);
const verifyRepository = createRepositoryVerifier({ token: process.env.RELAY_GITHUB_TOKEN?.trim() });
const app = createApp(db, verifyRepository);
const server = app.listen(Number(process.env.PORT ?? 3000), '127.0.0.1', (error) => {
  if (error) {
    console.error(error.message);
    db.close();
    process.exitCode = 1;
    return;
  }
  console.log(`Review Tracker is running at http://127.0.0.1:${server.address().port}`);
});
server.on('close', () => db.close());
