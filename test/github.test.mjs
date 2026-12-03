import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRepositoryVerifier, GitHubUnavailable, parseRepositoryUrl } from '../github.mjs';

test('parses repository links while rejecting other hosts and deeper GitHub pages', () => {
  assert.equal(parseRepositoryUrl('https://github.com/owner/repo.git/?tab=readme#readme'), 'owner/repo');
  assert.equal(parseRepositoryUrl('https://www.github.com/owner/repo/'), 'owner/repo');
  for (const url of [
    'https://github.com/owner', 'https://github.com/owner/repo/issues', 'https://github.com.evil.test/owner/repo',
    'https://github.com/owner/..', 'https://github.com/owner/%2e%2e', 'https://name@github.com/owner/repo',
  ]) assert.equal(parseRepositoryUrl(url), null, url);
});

test('follows GitHub repository moves and returns the current repository URL', async () => {
  const requests = [];
  const verify = createRepositoryVerifier({ token: 'test-metadata-token', request: async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer test-metadata-token');
    assert.equal(options.redirect, 'manual');
    requests.push(url.href);
    if (requests.length === 1) return new Response(null, { status: 301, headers: { location: '/repositories/1234' } });
    return Response.json({ full_name: 'new-owner/renamed' });
  } });
  assert.equal(await verify('old-owner/old-name'), 'https://github.com/new-owner/renamed');
  assert.deepEqual(requests, ['https://api.github.com/repos/old-owner/old-name', 'https://api.github.com/repositories/1234']);
});

test('declines to verify an unexpected upstream response', async () => {
  const verify = createRepositoryVerifier({ request: async () => Response.json({ message: 'Unexpected reply' }) });
  await assert.rejects(verify('owner/repo'), GitHubUnavailable);
});

test('keeps GitHub credentials on the GitHub API origin', async () => {
  const requests = [];
  const verify = createRepositoryVerifier({ token: 'test-metadata-token', request: async (url) => {
    requests.push(url.href);
    return Response.redirect('https://example.com/repos/owner/repo');
  } });
  await assert.rejects(verify('owner/repo'), GitHubUnavailable);
  assert.deepEqual(requests, ['https://api.github.com/repos/owner/repo']);
});
