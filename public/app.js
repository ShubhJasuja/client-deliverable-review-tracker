const byId = (id) => document.getElementById(id);
const isReviewer = /^\/reviewer\/?$/i.test(window.location.pathname);
const allLabel = isReviewer ? 'All' : 'Active';
const withdrawnLabel = 'Withdrawn';
const statusStyles = new Map([
  ['Pending', 'pending'],
  ['Approved', 'approved'],
  ['Changes Requested', 'changes'],
  [withdrawnLabel, 'withdrawn'],
]);
const dateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

const submitForm = byId('submit-form');
const composer = byId('developer-panel');
const openSubmission = byId('open-submission');
const closeSubmission = byId('close-submission');
const reviewForm = byId('review-form');
const editor = byId('review-details');
const overview = byId('status-overview');
const list = byId('submission-list');
const listState = byId('list-state');
const withdrawnFilter = byId('withdrawn-filter');
const updating = new Set();
let submissions = [];
let filter = allLabel;
let selectedId = null;
let loading = false;
let loadError = '';
let revision = 0;
let savingReview = false;

if (isReviewer) {
  document.title = 'Review queue · Review Tracker';
  byId('page-title').textContent = 'Review queue';
  byId('page-description').textContent = 'Open a submission to record a decision or leave feedback.';
  byId('list-title').textContent = 'Review queue';
  byId('developer-link').removeAttribute('aria-current');
  byId('reviewer-link').setAttribute('aria-current', 'page');
  openSubmission.hidden = true;
  byId('reviewer-panel').hidden = false;
  byId('workspace-grid').classList.add('is-reviewer');
} else {
  openSubmission.addEventListener('click', () => composer.showModal());
  closeSubmission.addEventListener('click', () => composer.close());
  composer.addEventListener('cancel', (event) => {
    if (submitForm.getAttribute('aria-busy') === 'true') event.preventDefault();
  });
  withdrawnFilter.hidden = false;
  withdrawnFilter.addEventListener('click', () => {
    filter = filter === withdrawnLabel ? allLabel : withdrawnLabel;
    renderList();
  });
}

const filters = new Map([allLabel, 'Pending', 'Approved', 'Changes Requested'].map((label) => {
  const button = element('button', 'filter');
  button.type = 'button';
  const count = element('span', 'filter-value', '…');
  button.append(`${label} `, count);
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
  closeSubmission.disabled = true;
  byId('submit-label').textContent = 'Checking GitHub…';
  try {
    const created = await api('/api/submissions', 'POST', values);
    revision++;
    submissions.unshift(created);
    filter = allLabel;
    submitForm.reset();
    updateSummaryCount();
    renderList();
    composer.close();
    setMessage('submission-message', 'Submitted for review. Status is Pending.');
  } catch (error) {
    lock(submitForm, false);
    showError(submitForm, 'submit-message', error);
  } finally {
    byId('submit-label').textContent = 'Submit for review';
    lock(submitForm, false);
    closeSubmission.disabled = false;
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
    if (error.status === 409) {
      setMessage('submission-message', error.message, true);
      loadSubmissions();
    } else {
      showError(reviewForm, 'review-message', error);
    }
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
    const rows = await api(isReviewer ? '/api/submissions' : '/api/submissions?includeWithdrawn=true');
    if (revision !== loadedRevision) {
      loading = false;
      return loadSubmissions();
    }
    submissions = rows;
    if (isReviewer && !rows.some((row) => row.id === selectedId)) {
      const first = rows.find((row) => row.status === 'Pending') ?? rows[0];
      if (first) renderSelection(first);
      else {
        selectedId = null;
        byId('review-empty').hidden = false;
        editor.hidden = true;
      }
    }
  } catch (error) {
    loadError = error.message;
  }
  loading = false;
  renderList();
}

function renderList() {
  const active = submissions.filter((row) => !row.withdrawn_at);
  const withdrawn = submissions.filter((row) => row.withdrawn_at);
  const counts = new Map([[allLabel, active.length]]);
  for (const row of active) counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
  for (const [label, { button, count }] of filters) {
    button.setAttribute('aria-pressed', String(filter === label));
    count.textContent = (loading || loadError) && !submissions.length ? '…' : counts.get(label) ?? 0;
  }

  withdrawnFilter.setAttribute('aria-pressed', String(filter === withdrawnLabel));
  byId('withdrawn-count').textContent = (loading || loadError) && !submissions.length ? '…' : withdrawn.length;
  const rows = filter === withdrawnLabel ? withdrawn : active.filter((row) => filter === allLabel || row.status === filter);
  byId('list-columns').hidden = rows.length === 0;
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
    if (filter === allLabel) listState.textContent = 'No active submissions.';
    else if (filter === withdrawnLabel) listState.textContent = 'No withdrawn submissions.';
    else listState.textContent = 'No submissions with this status.';
  } else {
    listState.hidden = true;
  }
}

function renderRow(row) {
  const item = element('li', 'submission');
  const identity = element('div', 'submission-identity');
  identity.append(element('h3', '', row.title), repoLink(row.repo_url));
  const details = element('div', 'submission-details');
  details.append(element('p', 'summary', row.summary));
  if (row.feedback) {
    const note = element('div', `feedback-note ${statusStyles.get(row.status)}`);
    const comment = element('p');
    comment.append(element('strong', '', 'Feedback'), ` · ${row.feedback}`);
    note.append(makeIcon('comment'), comment);
    details.append(note);
  }

  const date = element('time', '', dateFormat.format(new Date(row.created_at)));
  date.dateTime = row.created_at;
  const status = row.withdrawn_at ? withdrawnLabel : row.status;
  item.append(identity, element('span', `status ${statusStyles.get(status)}`, status), details, date);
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
    item.append(action);
  } else if (row.status === 'Pending') {
    const label = row.withdrawn_at ? 'Restore' : 'Withdraw';
    const action = element('button', 'text-button', label);
    action.type = 'button';
    action.disabled = updating.has(row.id);
    action.setAttribute('aria-label', `${label} ${row.title}`);
    action.addEventListener('click', () => updateWithdrawal(row.id, label.toLowerCase(), action));
    item.append(action);
  }
  return item;
}

async function updateWithdrawal(id, action, button) {
  if (updating.has(id)) return;
  const hadFocus = document.activeElement === button;
  updating.add(id);
  button.disabled = true;
  setMessage('submission-message', '');
  try {
    const updated = await api(`/api/submissions/${id}/review`, 'PATCH', { action });
    revision++;
    submissions = submissions.map((row) => row.id === id ? updated : row);
    setMessage('submission-message', action === 'withdraw'
      ? 'Submission withdrawn. Restore it from Withdrawn.'
      : 'Submission restored to the review queue.');
  } catch (error) {
    setMessage('submission-message', error.message, true);
    if (error.status === 409) loadSubmissions();
  } finally {
    updating.delete(id);
    renderList();
    if (hadFocus && document.activeElement === document.body) withdrawnFilter.focus({ preventScroll: true });
  }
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
    error.status = response.status;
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
