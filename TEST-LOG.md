# Relay test log

Verified on 3 December 2026 with Node.js 22.23, Express, and a temporary SQLite database. Run `npm test` to repeat the API and restart checks.

| Check | Observed result |
| --- | --- |
| Submit a non-GitHub URL | The API returned `422` for `repoUrl`. The Developer form showed the error and the submission list stayed unchanged. |
| Save Changes Requested with blank feedback | The API returned `422` for `feedback` and kept the project `Pending`. With feedback filled in, the review saved and the comment appeared in both lists. |
| Save an approval without feedback | The API returned `200` and both lists displayed `Approved`. |
| Restart the server | Both review outcomes and the saved feedback survived. The database still held one table with the five original demo rows and two new test records. |

**Bug fixed.** Opening `/reviewer/` showed the Developer workspace because Express accepted the trailing slash while the browser matched only `/reviewer`. The browser now recognizes both paths. A headless browser check reproduced the original bug and passed after the fix.
