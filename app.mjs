import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { demoSubmissions } from './demo.mjs';
import { GitHubUnavailable, parseRepositoryUrl } from './github.mjs';

const publicDir = fileURLToPath(new URL('./public', import.meta.url));

export function createApp(db, verifyRepository) {
  db.exec('PRAGMA busy_timeout = 5000');
  initializeDatabase(db);
  const list = db.prepare('SELECT * FROM submissions ORDER BY created_at DESC, id DESC');
  const create = db.prepare(`
    INSERT INTO submissions (title, repo_url, summary, created_at)
    VALUES (?, ?, ?, ?) RETURNING *
  `);
  const review = db.prepare(`
    UPDATE submissions SET status = ?, feedback = ?, reviewed_at = ?
    WHERE id = ? RETURNING *
  `);

  const app = express();
  app.disable('x-powered-by');
  app.use((_request, response, next) => {
    response.set('X-Content-Type-Options', 'nosniff');
    next();
  });

  const api = express.Router();
  api.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });
  const parseJson = [requireJson, express.json({ limit: '16kb' }), requireObject];

  api.get('/submissions', (_request, response) => response.json(list.all()));

  api.post('/submissions', parseJson, async (request, response) => {
    const title = trimmed(request.body.title);
    const summary = trimmed(request.body.summary);
    const fullName = parseRepositoryUrl(trimmed(request.body.repoUrl));
    const errors = {};
    if (!title || title.length > 100) errors.title = 'Enter a project title of 1–100 characters.';
    if (!fullName) errors.repoUrl = 'Enter a GitHub repository URL, for example https://github.com/owner/repo.';
    if (!summary || summary.length > 280) errors.summary = 'Enter a summary of 1–280 characters.';
    if (Object.keys(errors).length) return invalidFields(response, errors);

    const repoUrl = await verifyRepository(fullName);
    if (!repoUrl) return invalidFields(response, {
      repoUrl: 'GitHub could not find this repository or it is private. Check the URL and repository access.',
    });
    return response.status(201).json(create.get(title, repoUrl, summary, new Date().toISOString()));
  });

  api.patch('/submissions/:id/review', parseJson, (request, response) => {
    const id = Number(request.params.id);
    if (!/^[1-9]\d*$/.test(request.params.id) || !Number.isSafeInteger(id)) {
      return response.status(404).json({ error: 'Submission not found.' });
    }
    const { status } = request.body;
    const feedback = trimmed(request.body.feedback);
    const errors = {};
    if (status !== 'Approved' && status !== 'Changes Requested') errors.status = 'Select a review decision.';
    if (request.body.feedback != null && typeof request.body.feedback !== 'string') errors.feedback = 'Enter feedback as text.';
    else if (feedback.length > 1000) errors.feedback = 'Keep feedback to 1,000 characters or fewer.';
    else if (status === 'Changes Requested' && !feedback) errors.feedback = 'Enter feedback explaining what needs to change.';
    if (Object.keys(errors).length) return invalidFields(response, errors);
    const updated = review.get(status, feedback, new Date().toISOString(), id);
    return updated ? response.json(updated) : response.status(404).json({ error: 'Submission not found.' });
  });

  api.all('/submissions', methodNotAllowed('GET, HEAD, POST'));
  api.all('/submissions/:id/review', methodNotAllowed('PATCH'));
  app.use('/api', api);

  app.get(['/', '/reviewer'], (_request, response) => response.sendFile(join(publicDir, 'index.html')));
  app.use(express.static(publicDir, { index: false }));
  app.use((_request, response) => response.status(404).json({ error: 'Page not found.' }));
  app.use((error, _request, response, next) => {
    if (response.headersSent) return next(error);
    if (error instanceof GitHubUnavailable) return response.status(503).json({ error: error.message });
    if (error.type === 'entity.parse.failed') return response.status(400).json({ error: 'Send a valid JSON object.' });
    if (error.type === 'entity.too.large') return response.status(413).json({ error: 'The request body is too large.' });
    if (error.status === 415) return response.status(415).json({ error: 'Send JSON in a supported encoding.' });
    if (error.status === 400) return response.status(400).json({ error: 'The request could not be read.' });
    console.error(error);
    return response.status(500).json({ error: 'Something went wrong. Please try again.' });
  });
  return app;
}

function initializeDatabase(db) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const exists = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'submissions'").get();
    if (!exists) {
      db.exec(`
        CREATE TABLE submissions (
          id INTEGER PRIMARY KEY,
          title TEXT NOT NULL,
          repo_url TEXT NOT NULL,
          summary TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Changes Requested')),
          feedback TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          reviewed_at TEXT,
          CHECK (status <> 'Changes Requested' OR length(trim(feedback)) > 0)
        )
      `);
      const seed = db.prepare(`
        INSERT INTO submissions (title, repo_url, summary, status, feedback, created_at, reviewed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      const hour = 60 * 60 * 1000;
      const seededAt = Date.now();
      demoSubmissions.forEach(({ title, repo, summary, status, feedback = '' }, index) => {
        const created = seededAt - (index * 24 + 4) * hour;
        const reviewedAt = status === 'Pending' ? null : new Date(created + 2 * hour).toISOString();
        seed.run(title, `https://github.com/${repo}`, summary, status, feedback, new Date(created).toISOString(), reviewedAt);
      });
    } else {
      // Upgrade only the original fixtures, preserving their saved review decisions and comments.
      const replaceDemoLink = db.prepare(`
        UPDATE submissions SET repo_url = ? WHERE id = ? AND title = ? AND summary = ? AND repo_url = ?
      `);
      demoSubmissions.forEach(({ title, repo, summary, previousRepo }, index) => {
        replaceDemoLink.run(`https://github.com/${repo}`, index + 1, title, summary, `https://github.com/relay-demo/${previousRepo}`);
      });
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function trimmed(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function requireJson(request, response, next) {
  const mediaType = request.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (mediaType !== 'application/json') {
    return response.status(415).json({ error: 'Send an application/json body.' });
  }
  next();
}

function requireObject(request, response, next) {
  if (!request.body || typeof request.body !== 'object' || Array.isArray(request.body)) {
    return response.status(400).json({ error: 'Send a valid JSON object.' });
  }
  next();
}

function invalidFields(response, fields) {
  return response.status(422).json({ error: 'Check the highlighted fields.', fields });
}

function methodNotAllowed(methods) {
  return (_request, response) => response.set('Allow', methods).status(405).json({ error: 'Method not allowed.' });
}
