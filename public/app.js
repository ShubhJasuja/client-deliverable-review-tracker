const byId = (id) => document.getElementById(id);
const isReviewer = /^\/reviewer\/?$/i.test(window.location.pathname);
const statuses = [
  { label: 'All submissions', style: 'all', icon: 'stack' },
  { label: 'Pending', style: 'pending', icon: 'clock' },
  { label: 'Approved', style: 'approved', icon: 'check' },
  { label: 'Changes Requested', style: 'changes', icon: 'comment' },
];
const statusByLabel = new Map(statuses.map((status) => [status.label, status]));
const dateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

const submitForm = byId('submit-form');
const reviewForm = byId('review-form');
const editor = byId('review-details');
const overview = byId('status-overview');
const list = byId('submission-list');
const listState = byId('list-state');
let submissions = [];
let filter = statuses[0].label;
let selectedId = null;
let loading = false;
let loadError = '';
let revision = 0;
let savingReview = false;

if (isReviewer) {
  document.title = 'Reviewer workspace — Relay';
  byId('active-view').textContent = 'Reviewer';
  byId('page-title').textContent = 'Reviewer workspace';
  byId('page-description').textContent = 'Review GitHub projects and share feedback with developers.';
  byId('list-title').textContent = 'Review queue';
  byId('list-description').textContent = 'Select a project to review.';
  byId('developer-link').removeAttribute('aria-current');
  byId('reviewer-link').setAttribute('aria-current', 'page');
  byId('developer-panel').hidden = true;
  byId('reviewer-panel').hidden = false;
  byId('workspace-grid').classList.add('is-reviewer');
}

const filters = new Map(statuses.map(({ label, style, icon }) => {
  const button = element('button', `filter ${style}`);
  button.type = 'button';
  const caption = element('span', 'filter-label');
  caption.append(makeIcon(icon), element('span', '', label));
  const count = element('span', 'filter-value', '—');
  button.append(caption, count);
  button.addEventListener('click', () => {
    filter = label;
    renderList();
  });
  overview.append(button);
  return [label, { button, count }];
}));

byId('summary').addEventListener('input', updateSummaryCount);
submitForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submitForm.getAttribute('aria-busy') === 'true') return;
  const values = Object.fromEntries(new FormData(submitForm));
  resetErrors(submitForm);
  setMessage('submit-message', '');
  lock(submitForm, true);
  byId('submit-label').textContent = 'Checking GitHub…';
  try {
    const created = await api('/api/submissions', 'POST', values);
    revision++;
    submissions.unshift(created);
    filter = statuses[0].label;
    submitForm.reset();
    updateSummaryCount();
    renderList();
    setMessage('submit-message', 'Submitted for review. Status is Pending.');
  } catch (error) {
    lock(submitForm, false);
    showError(submitForm, 'submit-message', error);
  } finally {
    byId('submit-label').textContent = 'Submit for review';
    lock(submitForm, false);
  }
});

reviewForm.addEventListener('change', (event) => {
  if (event.target.name === 'status') updateFeedbackRequirement();
});

reviewForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (savingReview) return;
  const values = Object.fromEntries(new FormData(reviewForm));
  resetErrors(reviewForm);
  setMessage('review-message', '');
  savingReview = true;
  lock(reviewForm, true);
  try {
    const updated = await api(`/api/submissions/${selectedId}/review`, 'PATCH', values);
    revision++;
    submissions = submissions.map((row) => row.id === updated.id ? updated : row);
    renderSelection(updated);
    renderList();
    setMessage('review-message', `Review saved. Status is ${updated.status}.`);
  } catch (error) {
    lock(reviewForm, false);
    showError(reviewForm, 'review-message', error);
  } finally {
    lock(reviewForm, false);
    savingReview = false;
  }
});

loadSubmissions();
window.addEventListener('pageshow', (event) => {
  if (event.persisted) loadSubmissions();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') loadSubmissions();
});

async function loadSubmissions() {
  if (loading) return;
  loading = true;
  loadError = '';
  if (!submissions.length) renderList();
  const loadedRevision = revision;
  try {
    const rows = await api('/api/submissions');
    if (revision !== loadedRevision) {
      loading = false;
      return loadSubmissions();
    }
    submissions = rows;
    if (isReviewer && selectedId === null) {
      const first = rows.find((row) => row.status === 'Pending') ?? rows[0];
      if (first) renderSelection(first);
    }
  } catch (error) {
    loadError = error.message;
  }
  loading = false;
  renderList();
}

