# Review Tracker test log

Verified on 3 December 2026 with Node.js 22.23, Express, a browser, the live GitHub API, and isolated SQLite files. All 15 automated checks passed with `npm test`.

| Check | Observed result |
| --- | --- |
| Submit a non-GitHub URL | The API returned `422` for `repoUrl`. The Developer form showed the error and the submission list stayed unchanged. |
| Submit a well-formed URL for a nonexistent repository | GitHub returned `404`. The app flagged the URL, preserved the draft, and kept the submission count at five. |
| Submit real GitHub repositories | The app verified `expressjs/express` and `nodejs/node`, saved both as `Pending`, and showed them in Developer and Reviewer. |
| Save Changes Requested with blank feedback | The API returned `422` for `feedback` and kept the project `Pending`. With feedback filled in, the review saved and the comment appeared in both lists. |
| Save an approval without feedback | The API returned `200` and both lists displayed `Approved`. |
| Stop and restart the Node process | Both review outcomes and the saved feedback survived. The database still held one table with the five original demo rows and two new test records. |
| GitHub rate limit or timeout | Automated tests confirmed a retryable `503` and no new record for either failure. |
| Withdraw and restore a pending project | The browser showed the project under **Withdrawn** and omitted it from **Reviewer**. After restarting Node, the same project could be restored and reappeared as `Pending`. |
| Competing withdrawal and approval | The API accepted one update and returned `409` for the other. Reviewed submissions retained their decisions and feedback. |
| Upgrade the SQLite schema | An existing database gained the withdrawal field in its `submissions` table and kept its original records. |
| Redesigned submission and review screens | Browser checks covered opening and closing the submission dialog by keyboard, focus return, draft retention, field validation, both review outcomes, and withdrawal and restoration. |

**Bug fixed.** The previous server saved a nonexistent repository as `Pending` because it checked only the shape of the URL. During reproduction, GitHub returned `404` and the app returned `201` for the same link. The app now checks GitHub before inserting the submission. The same link was rejected in the browser after the fix.
