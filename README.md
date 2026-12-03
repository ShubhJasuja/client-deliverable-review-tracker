# Relay

Relay is a local workspace for submitting GitHub projects and reviewing them. Both screens use an Express API and share a single SQLite table.

## Run locally

Requires Node.js 22.13 or newer. Clone this repository, open its folder, and run:

```sh
npm ci
npm start
```

Open [the developer workspace](http://127.0.0.1:3000/) or [the reviewer workspace](http://127.0.0.1:3000/reviewer).

Relay creates `data/relay.sqlite` on first start and seeds the `submissions` table with five example projects from [demo.mjs](demo.mjs). The demo repository links are illustrative. Later starts reuse the existing database, including reviews and feedback. Set `PORT` to use a different port or `RELAY_DB` to use a different SQLite file. The server listens on loopback. Developer and Reviewer are workspace views in this demo.

## REST API

| Method and path | JSON body | Successful response |
| --- | --- | --- |
| `POST /api/submissions` | `title`, `repoUrl`, `summary` | `201` with the new `Pending` submission |
| `GET /api/submissions` | | `200` with all submissions, newest first |
| `PATCH /api/submissions/:id/review` | `status`, `feedback` | `200` with the updated submission |

Titles are limited to 100 characters, summaries to 280, and feedback to 1,000. Use a direct GitHub repository URL with an owner and repository name. Reviews accept `Approved` or `Changes Requested`. `Changes Requested` requires feedback with text. The API returns `422` and field-specific messages when validation fails, and `404` for an unknown submission ID.

## Test both review outcomes

1. In **Developer**, enter a title and summary, then try `https://example.com/team/project` as the repository URL. The form should flag the URL and create no submission.
2. Use `https://github.com/expressjs/express` in the URL field and submit. Confirm the project appears as **Pending**.
3. In **Reviewer**, select **Review** on that project. Choose **Changes Requested** and try to save without feedback. The form should ask for feedback and leave the status as **Pending**. Enter a comment and save. Confirm the status and comment appear in the queue and after switching to **Developer**.
4. Submit a second project. In **Reviewer**, open it, choose **Approved**, and save. Confirm the project appears under the **Approved** filter.
5. Stop the server with `Ctrl+C` and run `npm start` again. Confirm both projects retain their review statuses and the changes-requested comment still appears.

Run `npm test` for the automated API and restart checks. The test uses its own temporary SQLite database. See [TEST-LOG.md](TEST-LOG.md) for the recorded results.