function renderList() {
  const all = statuses[0].label;
  const counts = new Map([[all, submissions.length]]);
  for (const row of submissions) counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
  for (const [label, { button, count }] of filters) {
    button.setAttribute('aria-pressed', String(filter === label));
    count.textContent = (loading || loadError) && !submissions.length ? '—' : counts.get(label) ?? 0;
  }

  const rows = filter === all ? submissions : submissions.filter((row) => row.status === filter);
  list.replaceChildren(...rows.map(renderRow));
  byId('list-count').textContent = (loading || loadError) && !rows.length ? '' : `${rows.length} ${rows.length === 1 ? 'project' : 'projects'}`;
  listState.replaceChildren();
  listState.hidden = false;
  if (loadError) {
    const retry = element('button', 'text-button', 'Retry');
    retry.type = 'button';
    retry.addEventListener('click', loadSubmissions);
    listState.append(loadError, retry);
  } else if (loading) {
    listState.textContent = 'Loading submissions…';
  } else if (rows.length === 0) {
    listState.textContent = filter === all ? 'No projects have been submitted yet.' : 'No submissions with this status.';
  } else {
    listState.hidden = true;
  }
}

function renderRow(row) {
  const item = element('li', 'submission');
  const top = element('div', 'submission-top');
  top.append(element('h3', '', row.title), badge(row.status));
  item.append(top, repoLink(row.repo_url), element('p', 'summary', row.summary));
  if (row.feedback) {
    const note = element('div', `feedback-note ${statusByLabel.get(row.status).style}`);
    const comment = element('p');
    comment.append(element('strong', '', 'Feedback'), ` · ${row.feedback}`);
    note.append(makeIcon('comment'), comment);
    item.append(note);
  }

  const meta = element('div', 'submission-meta');
  const date = element('time', '', dateFormat.format(new Date(row.created_at)));
  date.dateTime = row.created_at;
  meta.append(date);
  if (isReviewer) {
    const selected = row.id === selectedId;
    if (selected) item.setAttribute('aria-current', 'true');
    const action = element('button', 'text-button', row.status === 'Pending' ? 'Review' : 'Edit review');
    action.type = 'button';
    action.setAttribute('aria-label', `${action.textContent} ${row.title}`);
    action.addEventListener('click', () => {
      if (savingReview) return;
      if (row.id !== selectedId) renderSelection(row);
      renderList();
      byId('review-title').focus();
    });
    meta.append(action);
  }
  item.append(meta);
  return item;
}

function renderSelection(row) {
  selectedId = row.id;
  byId('review-empty').hidden = true;
  editor.hidden = false;
  byId('selected-project').replaceChildren(element('h3', '', row.title), repoLink(row.repo_url));
  reviewForm.reset();
  reviewForm.elements.status.value = row.status === 'Pending' ? '' : row.status;
  reviewForm.elements.feedback.value = row.feedback;
  updateFeedbackRequirement();
  resetErrors(reviewForm);
  setMessage('review-message', '');
}

function updateFeedbackRequirement() {
  const required = reviewForm.elements.status.value === 'Changes Requested';
  reviewForm.elements.feedback.required = required;
  byId('feedback-detail').textContent = required ? 'Required' : 'Optional';
}

function updateSummaryCount() {
  byId('summary-count').textContent = `${byId('summary').value.length} / 280`;
}

function badge(label) {
  const { style, icon } = statusByLabel.get(label);
  const node = element('span', `status ${style}`);
  node.append(makeIcon(icon), label);
  return node;
}

function repoLink(url) {
  const link = element('a', 'repo-link');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  const slug = new URL(url).pathname.slice(1);
  link.setAttribute('aria-label', `${slug} on GitHub (opens in a new tab)`);
  link.append(element('span', '', slug), makeIcon('external'));
  return link;
}

function element(tag, className = '', text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function makeIcon(name) {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  svg.classList.add('icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(namespace, 'use');
  use.setAttribute('href', `#${name}`);
  svg.append(use);
  return svg;
}

async function api(url, method = 'GET', data) {
  let response;
  try {
    response = await fetch(url, {
      method,
      headers: data ? { 'Content-Type': 'application/json' } : undefined,
      body: data ? JSON.stringify(data) : undefined,
    });
  } catch {
    throw new Error('Could not reach the server. Please try again.');
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || result === null) {
    const error = new Error(result?.error ?? 'The server could not complete the request.');
    error.fields = result?.fields;
    throw error;
  }
  return result;
}

function lock(form, busy) {
  form.setAttribute('aria-busy', String(busy));
  for (const control of form.elements) control.disabled = busy;
}

function resetErrors(form) {
  for (const message of form.querySelectorAll('.field-error')) {
    message.hidden = true;
    message.textContent = '';
  }
  for (const control of form.querySelectorAll('[aria-invalid]')) control.removeAttribute('aria-invalid');
}

function setMessage(id, content, error = false) {
  const message = byId(id);
  message.textContent = content;
  message.classList.toggle('error', error);
}

function showError(form, messageId, error) {
  setMessage(messageId, error.message, true);
  let firstInvalid;
  for (const [name, text] of Object.entries(error.fields ?? {})) {
    const controls = Array.from(form.querySelectorAll(`[name="${name}"]`));
    if (controls.length === 0) continue;
    const message = byId(`${controls[0].id || name}-error`);
    message.textContent = text;
    message.hidden = false;
    for (const control of controls) control.setAttribute('aria-invalid', 'true');
    firstInvalid ??= controls[0];
  }
  firstInvalid?.focus();
}
