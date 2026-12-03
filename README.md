# Relay

Relay is a local workspace for submitting GitHub projects and reviewing them. Both screens use an Express API and share a single SQLite table.

## Run locally

Requires Node.js 22.13 or newer. Clone this repository, open its folder, and run:

```sh
npm ci
npm start
```

Open [the developer workspace](http://127.0.0.1:3000/) or [the reviewer workspace](http://127.0.0.1:3000/reviewer).

Relay creates `data/relay.sqlite` on first start and seeds the `submissions` table with five local examples that link to real public repositories. Later starts reuse the existing database, including reviews and feedback. Set `PORT` to use a different port or `RELAY_DB` to use a different SQLite file. The server listens on loopback. Developer and Reviewer are workspace views in this local demo.

## GitHub repository verification

New submissions require a direct `github.com/owner/repository` URL. Relay checks the repository with GitHub before saving and stores its current GitHub URL, including after a rename. Public repositories work without credentials. To verify an accessible private repository, set `RELAY_GITHUB_TOKEN` in the server environment before starting Relay. Give the token read-only **Metadata** permission for the repositories it needs to verify. [GitHub repository endpoint documentation](https://docs.github.com/en/rest/repos/repos#get-a-repository)

If GitHub reports the repository as missing or inaccessible, the form flags the repository field. If GitHub is unavailable or rate-limits the check, the form keeps the draft and asks the developer to retry. Submissions are saved only after a successful check. Listing and reviewing existing submissions uses the local database and works without GitHub connectivity.

## REST API

| Method and path | JSON body | Successful response |
| --- | --- | --- |
| `POST /api/submissions` | `title`, `repoUrl`, `summary` | `201` with the new `Pending` submission |
| `GET /api/submissions` | | `200` with all submissions, newest first |
| `PATCH /api/submissions/:id/review` | `status`, `feedback` | `200` with the updated submission |

Titles are limited to 100 characters, summaries to 280, and feedback to 1,000. Reviews accept `Approved` or `Changes Requested`. `Changes Requested` requires feedback with text. The API returns `422` with field-specific messages for invalid input or a missing or inaccessible repository, `503` when GitHub verification cannot complete, and `404` for an unknown submission ID.

## Test both review outcomes

1. In **Developer**, enter a title and summary, then try `https://example.com/team/project` as the repository URL. The form should flag the URL and create no submission.
2. Try `https://github.com/relay-no-such-e8b5724d/missing-repository`. The form should report that GitHub could not find it, keep your draft, and create no submission.
3. Use `https://github.com/expressjs/express` and submit. Confirm the project appears as **Pending**.
4. In **Reviewer**, select **Review** on that project. Choose **Changes Requested** and try to save without feedback. The form should ask for feedback and leave the status as **Pending**. Enter a comment and save. Confirm the status and comment appear in the queue and after switching to **Developer**.
5. Submit a second project with `https://github.com/nodejs/node`. In **Reviewer**, open it, choose **Approved**, and save. Confirm the project appears under the **Approved** filter.
6. Stop the server with `Ctrl+C` and run `npm start` again. Confirm both projects retain their review statuses and the changes-requested comment still appears.

Run `npm test` for repeatable API and SQLite checks. The tests simulate GitHub responses and use a separate temporary SQLite database. See [TEST-LOG.md](TEST-LOG.md) for the live browser and restart results.
