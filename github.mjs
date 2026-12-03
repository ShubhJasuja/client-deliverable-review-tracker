const apiOrigin = 'https://api.github.com';
const fullNamePattern = /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i;
const redirectStatuses = new Set([301, 302, 303, 307, 308]);

export function parseRepositoryUrl(value) {
  const match = /^https?:\/\/(?:www\.)?github\.com\/([^/?#]+\/[^/?#]+)\/?(?:\?[^#]*)?(?:#.*)?$/i.exec(value);
  const fullName = match?.[1].replace(/\.git$/i, '');
  return isRepositoryName(fullName) ? fullName : null;
}

export class GitHubUnavailable extends Error {
  constructor(message = 'GitHub could not verify the repository right now. Please try again.') {
    super(message);
  }
}

export function createRepositoryVerifier({ request = fetch, token } = {}) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Relay-review-workspace',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  return async (fullName) => {
    const options = { headers, redirect: 'manual', signal: AbortSignal.timeout(6000) };
    try {
      const response = await fetchRepository(request, new URL(`/repos/${fullName}`, apiOrigin), options);
      if (response.status === 200) {
        const data = await response.json();
        if (!isRepositoryName(data?.full_name)) throw new GitHubUnavailable();
        return `https://github.com/${data.full_name}`;
      }

      await response.body?.cancel();
      if (response.status === 404) return null;
      const limited = response.status === 429 || (response.status === 403 &&
        (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')));
      if (limited) throw new GitHubUnavailable('GitHub is limiting repository checks. Please wait and try again.');
      throw new GitHubUnavailable();
    } catch (error) {
      if (error instanceof GitHubUnavailable) throw error;
      throw new GitHubUnavailable();
    }
  };
}

function isRepositoryName(value) {
  return typeof value === 'string' && fullNamePattern.test(value) && !/\/(?:\.|\.\.)$/.test(value);
}

async function fetchRepository(request, url, options) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await request(url, options);
    if (!redirectStatuses.has(response.status)) return response;

    const location = response.headers.get('location');
    await response.body?.cancel();
    if (!location) break;
    const next = new URL(location, url);
    const isRepoEndpoint = /^\/repositories\/\d+$/.test(next.pathname) ||
      (next.pathname.startsWith('/repos/') && isRepositoryName(next.pathname.slice('/repos/'.length)));
    if (next.origin !== apiOrigin || next.username || next.password || !isRepoEndpoint) break;
    url = next;
  }
  throw new GitHubUnavailable();
}
