import crypto from 'crypto';
import api, { route, fetch } from '@forge/api';
import Resolver from '@forge/resolver';
import { kvs } from '@forge/kvs';
import { Queue } from '@forge/events';

// Used by every Rovo action: 'user' runs as the current user so Jira and
// Confluence permissions apply.
const ROVO_MODE = 'user';

// Feedback target. Override per site with:
//   forge variables set FEEDBACK_PROJECT_KEY ABC
//   forge variables set FEEDBACK_ISSUE_TYPE_ID 10001
const feedbackSpaceKey = process.env.FEEDBACK_PROJECT_KEY || 'FEED';
const feedbackWorkItemTypeId = process.env.FEEDBACK_ISSUE_TYPE_ID || '10000';

// Set with: forge variables set --encrypt WEBTRIGGER_AUTH "Basic <your-secret>"
// then forge deploy. There is deliberately NO fallback value: if the variable
// is missing, every webtrigger call is rejected.
const WEBTRIGGER_AUTH = process.env.WEBTRIGGER_AUTH;

// Always use this instead of comparing headers directly. When WEBTRIGGER_AUTH
// is unset, a missing header would otherwise compare equal (undefined ===
// undefined) and let the request through.
const isAuthorized = (request) =>
  Boolean(WEBTRIGGER_AUTH) &&
  request.headers?.authorization?.[0] === WEBTRIGGER_AUTH;

// -----------------------------------------------------------------------------
// Existing webtrigger: add comments  (function: add-comments)
// -----------------------------------------------------------------------------

export const addComments = async (request) => {
  if (isAuthorized(request)) {
    if (request.method !== 'POST') {
      return buildMethodNotAllowedOutput(Math.random());
    }

    const result = await createCommentWorkItem(request);
    return buildCommentOutput(result, Math.random());
  }

  console.warn('Unauthorized webtrigger request.');
  return buildUnauthorzesOutput(Math.random());
};

const createCommentWorkItem = async (request) => {
  let result = { status: 500, message: '' };

  try {
    const requestBody = request.body ? JSON.parse(request.body) : {};
    const { issueKey, details } = requestBody;

    if (!issueKey) {
      return { status: 400, message: 'issueKey is required.' };
    }

    if (!details) {
      return { status: 400, message: 'Details are required for comment submission.' };
    }

    const response = await api.asApp().requestJira(
      route`/rest/api/3/issue/${issueKey}/comment`,
      {
        method: 'POST',
        body: JSON.stringify(buildCreateCommentBodyData(details)),
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json'
        }
      }
    );

    if (response.ok) {
      result = {
        status: response.status,
        message: 'Comment created successfully'
      };
    } else {
      result = {
        status: response.status,
        message: `Failed to create comment: ${await response.text()}`
      };
    }
  } catch (error) {
    result = {
      status: 400,
      message: `Error handling comment request: ${error.message}`
    };
  }

  return result;
};

const buildCommentOutput = (result, rnd) => ({
  body: JSON.stringify({ message: result.message }),
  headers: {
    'Content-Type': ['application/json'],
    'X-Request-Id': [`rnd-${rnd}`]
  },
  statusCode: result.status,
  statusText: result.message
});

const buildCreateCommentBodyData = (details) => ({
  body: buildAdf(details || '(no details provided)')
});

// -----------------------------------------------------------------------------
// Existing webtrigger: read comments  (function: read-comments)
// -----------------------------------------------------------------------------

export const readComments = async (request) => {
  try {
    if (!isAuthorized(request)) {
      return {
        statusCode: 401,
        body: JSON.stringify({ error: 'Unauthorized' })
      };
    }

    const body = JSON.parse(request.body || '{}');
    const { issueKey } = body;

    if (!issueKey) {
      return {
        statusCode: 400,
        body: JSON.stringify({ error: 'issueKey is required' })
      };
    }

    const response = await api.asApp().requestJira(
      route`/rest/api/3/issue/${issueKey}/comment?maxResults=50`
    );

    const data = await response.json();

    if (!response.ok) {
      return {
        statusCode: response.status,
        body: JSON.stringify({
          error: 'Failed to fetch Jira comments',
          details: data
        })
      };
    }

    return {
      statusCode: 200,
      headers: {
        'Content-Type': ['application/json']
      },
      body: JSON.stringify({
        issueKey,
        total: data.total,
        comments: data.comments
      })
    };
  } catch (error) {
    console.error('readComments error:', error);

    return {
      statusCode: 500,
      headers: {
        'Content-Type': ['application/json']
      },
      body: JSON.stringify({ error: error.message })
    };
  }
};

// -----------------------------------------------------------------------------
// Existing webtrigger: create feedback  (function: async)
// -----------------------------------------------------------------------------

export const onCreateFeedback = async (request) => {
  if (isAuthorized(request)) {
    if (request.method !== 'POST') {
      return buildMethodNotAllowedOutput(Math.random());
    }

    const result = await createFeedbackWorkItem(request);
    return buildFeedbackOutput(result, Math.random());
  }

  console.warn('Unauthorized webtrigger request.');
  return buildUnauthorzesOutput(Math.random());
};

export const createFeedbackWorkItem = async (request) => {
  let result = { status: 500, message: '' };

  try {
    const requestBody = request.body ? JSON.parse(request.body) : {};
    const { summary, details, rating } = requestBody;

    if (!summary) {
      return {
        status: 400,
        message: 'Summary is required for feedback submission.'
      };
    }

    const bodyData = buildCreateIssueBodyData(summary, details, rating);

    const response = await api.asApp().requestJira(
      route`/rest/api/3/issue`,
      {
        method: 'POST',
        body: JSON.stringify(bodyData),
        headers: {
          'Content-Type': 'application/json'
        }
      }
    );

    if (response.ok) {
      result = {
        status: response.status,
        message: 'Feedback created successfully'
      };
    } else {
      result = {
        status: response.status,
        message: `Failed to create feedback: ${await response.text()}`
      };
    }
  } catch (error) {
    result = {
      status: 400,
      message: `Error handling feedback page request: ${error.message}`
    };
  }

  return result;
};

const buildCreateIssueBodyData = (summary, details, rating) => ({
  fields: {
    project: { key: feedbackSpaceKey },
    summary,
    description: buildAdf(details || '(no details provided)'),
    issuetype: { id: feedbackWorkItemTypeId }
  }
});

const buildFeedbackOutput = (result, rnd) => ({
  body: JSON.stringify({ message: result.message }),
  headers: {
    'Content-Type': ['application/json'],
    'X-Request-Id': [`rnd-${rnd}`]
  },
  statusCode: result.status,
  statusText: result.message
});

const buildUnauthorzesOutput = (rnd) => ({
  body: '{"error": "Unauthorized"}',
  headers: {
    'Content-Type': ['application/json'],
    'X-Request-Id': [`rnd-${rnd}`]
  },
  statusCode: 401,
  statusText: 'Unauthorized'
});

const buildMethodNotAllowedOutput = (rnd) => ({
  body: '{"error": "Method Not Allowed"}',
  headers: {
    'Content-Type': ['application/json'],
    'X-Request-Id': [`rnd-${rnd}`]
  },
  statusCode: 405,
  statusText: 'Method Not Allowed'
});

// =============================================================================
// New webtriggers (shared wrapper: auth, method, JSON body, error handling)
// =============================================================================

const jsonResponse = (statusCode, payload) => ({
  statusCode,
  headers: {
    'Content-Type': ['application/json'],
    'X-Request-Id': [`rnd-${Math.random()}`]
  },
  body: JSON.stringify(payload)
});

const webtrigger = (handler, allowedMethods = ['POST']) => async (request) => {
  if (!isAuthorized(request)) {
    console.warn('Unauthorized webtrigger request.');
    return jsonResponse(401, { error: 'Unauthorized' });
  }

  if (!allowedMethods.includes(request.method)) {
    return jsonResponse(405, { error: 'Method Not Allowed' });
  }

  let body = {};
  try {
    body = request.body ? JSON.parse(request.body) : {};
  } catch {
    return jsonResponse(400, { error: 'Request body must be valid JSON.' });
  }

  try {
    return await handler(body);
  } catch (error) {
    console.error('Webtrigger error:', error);
    return jsonResponse(400, { error: error.message });
  }
};

// Not mapped in manifest.yml by default (the `async` function key points at
// onCreateFeedback). To expose it, add a function with
// `handler: index.asyncTrigger` and a webtrigger that uses it.
// Body: { issueKey }
// Refreshes the Confluence documentation matches stored for an issue.
export const asyncTrigger = webtrigger(async ({ issueKey }) => {
  validateIssueKey(issueKey);
  return jsonResponse(200, await refreshDocumentation(issueKey));
});

// read-issues  ->  GET or POST, optional body { projectKey, jql, maxResults }
export const readIssues = webtrigger(
  async ({ projectKey, jql, maxResults }) =>
    jsonResponse(
      200,
      await searchJiraIssues({
        projectKey: projectKey || 'BLAS',
        jql,
        maxResults
      })
    ),
  ['GET', 'POST']
);

// issue-updated  ->  Body: { issueKey }  (manual version of the event handler)
export const issueUpdatedTrigger = webtrigger(async ({ issueKey }) => {
  validateIssueKey(issueKey);

  const response = await api.asApp().requestJira(
    route`/rest/api/3/issue/${issueKey}?fields=summary,status,assignee`
  );

  if (!response.ok) {
    return jsonResponse(response.status, { error: await response.text() });
  }

  const issue = await response.json();

  return jsonResponse(200, {
    key: issue.key,
    summary: issue.fields.summary,
    status: issue.fields.status?.name,
    assignee: issue.fields.assignee?.displayName || 'Unassigned'
  });
});

// create-issue-link  ->  Body: { sourceIssue, targetIssue, linkType? }
export const createIssueLinkTrigger = webtrigger(
  async ({ sourceIssue, targetIssue, linkType }) => {
    validateIssueKey(sourceIssue);
    validateIssueKey(targetIssue);

    return jsonResponse(
      200,
      await createIssueLink(sourceIssue, targetIssue, linkType || 'Relates')
    );
  }
);

// get-ripple-analysis  ->  Body: { issueKey }
export const getRippleAnalysisTrigger = webtrigger(async ({ issueKey }) => {
  validateIssueKey(issueKey);

  const analysis = await getRippleAnalysis(issueKey);

  return analysis
    ? jsonResponse(200, analysis)
    : jsonResponse(404, { error: 'No Ripple analysis found for this issue.' });
});

// save-ripple-analysis  ->  Body: { issueKey, analysis: { riskScore, riskLevel,
//   pullRequest, affectedComponents, analysisStatus, ... } }
// Fields you send overwrite the stored ones; everything else (evidence,
// documentation, owners, ...) is kept.
export const saveRippleAnalysisTrigger = webtrigger(
  async ({ issueKey, analysis }) => {
    validateIssueKey(issueKey);

    if (!analysis || typeof analysis !== 'object') {
      throw new Error('analysis object is required.');
    }

    const existing = (await getRippleValue(issueKey)) || {};
    await saveRippleAnalysis(issueKey, { ...existing, ...analysis });

    return jsonResponse(200, { success: true, issueKey });
  }
);

// ingest-pr  ->  Body: { eventType, context, issueKey? }
// Called by the Bitbucket app with the collected pull request context.
// Finds the Jira issue key in the PR, scores the change, looks up
// documentation, stores the analysis and comments on the issue.
export const ingestPrTrigger = webtrigger(async (body) =>
  jsonResponse(200, await ingestPullRequest(body))
);


// -----------------------------------------------------------------------------
// Jira issue update event (function: issue-updated-event)
// -----------------------------------------------------------------------------

export const onIssueUpdated = async (event) => {
  if (event.selfGenerated) return;

  const issueKey = event.issue?.key;

  if (!issueKey) return;

  console.log('Ripple received Jira issue update:', issueKey);

  const response = await api.asApp().requestJira(
    route`/rest/api/3/issue/${issueKey}?fields=summary,status,assignee`
  );

  if (!response.ok) {
    console.error('Failed to retrieve updated issue:', await response.text());
    return;
  }

  const issue = await response.json();

  console.log('Updated issue information:', {
    key: issue.key,
    summary: issue.fields.summary,
    status: issue.fields.status?.name,
    assignee: issue.fields.assignee?.displayName
  });
};

// The UI resolvers (frontend actions) live in src/resolvers/index.js.

// -----------------------------------------------------------------------------
// Shared Jira helpers (used by index.js, analysis.js and rovo.js)
// mode 'app'  -> runs with the app's permissions (webtriggers, events)
// mode 'user' -> runs as the current user (Rovo actions, so permissions apply)
// -----------------------------------------------------------------------------

const client = (mode) => (mode === 'user' ? api.asUser() : api.asApp());

export const MITIGATION_ISSUE_TYPE = process.env.MITIGATION_ISSUE_TYPE || 'Task';

export const validateIssueKey = (issueKey) => {
  if (
    typeof issueKey !== 'string' ||
    !/^[A-Z][A-Z0-9_]*-\d+$/.test(issueKey)
  ) {
    throw new Error(
      'A valid Jira issue key is required (for example, BLAS-123).'
    );
  }
};

// Multi-line text -> ADF paragraphs. Empty lines become empty paragraphs,
// so Jira never receives an empty text node (which it rejects).
export const buildAdf = (text) => ({
  type: 'doc',
  version: 1,
  content: String(text ?? '')
    .split('\n')
    .map((line) => ({
      type: 'paragraph',
      content: line ? [{ type: 'text', text: line }] : []
    }))
});

const failIfNotOk = async (response, what) => {
  if (!response.ok) {
    throw new Error(`${what} failed (${response.status}): ${await response.text()}`);
  }
};

// -----------------------------------------------------------------------------
// Issues
// -----------------------------------------------------------------------------

export const getIssueDetails = async (issueKey, mode = 'app') => {
  validateIssueKey(issueKey);

  const response = await client(mode).requestJira(
    route`/rest/api/3/issue/${issueKey}?fields=summary,status,assignee,reporter,priority,labels,components,issuelinks,project`
  );

  if (response.status === 404) return null;
  await failIfNotOk(response, `Reading ${issueKey}`);

  const data = await response.json();
  const f = data.fields || {};

  const person = (user) =>
    user ? { accountId: user.accountId, displayName: user.displayName } : null;

  return {
    id: data.id,
    key: data.key,
    summary: f.summary,
    status: f.status?.name,
    priority: f.priority?.name,
    project: f.project?.key,
    labels: f.labels || [],
    components: (f.components || []).map((c) => c.name),
    assignee: person(f.assignee),
    reporter: person(f.reporter),
    links: (f.issuelinks || []).map((link) => {
      const other = link.outwardIssue || link.inwardIssue;
      return {
        type: link.type?.name,
        direction: link.outwardIssue ? 'outward' : 'inward',
        key: other?.key,
        summary: other?.fields?.summary,
        status: other?.fields?.status?.name
      };
    })
  };
};

export const searchJiraIssues = async ({
  projectKey,
  jql,
  maxResults = 20,
  mode = 'app'
} = {}) => {
  const safeMaxResults = Math.min(Math.max(Number(maxResults) || 20, 1), 100);

  let searchJql = jql;

  if (!searchJql && projectKey) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(projectKey)) {
      throw new Error('Invalid project key.');
    }
    searchJql = `project = ${projectKey} ORDER BY created DESC`;
  }

  if (!searchJql || typeof searchJql !== 'string' || searchJql.length > 2000) {
    throw new Error('Provide a valid JQL query or project key.');
  }

  const response = await client(mode).requestJira(
    route`/rest/api/3/search/jql?jql=${searchJql}&maxResults=${safeMaxResults}&fields=summary,status,assignee,issuetype,priority,updated`
  );

  await failIfNotOk(response, 'Jira JQL search');

  const data = await response.json();

  return {
    total: data.total ?? (data.issues || []).length,
    issues: (data.issues || []).map((issue) => ({
      key: issue.key,
      summary: issue.fields?.summary,
      status: issue.fields?.status?.name || 'Unknown',
      assignee: issue.fields?.assignee?.displayName || 'Unassigned',
      type: issue.fields?.issuetype?.name,
      priority: issue.fields?.priority?.name || 'Unspecified',
      updated: issue.fields?.updated
    })),
    nextPageToken: data.nextPageToken || null
  };
};

export const updateJiraIssue = async (issueKey, fields = {}) => {
  validateIssueKey(issueKey);

  const allowedFields = {};

  if (typeof fields.summary === 'string' && fields.summary.trim()) {
    allowedFields.summary = fields.summary.trim();
  }

  if (
    typeof fields.assigneeAccountId === 'string' &&
    fields.assigneeAccountId.trim()
  ) {
    allowedFields.assignee = { accountId: fields.assigneeAccountId.trim() };
  }

  if (typeof fields.priorityName === 'string' && fields.priorityName.trim()) {
    allowedFields.priority = { name: fields.priorityName.trim() };
  }

  if (typeof fields.description === 'string') {
    allowedFields.description = buildAdf(fields.description);
  }

  if (Object.keys(allowedFields).length === 0) {
    throw new Error(
      'Provide at least one supported field: summary, description, assigneeAccountId, or priorityName.'
    );
  }

  const response = await api.asApp().requestJira(
    route`/rest/api/3/issue/${issueKey}`,
    {
      method: 'PUT',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ fields: allowedFields })
    }
  );

  await failIfNotOk(response, `Updating ${issueKey}`);

  return {
    success: true,
    issueKey,
    updatedFields: Object.keys(allowedFields)
  };
};

// -----------------------------------------------------------------------------
// Comments and links
// -----------------------------------------------------------------------------

export const addIssueComment = async (issueKey, text, mode = 'app') => {
  validateIssueKey(issueKey);

  const response = await client(mode).requestJira(
    route`/rest/api/3/issue/${issueKey}/comment`,
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ body: buildAdf(text) })
    }
  );

  await failIfNotOk(response, `Commenting on ${issueKey}`);
  return { success: true, issueKey };
};

export const createIssueLink = async (
  sourceIssue,
  targetIssue,
  linkType = 'Relates',
  mode = 'app'
) => {
  const response = await client(mode).requestJira(
    route`/rest/api/3/issueLink`,
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        type: { name: linkType },
        outwardIssue: { key: sourceIssue },
        inwardIssue: { key: targetIssue }
      })
    }
  );

  await failIfNotOk(response, 'Issue linking');

  return { success: true, sourceIssue, targetIssue, linkType };
};

// -----------------------------------------------------------------------------
// Ripple analysis storage (issue property "ripple-impact")
// -----------------------------------------------------------------------------

const MAX_PROPERTY_CHARS = 30000; // Jira property limit is 32,768 bytes

export const saveRippleAnalysis = async (issueKey, analysis) => {
  const payload = {
    riskScore: analysis.riskScore,
    riskLevel: analysis.riskLevel,
    pullRequest: analysis.pullRequest,
    affectedComponents: analysis.affectedComponents,
    analysisStatus: analysis.analysisStatus,
    riskFactors: analysis.riskFactors,
    evidence: analysis.evidence,
    documentation: analysis.documentation,
    owners: analysis.owners,
    mitigationsCreated: analysis.mitigationsCreated ?? 0,
    analyzedAt: analysis.analyzedAt ?? new Date().toISOString()
  };

  // Keep the stored property under Jira's size limit.
  if (JSON.stringify(payload).length > MAX_PROPERTY_CHARS && payload.evidence) {
    payload.evidence = {
      ...payload.evidence,
      files: (payload.evidence.files || []).slice(0, 25),
      truncatedForStorage: true
    };
  }

  const response = await api.asApp().requestJira(
    route`/rest/api/3/issue/${issueKey}/properties/ripple-impact`,
    {
      method: 'PUT',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    }
  );

  await failIfNotOk(response, 'Saving Ripple analysis');

  return { success: true };
};

// Raw property response ({ key, value }), as the UI already expects.
export const getRippleAnalysis = async (issueKey, mode = 'app') => {
  const response = await client(mode).requestJira(
    route`/rest/api/3/issue/${issueKey}/properties/ripple-impact`
  );

  if (response.status === 404) return null;
  if (!response.ok) throw new Error(await response.text());

  return response.json();
};

// Just the stored analysis object, or null.
export const getRippleValue = async (issueKey, mode = 'app') =>
  (await getRippleAnalysis(issueKey, mode))?.value ?? null;

export const recordMitigation = async (issueKey) => {
  const value = await getRippleValue(issueKey);
  if (!value) return;

  await saveRippleAnalysis(issueKey, {
    ...value,
    mitigationsCreated: (value.mitigationsCreated || 0) + 1
  });
};

// -----------------------------------------------------------------------------
// Mitigation tasks
// -----------------------------------------------------------------------------

export const createMitigationIssue = async (
  parentKey,
  { summary, details, assigneeAccountId } = {},
  mode = 'app'
) => {
  validateIssueKey(parentKey);

  if (typeof summary !== 'string' || !summary.trim()) {
    throw new Error('A summary is required for the mitigation task.');
  }

  const fields = {
    project: { key: parentKey.split('-')[0] },
    summary: summary.trim().slice(0, 250),
    description: buildAdf(
      `${details || 'Mitigation task created from a Ripple impact analysis.'}\n\nRelated change: ${parentKey}`
    ),
    issuetype: { name: MITIGATION_ISSUE_TYPE },
    labels: ['ripple-mitigation']
  };

  if (assigneeAccountId) fields.assignee = { accountId: assigneeAccountId };

  const response = await client(mode).requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ fields })
  });

  await failIfNotOk(response, 'Creating mitigation task');

  const created = await response.json();

  let linked = false;
  try {
    await createIssueLink(created.key, parentKey, 'Relates', mode);
    linked = true;
  } catch (error) {
    console.warn('Mitigation task created but could not be linked:', error.message);
  }

  try {
    await recordMitigation(parentKey);
  } catch (error) {
    console.warn('Could not update mitigation count:', error.message);
  }

  return { key: created.key, linked };
};

// -----------------------------------------------------------------------------
// Confluence documentation lookup
// -----------------------------------------------------------------------------

// Optional: restrict searches to engineering spaces, e.g. "ENG,ARCH"
const configuredSpaceKeys = () =>
  (process.env.CONFLUENCE_SPACE_KEYS || '')
    .split(',')
    .map((key) => key.trim())
    .filter(Boolean);

const cqlEscape = (value) => String(value).replace(/["\\]/g, '').trim();

export const buildCql = ({ terms = [], labels = [], spaceKeys = [] } = {}) => {
  const clauses = ['type = page'];

  const cleanTerms = terms.map(cqlEscape).filter(Boolean).slice(0, 6);
  const cleanLabels = labels.map(cqlEscape).filter(Boolean).slice(0, 6);
  const cleanSpaces = spaceKeys.map(cqlEscape).filter(Boolean).slice(0, 10);

  const matches = [];

  if (cleanTerms.length) {
    matches.push(
      cleanTerms.map((t) => `title ~ "${t}" OR text ~ "${t}"`).join(' OR ')
    );
  }

  if (cleanLabels.length) {
    matches.push(`label in (${cleanLabels.map((l) => `"${l}"`).join(', ')})`);
  }

  if (!matches.length) {
    throw new Error('Provide at least one search term or label.');
  }

  clauses.push(`(${matches.join(' OR ')})`);

  if (cleanSpaces.length) {
    clauses.push(`space in (${cleanSpaces.map((s) => `"${s}"`).join(', ')})`);
  }

  return `${clauses.join(' AND ')} ORDER BY lastmodified DESC`;
};

const throwIfNotOk = async (response, what) => {
  if (!response.ok) {
    throw new Error(`${what} failed (${response.status}): ${(await response.text()).slice(0, 300)}`);
  }
};

const cleanExcerpt = (text = '') =>
  text.replace(/@@@(end)?hl@@@/g, '').replace(/\s+/g, ' ').trim().slice(0, 300);

// CQL search -> page metadata (title, id, space, url, last updated)
export const searchPages = async ({
  terms,
  labels,
  spaceKeys,
  limit = 5,
  mode = 'app'
} = {}) => {
  const cql = buildCql({
    terms,
    labels,
    spaceKeys: spaceKeys?.length ? spaceKeys : configuredSpaceKeys()
  });

  const safeLimit = Math.min(Math.max(Number(limit) || 5, 1), 25);

  const response = await client(mode).requestConfluence(
    route`/wiki/rest/api/search?cql=${cql}&limit=${safeLimit}`,
    { headers: { Accept: 'application/json' } }
  );

  await throwIfNotOk(response, 'Confluence search');

  const data = await response.json();
  const base = data._links?.base || '';

  return (data.results || []).map((result) => ({
    id: result.content?.id,
    title: result.content?.title || result.title,
    space: result.resultGlobalContainer?.title || null,
    url: result.url ? `${base}${result.url}` : null,
    lastModified: result.lastModified || null,
    excerpt: cleanExcerpt(result.excerpt)
  }));
};

export const storageToText = (storage = '') =>
  storage
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

// Page content + metadata + hierarchy
export const getPage = async (pageId, { mode = 'app', maxChars = 6000 } = {}) => {
  if (!/^\d+$/.test(String(pageId))) {
    throw new Error('pageId must be a numeric Confluence page id.');
  }

  const response = await client(mode).requestConfluence(
    route`/wiki/api/v2/pages/${pageId}?body-format=storage`,
    { headers: { Accept: 'application/json' } }
  );

  await throwIfNotOk(response, `Reading page ${pageId}`);

  const page = await response.json();
  const text = storageToText(page.body?.storage?.value);

  let ancestors = [];
  try {
    const ancestorsResponse = await client(mode).requestConfluence(
      route`/wiki/api/v2/pages/${pageId}/ancestors`,
      { headers: { Accept: 'application/json' } }
    );
    if (ancestorsResponse.ok) {
      const ancestorData = await ancestorsResponse.json();
      ancestors = (ancestorData.results || []).map((a) => ({
        id: a.id,
        title: a.title
      }));
    }
  } catch (error) {
    console.warn('Could not read page ancestors:', error.message);
  }

  const base = page._links?.base || '';

  return {
    id: page.id,
    title: page.title,
    spaceId: page.spaceId,
    parentId: page.parentId || null,
    ancestors,
    url: page._links?.webui ? `${base}${page._links.webui}` : null,
    lastUpdated: page.version?.createdAt || null,
    version: page.version?.number || null,
    content: text.slice(0, maxChars),
    contentTruncated: text.length > maxChars
  };
};

// Find documentation for a set of code components (for example "payments").
// Never throws: a missing scope or an unsupported install returns
// { available: false, reason } so callers can carry on without docs.
export const findDocumentation = async (
  components = [],
  { mode = 'app', spaceKeys, perComponent = 3 } = {}
) => {
  const names = [
    ...new Set(components.filter((c) => c && c !== 'root'))
  ].slice(0, 4);

  if (!names.length) {
    return { available: true, pages: [], note: 'No component names to search for.' };
  }

  try {
    const byId = new Map();

    for (const name of names) {
      const pages = await searchPages({
        terms: [name],
        labels: [name.toLowerCase()],
        spaceKeys,
        limit: perComponent,
        mode
      });

      for (const page of pages) {
        if (page.id && !byId.has(page.id)) {
          byId.set(page.id, { ...page, matchedComponent: name });
        }
      }
    }

    return {
      available: true,
      pages: [...byId.values()],
      searchedAt: new Date().toISOString()
    };
  } catch (error) {
    return { available: false, reason: error.message, pages: [] };
  }
};

// -----------------------------------------------------------------------------
// Ripple's impact engine. Deterministic on purpose: the risk score and its
// factors come from this code, and Rovo only explains them. The engine works
// without Rovo, Confluence or Teamwork Graph.
// -----------------------------------------------------------------------------

const SENSITIVE_RULES = [
  { id: 'security', label: 'Authentication / security code', points: 12, re: /(^|\/)(auth|security|crypto|oauth|permissions?|acl|login|session)/i },
  { id: 'payments', label: 'Payments / billing code', points: 12, re: /(payment|billing|checkout|invoice|refund|ledger)/i },
  { id: 'data', label: 'Database schema or migrations', points: 10, re: /(^|\/)(migrations?|schema|db)\/|\.sql$/i },
  { id: 'config', label: 'Configuration or deployment files', points: 8, re: /(^|\/)(\.env|config|settings)|\.ya?ml$|dockerfile|terraform|helm|bitbucket-pipelines|\.github\/workflows/i },
  { id: 'api', label: 'Public API surface', points: 8, re: /(^|\/)(api|routes?|controllers?|graphql|openapi|swagger)(\/|\.|$)/i },
  { id: 'deps', label: 'Dependency manifests', points: 4, re: /(package(-lock)?\.json|yarn\.lock|requirements\.txt|pom\.xml|go\.mod|build\.gradle)$/i }
];

const TEST_RE = /(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.[a-z]+$|_test\.[a-z]+$/i;
const DOC_RE = /\.(md|mdx|txt|rst)$|(^|\/)docs?\//i;
const PROTECTED_BRANCH_RE = /^(main|master|develop|release.*|prod.*)$/i;
const COMPONENT_ROOTS = new Set(['src', 'lib', 'app', 'apps', 'packages', 'services', 'server', 'backend', 'frontend', 'source']);

const levelFor = (score) => (score >= 60 ? 'High' : score >= 30 ? 'Medium' : 'Low');

// -----------------------------------------------------------------------------
// Evidence: compact, storable summary of what Bitbucket reported
// -----------------------------------------------------------------------------

const sum = (items, key) => items.reduce((total, item) => total + (item[key] || 0), 0);

// Merges the sections in `ctx` over previously stored evidence, so lightweight
// events (a build result, a comment) refresh their part without losing the
// file list from the last full analysis.
export const buildEvidence = (ctx = {}, previous = {}) => {
  const evidence = { ...previous };

  if (ctx.pullRequest) {
    const pr = ctx.pullRequest;
    const participants = pr.participants || [];

    evidence.pullRequest = {
      id: pr.id,
      title: pr.title,
      description: (pr.description || '').slice(0, 500),
      state: pr.state,
      sourceBranch: pr.sourceBranch,
      destinationBranch: pr.destinationBranch,
      author: pr.author,
      reviewers: (pr.reviewers || []).map((r) => r.name),
      approvals: participants.filter((p) => p.role === 'REVIEWER' && p.approved).length,
      changesRequested: participants.filter((p) => p.state === 'changes_requested').length,
      mergeCommit: pr.mergeCommit,
      url: pr.url || null,
      updatedOn: pr.updatedOn,
      workspaceId: ctx.workspaceId,
      repositoryId: ctx.repositoryId,
      repositorySlug: ctx.repositorySlug
    };
  }

  if (ctx.changedFiles?.files) {
    const files = ctx.changedFiles.files
      .map((f) => ({
        path: f.newPath || f.oldPath,
        status: f.status,
        added: f.linesAdded || 0,
        removed: f.linesRemoved || 0
      }))
      .filter((f) => f.path);

    evidence.fileTotals = {
      count: files.length,
      added: sum(files, 'added'),
      removed: sum(files, 'removed'),
      hasMore: Boolean(ctx.changedFiles.hasMore)
    };
    evidence.files = files.slice(0, 100);
  }

  if (ctx.commits?.commits) {
    evidence.commits = {
      count: ctx.commits.commits.length,
      hasMore: Boolean(ctx.commits.hasMore),
      messages: ctx.commits.commits
        .slice(0, 10)
        .map((c) => (c.message || '').split('\n')[0].slice(0, 120))
    };
  }

  if (ctx.comments?.comments) {
    evidence.comments = {
      count: ctx.comments.comments.length,
      recent: ctx.comments.comments.slice(-10).map((c) => ({
        author: c.author,
        text: (c.content || '').slice(0, 200),
        filePath: c.filePath
      }))
    };
  }

  if (ctx.pipelines?.statuses) {
    evidence.pipelinesReported = true;
    evidence.pipelines = ctx.pipelines.statuses.slice(0, 10).map((s) => ({
      key: s.key,
      name: s.name,
      state: s.state,
      url: s.url
    }));
  }

  if (ctx.diffSignals) evidence.diffSignals = ctx.diffSignals;

  return evidence;
};

// -----------------------------------------------------------------------------
// Components
// -----------------------------------------------------------------------------

export const componentOf = (path) => {
  const parts = path.split('/').filter(Boolean);
  let i = 0;
  while (i < parts.length - 1 && COMPONENT_ROOTS.has(parts[i].toLowerCase())) i++;
  return parts.length - i > 1 ? parts[i] : 'root';
};

export const summarizeComponents = (files = []) => {
  const counts = new Map();
  for (const file of files) {
    const name = componentOf(file.path);
    counts.set(name, (counts.get(name) || 0) + 1);
  }

  let ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  if (ranked.length > 1) ranked = ranked.filter(([name]) => name !== 'root');

  return ranked.slice(0, 8).map(([name, fileCount]) => ({ name, files: fileCount }));
};

// -----------------------------------------------------------------------------
// Risk score (0-100) with an itemised list of factors
// -----------------------------------------------------------------------------

export const scoreEvidence = (evidence = {}) => {
  const factors = [];
  const add = (id, label, points, detail) => {
    if (points > 0) factors.push({ id, label, points, detail });
  };

  const files = evidence.files || [];
  const totals = evidence.fileTotals || { count: files.length, added: 0, removed: 0 };
  const lines = totals.added + totals.removed;
  const pr = evidence.pullRequest || {};

  add('size', 'Size of change',
    lines >= 1000 ? 28 : lines >= 500 ? 20 : lines >= 200 ? 12 : lines >= 50 ? 5 : 0,
    `${lines} lines changed`);

  add('spread', 'Number of files touched',
    totals.count >= 20 ? 10 : totals.count >= 8 ? 6 : totals.count >= 3 ? 2 : 0,
    `${totals.count} files changed`);

  for (const rule of SENSITIVE_RULES) {
    const matches = files.filter((f) => rule.re.test(f.path));
    if (matches.length) {
      add(rule.id, rule.label, rule.points, `${matches.length} file(s), for example ${matches[0].path}`);
    }
  }

  const sourceFiles = files.filter((f) => !TEST_RE.test(f.path) && !DOC_RE.test(f.path));
  const testFiles = files.filter((f) => TEST_RE.test(f.path));
  if (sourceFiles.length > 0 && testFiles.length === 0) {
    add('no-tests', 'Source changed without test changes', 10,
      `${sourceFiles.length} source file(s), 0 test files`);
  }

  const statuses = evidence.pipelines || [];
  const failed = statuses.filter((s) => s.state === 'FAILED' || s.state === 'STOPPED');
  const running = statuses.filter((s) => s.state === 'INPROGRESS');
  if (failed.length) {
    add('ci-failed', 'Failed build or pipeline', 20, failed.map((s) => s.name || s.key).join(', '));
  } else if (running.length) {
    add('ci-running', 'Build still running', 3, `${running.length} check(s) in progress`);
  } else if (!evidence.pipelinesReported) {
    add('ci-missing', 'No build results reported', 5, 'No pipeline or build status found for this change');
  }

  if (pr.state === 'OPEN') {
    if (pr.changesRequested > 0) {
      add('changes-requested', 'Reviewer requested changes', 10, `${pr.changesRequested} reviewer(s)`);
    }
    if (!pr.approvals) {
      add('no-approvals', 'No approvals yet', 8, `${(pr.reviewers || []).length} reviewer(s) assigned`);
    }
  }

  if (PROTECTED_BRANCH_RE.test(pr.destinationBranch || '')) {
    add('protected-branch', 'Targets a main or release branch', 5, pr.destinationBranch);
  }

  const signals = evidence.diffSignals || {};
  add('exports', 'Exported symbols removed or changed', Math.min(12, (signals.removedExports || 0) * 4),
    `${signals.removedExports || 0} possible signature change(s) in the diff`);
  add('schema', 'Schema statements in the diff', signals.schemaChanges ? 10 : 0,
    `${signals.schemaChanges || 0} schema statement(s)`);

  const riskScore = Math.min(100, factors.reduce((total, f) => total + f.points, 0));
  const components = summarizeComponents(files);

  return {
    riskScore,
    riskLevel: levelFor(riskScore),
    riskFactors: factors.sort((a, b) => b.points - a.points),
    affectedComponents: components.map((c) => c.name),
    componentDetails: components
  };
};

// -----------------------------------------------------------------------------
// Ingestion: Bitbucket app -> this app (via the ingest-pr webtrigger)
// -----------------------------------------------------------------------------

export const extractIssueKeys = (...texts) => {
  const found = new Set();
  for (const text of texts) {
    for (const match of String(text || '').matchAll(/\b[A-Z][A-Z0-9_]+-\d+\b/g)) {
      found.add(match[0]);
    }
  }
  return [...found];
};

const buildComment = (issueKey, analysis, evidence) => {
  const pr = evidence.pullRequest || {};
  const lines = [
    `Ripple impact analysis: ${analysis.riskLevel} risk (${analysis.riskScore}/100)`,
    `Pull request #${pr.id}: ${pr.title || ''}${pr.url ? ` (${pr.url})` : ''}`,
    ''
  ];

  if (analysis.riskFactors.length) {
    lines.push('Main risk factors:');
    for (const f of analysis.riskFactors.slice(0, 5)) {
      lines.push(`- ${f.label} (+${f.points}): ${f.detail}`);
    }
    lines.push('');
  }

  if (analysis.affectedComponents.length) {
    lines.push(`Affected components: ${analysis.affectedComponents.join(', ')}`);
  }

  const pages = analysis.documentation?.pages || [];
  if (pages.length) {
    lines.push('Related documentation:');
    for (const page of pages.slice(0, 3)) {
      lines.push(`- ${page.title}${page.url ? ` (${page.url})` : ''}`);
    }
  }

  return lines.join('\n');
};

const processIssue = async (issueKey, { context, eventType }) => {
  const issue = await getIssueDetails(issueKey);
  if (!issue) {
    return { issueKey, status: 'skipped', reason: 'Issue not found in this Jira site.' };
  }

  const previous = await getRippleValue(issueKey);
  const evidence = buildEvidence(context, previous?.evidence);

  if (!evidence.pullRequest) {
    return { issueKey, status: 'skipped', reason: 'No pull request data available yet.' };
  }

  const risk = scoreEvidence(evidence);

  // Documentation is looked up when file data arrives (full PR events), not on
  // every build or comment event.
  let documentation = previous?.documentation;
  if (!documentation || context.changedFiles) {
    const found = await findDocumentation(risk.affectedComponents, { mode: 'app' });
    documentation = found.available || !previous?.documentation ? found : previous.documentation;
  }

  const pr = evidence.pullRequest;

  const analysis = {
    riskScore: risk.riskScore,
    riskLevel: risk.riskLevel,
    riskFactors: risk.riskFactors,
    affectedComponents: risk.affectedComponents,
    pullRequest: { id: pr.id, title: pr.title, url: pr.url, state: pr.state },
    analysisStatus: 'complete',
    evidence,
    documentation,
    owners: {
      assignee: issue.assignee?.displayName ?? null,
      reporter: issue.reporter?.displayName ?? null,
      prAuthor: pr.author ?? null,
      reviewers: pr.reviewers || []
    },
    mitigationsCreated: previous?.mitigationsCreated ?? 0
  };

  await saveRippleAnalysis(issueKey, analysis);

  // Comment on the first analysis, and whenever the risk level changes, so the
  // issue isn't flooded with one comment per build or review event.
  const shouldComment = !previous || previous.riskLevel !== risk.riskLevel;
  if (shouldComment) {
    try {
      await addIssueComment(issueKey, buildComment(issueKey, analysis, evidence));
    } catch (error) {
      console.warn(`Could not comment on ${issueKey}:`, error.message);
    }
  }

  return {
    issueKey,
    status: 'analyzed',
    eventType,
    riskScore: risk.riskScore,
    riskLevel: risk.riskLevel,
    commented: shouldComment,
    documentationAvailable: documentation?.available ?? false
  };
};

export const ingestPullRequest = async ({ eventType, context, issueKey } = {}) => {
  if (!context || typeof context !== 'object') {
    throw new Error('context object is required.');
  }

  let keys;
  if (issueKey) {
    validateIssueKey(issueKey);
    keys = [issueKey];
  } else {
    const pr = context.pullRequest || {};
    keys = extractIssueKeys(pr.title, pr.sourceBranch, pr.description).slice(0, 3);
  }

  if (!keys.length) {
    return {
      status: 'skipped',
      reason: 'No Jira issue key found in the PR title, source branch or description.'
    };
  }

  const results = [];
  for (const key of keys) {
    try {
      results.push(await processIssue(key, { context, eventType }));
    } catch (error) {
      console.error(`Ripple analysis failed for ${key}:`, error);
      results.push({ issueKey: key, status: 'failed', reason: error.message });
    }
  }
  return { status: 'processed', results };
};


// Re-runs only the Confluence lookup for an issue's stored components.
export const refreshDocumentation = async (issueKey) => {
  validateIssueKey(issueKey);

  const previous = await getRippleValue(issueKey);
  if (!previous) {
    throw new Error(`No Ripple analysis stored for ${issueKey} yet.`);
  }

  const documentation = await findDocumentation(previous.affectedComponents || [], {
    mode: 'app'
  });

  if (documentation.available) {
    await saveRippleAnalysis(issueKey, { ...previous, documentation });
  }

  return { issueKey, documentation };
};

const rovoIssueKey = (payload) => {
  const key = String(payload?.issueKey || payload?.context?.jira?.issueKey || '')
    .trim()
    .toUpperCase();
  validateIssueKey(key);
  return key;
};

// Return errors to the agent as data instead of crashing the action.
const rovoSafe = (label, fn) => async (payload) => {
  try {
    return await fn(payload ?? {});
  } catch (error) {
    console.error(`${label}:`, error);
    return { error: error?.message || String(error) };
  }
};

export const rovoGetImpactEvidence = rovoSafe('get-impact-evidence', async (payload) => {
  const issueKey = rovoIssueKey(payload);
  const analysis = await getRippleValue(issueKey, ROVO_MODE);

  if (!analysis) {
    return {
      issueKey,
      found: false,
      message: `No Ripple analysis exists for ${issueKey}.`
    };
  }

  const evidence = analysis.evidence || {};
  const pr = evidence.pullRequest || {};

  return {
    issueKey,
    found: true,
    // Computed by Ripple. The agent must report these as-is.
    riskScore: analysis.riskScore,
    riskLevel: analysis.riskLevel,
    riskFactors: analysis.riskFactors || [],
    affectedComponents: analysis.affectedComponents || [],
    analysisStatus: analysis.analysisStatus,
    analyzedAt: analysis.analyzedAt,
    mitigationsCreated: analysis.mitigationsCreated ?? 0,
    pullRequest: analysis.pullRequest,
    review: {
      state: pr.state,
      reviewers: pr.reviewers || [],
      approvals: pr.approvals ?? 0,
      changesRequested: pr.changesRequested ?? 0,
      sourceBranch: pr.sourceBranch,
      destinationBranch: pr.destinationBranch
    },
    changedFiles: {
      totals: evidence.fileTotals || null,
      files: (evidence.files || []).slice(0, 40)
    },
    commits: evidence.commits || null,
    pipelines: evidence.pipelines || [],
    pipelinesReported: Boolean(evidence.pipelinesReported),
    owners: analysis.owners || {},
    documentation: {
      available: analysis.documentation?.available ?? false,
      reason: analysis.documentation?.reason,
      pages: (analysis.documentation?.pages || []).slice(0, 8)
    },
    note: 'Only file-level changes and diff signals are stored, not full code diffs.'
  };
});

export const rovoSearchConfluenceDocs = rovoSafe('search-confluence-docs', async (payload) => {
  const query = String(payload.query || '').trim();
  if (!query) throw new Error('A search query is required.');

  const pages = await searchPages({
    terms: [query],
    spaceKeys: payload.spaceKey ? [String(payload.spaceKey).trim()] : [],
    limit: 10,
    mode: ROVO_MODE
  });

  return { query, count: pages.length, pages };
});

export const rovoGetConfluencePage = rovoSafe('get-confluence-page', async (payload) =>
  getPage(String(payload.pageId || '').trim(), { mode: ROVO_MODE })
);

export const rovoSearchJiraIssues = rovoSafe('search-jira-issues', async (payload) =>
  searchJiraIssues({
    jql: payload.jql,
    projectKey: payload.projectKey,
    maxResults: 20,
    mode: ROVO_MODE
  })
);

// Jira data only. Teamwork Graph is not queried, and the response says so.
export const rovoGetIssueRelationships = rovoSafe('get-issue-relationships', async (payload) => {
  const issueKey = rovoIssueKey(payload);

  const issue = await getIssueDetails(issueKey, ROVO_MODE);
  if (!issue) throw new Error(`${issueKey} was not found or you cannot view it.`);

  const analysis = await getRippleValue(issueKey, ROVO_MODE);

  return {
    issueKey,
    source: 'jira',
    teamworkGraph: 'unavailable - only Jira data was used',
    summary: issue.summary,
    status: issue.status,
    assignee: issue.assignee,
    reporter: issue.reporter,
    components: issue.components,
    labels: issue.labels,
    linkedIssues: issue.links,
    pullRequestOwners: analysis?.owners || null
  };
});

export const rovoCreateMitigationTask = rovoSafe('create-mitigation-task', async (payload) => {
  const issueKey = rovoIssueKey(payload);

  const created = await createMitigationIssue(
    issueKey,
    {
      summary: payload.summary,
      details: payload.details,
      assigneeAccountId: payload.assigneeAccountId
    },
    ROVO_MODE
  );

  return { created: created.key, relatedTo: issueKey, linked: created.linked };
});

const LEVEL_ORDER = { Low: 1, Medium: 2, High: 3 };

// Runs promises in small batches so we don't hammer Jira.
const inBatches = async (items, size, fn) => {
  const out = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  }
  return out;
};

export const listProjectRisk = async ({
  projectKey,
  jql,
  minLevel,
  limit = 20,
  mode = 'app'
} = {}) => {
  const found = await searchJiraIssues({ projectKey, jql, maxResults: 50, mode });

  const rows = await inBatches(found.issues, 10, async (issue) => {
    const value = await getRippleValue(issue.key, mode).catch(() => null);
    return {
      key: issue.key,
      summary: issue.summary,
      status: issue.status,
      assignee: issue.assignee,
      riskScore: value?.riskScore ?? null,
      riskLevel: value?.riskLevel ?? null,
      topFactors: (value?.riskFactors || []).slice(0, 3).map((f) => f.label),
      factorIds: (value?.riskFactors || []).map((f) => f.id),
      pullRequest: value?.pullRequest || null,
      mitigationsCreated: value?.mitigationsCreated ?? 0
    };
  });

  const analyzed = rows.filter((r) => r.riskScore !== null);
  const min = LEVEL_ORDER[minLevel] || 0;

  return {
    searched: found.issues.length,
    analyzed: analyzed.length,
    notAnalyzed: found.issues.length - analyzed.length,
    counts: {
      high: analyzed.filter((r) => r.riskLevel === 'High').length,
      medium: analyzed.filter((r) => r.riskLevel === 'Medium').length,
      low: analyzed.filter((r) => r.riskLevel === 'Low').length
    },
    issues: analyzed
      .filter((r) => (LEVEL_ORDER[r.riskLevel] || 0) >= min)
      .sort((a, b) => b.riskScore - a.riskScore)
      .slice(0, Math.min(Math.max(Number(limit) || 20, 1), 50))
  };
};

export const rovoListRiskiestWork = rovoSafe('list-riskiest-work', async (payload) => {
  const result = await listProjectRisk({
    projectKey: payload.projectKey,
    jql: payload.jql,
    minLevel: payload.minLevel,
    limit: payload.limit || 10,
    mode: ROVO_MODE
  });
  return { ...result, note: 'Scores are stored Ripple results. Work items without an analysis are not ranked.' };
});

// Facts for a go/no-go conversation. It does not decide, and it does not change any score.
export const rovoReleaseReadiness = rovoSafe('release-readiness', async (payload) => {
  const r = await listProjectRisk({
    projectKey: payload.projectKey,
    jql: payload.jql,
    limit: 50,
    mode: ROVO_MODE
  });

  const withFactor = (id) =>
    r.issues.filter((i) => i.factorIds.includes(id)).map((i) => i.key);

  return {
    analyzed: r.analyzed,
    notAnalyzed: r.notAnalyzed,
    counts: r.counts,
    blockers: {
      failedPipelines: withFactor('ci-failed'),
      changesRequested: withFactor('changes-requested'),
      noApprovals: withFactor('no-approvals'),
      sourceWithoutTests: withFactor('no-tests'),
      highRiskWithoutMitigation: r.issues
        .filter((i) => i.riskLevel === 'High' && i.mitigationsCreated === 0)
        .map((i) => i.key)
    }
  };
});
// -----------------------------------------------------------------------------
// PR cause analysis
// -----------------------------------------------------------------------------

const STOP_WORDS = new Set([
  'that', 'this', 'with', 'from', 'have', 'when', 'should', 'after', 'before',
  'into', 'error', 'issue', 'update', 'updated', 'added', 'test', 'tests',
  'code', 'change', 'changes', 'then', 'also', 'been', 'does', 'cannot',
  'unable', 'working', 'works', 'broken', 'fixes', 'fixed', 'user', 'users'
]);

const keywordSet = (text) =>
  new Set(
    (String(text || '').toLowerCase().match(/[a-z][a-z0-9_]{3,}/g) || []).filter(
      (w) => !STOP_WORDS.has(w)
    )
  );

const adfToText = (node) => {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';
  const inner = (node.content || []).map(adfToText).join('');
  return ['paragraph', 'heading', 'listItem', 'codeBlock'].includes(node.type)
    ? `${inner}\n`
    : inner;
};

const DAY_MS = 86400000;

const getReportedIssue = async (issueKey, mode) => {
  validateIssueKey(issueKey);

  const response = await client(mode).requestJira(
    route`/rest/api/3/issue/${issueKey}?fields=summary,description,environment,created,issuetype,priority,status,components,labels,project,issuelinks`
  );

  if (response.status === 404) return null;
  await failIfNotOk(response, `Reading ${issueKey}`);

  const data = await response.json();
  const f = data.fields || {};

  return {
    key: data.key,
    summary: f.summary || '',
    description: adfToText(f.description).trim().slice(0, 3000),
    environment: adfToText(f.environment).trim().slice(0, 500),
    type: f.issuetype?.name,
    priority: f.priority?.name,
    status: f.status?.name,
    created: f.created,
    project: f.project?.key,
    components: (f.components || []).map((c) => c.name),
    labels: f.labels || [],
    linkedKeys: (f.issuelinks || [])
      .map((l) => (l.outwardIssue || l.inwardIssue)?.key)
      .filter(Boolean)
  };
};

// Deterministic match signals between a reported issue and one stored analysis.
const scoreSuspect = (reported, candidateKey, analysis, createdMs) => {
  const evidence = analysis.evidence || {};
  const pr = evidence.pullRequest || {};
  const files = evidence.files || [];

  const text = `${reported.summary}\n${reported.description}\n${reported.environment}`;
  const textLower = text.toLowerCase();
  const textWords = keywordSet(text);
  const issueComponents = reported.components.map((c) => c.toLowerCase());

  const fileMentions = files
    .filter((f) => {
      const path = (f.path || '').toLowerCase();
      const base = path.split('/').pop();
      return (
        path &&
        (textLower.includes(path) || (base.length >= 6 && textLower.includes(base)))
      );
    })
    .map((f) => f.path)
    .slice(0, 5);

  const componentMatches = (analysis.affectedComponents || []).filter((c) => {
    const name = String(c).toLowerCase();
    return name.length >= 3 && (textWords.has(name) || issueComponents.includes(name));
  });

  const prWords = keywordSet(
    [pr.title, ...(evidence.commits?.messages || [])].join(' ')
  );
  const sharedKeywords = [...prWords].filter((w) => textWords.has(w)).slice(0, 6);

  const mergedMs = Date.parse(pr.updatedOn);
  const daysBefore = (createdMs - mergedMs) / DAY_MS;

  const linkedAlready = reported.linkedKeys.includes(candidateKey);

  let matchScore = 0;
  if (fileMentions.length) matchScore += Math.min(40, 25 + (fileMentions.length - 1) * 5);
  if (componentMatches.length) matchScore += 20;
  matchScore += Math.min(20, sharedKeywords.length * 5);
  matchScore += daysBefore <= 3 ? 15 : daysBefore <= 7 ? 10 : daysBefore <= 14 ? 5 : 0;
  if (linkedAlready) matchScore += 20;
  if (analysis.riskLevel === 'High') matchScore += 5;
  matchScore = Math.min(100, matchScore);

  return {
    issueKey: candidateKey,
    pullRequest: { id: pr.id, title: pr.title, url: pr.url, state: pr.state },
    mergedApprox: pr.updatedOn,
    daysBeforeIssue: Math.round(daysBefore * 10) / 10,
    matchScore,
    signals: {
      fileMentions,
      componentMatches,
      sharedKeywords,
      alreadyLinked: linkedAlready,
      riskLevel: analysis.riskLevel,
      topRiskFactors: (analysis.riskFactors || []).slice(0, 3).map((f) => f.label)
    }
  };
};

export const rovoFindPrSuspects = rovoSafe('find-pr-suspects', async (payload) => {
  const issueKey = rovoIssueKey(payload);
  const windowDays = Math.min(Math.max(Number(payload.windowDays) || 30, 1), 180);

  const reported = await getReportedIssue(issueKey, ROVO_MODE);
  if (!reported) throw new Error(`${issueKey} was not found or you cannot view it.`);

  const createdMs = Date.parse(reported.created);

  const jql =
    typeof payload.jql === 'string' && payload.jql.trim()
      ? payload.jql
      : `project = ${reported.project} AND key != ${issueKey} ORDER BY updated DESC`;

  const found = await searchJiraIssues({ jql, maxResults: 50, mode: ROVO_MODE });

  const rows = await inBatches(found.issues, 10, async (issue) => ({
    key: issue.key,
    analysis: await getRippleValue(issue.key, ROVO_MODE).catch(() => null)
  }));

  const withPr = rows.filter((r) => r.analysis?.evidence?.pullRequest);

  let notMerged = 0;
  let mergedAfterIssue = 0;
  let outsideWindow = 0;
  const candidates = [];

  for (const { key, analysis } of withPr) {
    const pr = analysis.evidence.pullRequest;
    const mergedMs = Date.parse(pr.updatedOn);

    if (pr.state !== 'MERGED') {
      notMerged++;
    } else if (!Number.isFinite(mergedMs) || mergedMs > createdMs) {
      mergedAfterIssue++;
    } else if (createdMs - mergedMs > windowDays * DAY_MS) {
      outsideWindow++;
    } else {
      candidates.push(scoreSuspect(reported, key, analysis, createdMs));
    }
  }

  candidates.sort((a, b) => b.matchScore - a.matchScore);

  return {
    issueKey,
    reportedIssue: {
      summary: reported.summary,
      description: reported.description,
      environment: reported.environment,
      type: reported.type,
      priority: reported.priority,
      status: reported.status,
      created: reported.created,
      components: reported.components,
      labels: reported.labels
    },
    windowDays,
    suspects: candidates.slice(0, 5),
    coverage: {
      workItemsSearched: found.issues.length,
      withStoredPullRequest: withPr.length,
      mergedBeforeIssueInWindow: candidates.length,
      excluded: { notMerged, mergedAfterIssue, outsideWindow }
    },
    note:
      'Only pull requests already sent to Ripple and tied to a Jira key are searched, ' +
      'and the 50 most recently updated work items are checked. matchScore is a heuristic, not a probability. ' +
      'Merge time is approximated from the pull request update time. No result does not prove no pull request is responsible.'
  };
});

export const rovoAssessPrFollowUp = rovoSafe('assess-pr-follow-up', async (payload) => {
  const issueKey = rovoIssueKey(payload);

  const analysis = await getRippleValue(issueKey, ROVO_MODE);
  if (!analysis) {
    return { issueKey, found: false, message: `No Ripple analysis exists for ${issueKey}.` };
  }

  const pr = analysis.evidence?.pullRequest || {};
  const factorIds = new Set((analysis.riskFactors || []).map((f) => f.id));
  const signals = [];

  if (factorIds.has('ci-failed')) signals.push('Failed build or pipeline');
  if (factorIds.has('changes-requested')) signals.push('Reviewer requested changes');
  if (pr.state === 'MERGED' && !pr.approvals) signals.push('Merged without a recorded approval');
  if (factorIds.has('no-tests')) signals.push('Source changed without test changes');
  if (factorIds.has('exports')) signals.push('Exported symbols removed or changed');
  if (factorIds.has('schema')) signals.push('Schema statements in the diff');
  if (analysis.riskLevel === 'High' && !analysis.mitigationsCreated) {
    signals.push('High risk with no mitigation task');
  }

  const issue = await getIssueDetails(issueKey, ROVO_MODE);

  return {
    issueKey,
    found: true,
    pullRequest: analysis.pullRequest,
    riskScore: analysis.riskScore,
    riskLevel: analysis.riskLevel,
    followUpSignals: signals,
    followUpSuggested: signals.length > 0,
    mitigationsCreated: analysis.mitigationsCreated ?? 0,
    linkedIssues: issue?.links || [],
    note: 'Signals come from stored file-level evidence and diff signals, not from reading the code.'
  };
});

const VERDICTS = {
  likely: 'Likely related',
  possible: 'Possibly related',
  unlikely: 'Unlikely related',
  none: 'No pull request relationship found'
};

export const rovoRecordCauseAssessment = rovoSafe('record-cause-assessment', async (payload) => {
  const issueKey = rovoIssueKey(payload);

  const verdictKey = String(payload.verdict || '').trim().toLowerCase();
  if (!VERDICTS[verdictKey]) {
    throw new Error('verdict must be one of: likely, possible, unlikely, none.');
  }

  const rationale = String(payload.rationale || '').trim();
  if (!rationale) throw new Error('A rationale is required.');

  const causeKey = payload.causeIssueKey
    ? String(payload.causeIssueKey).trim().toUpperCase()
    : null;

  if (causeKey) validateIssueKey(causeKey);
  if (verdictKey !== 'none' && !causeKey) {
    throw new Error('causeIssueKey is required unless the verdict is none.');
  }

  let linked = false;
  if (causeKey && verdictKey !== 'unlikely') {
    try {
      await createIssueLink(issueKey, causeKey, 'Relates', ROVO_MODE);
      linked = true;
    } catch (error) {
      console.warn('Could not link issues:', error.message);
    }
  }

  const lines = [
    `Ripple AI-assisted assessment: ${VERDICTS[verdictKey]}`,
    causeKey ? `Candidate work item: ${causeKey}` : 'No candidate pull request identified.',
    '',
    rationale,
    '',
    'This is an assessment from stored evidence, not a confirmed root cause.'
  ];

  await addIssueComment(issueKey, lines.join('\n'), ROVO_MODE);

  return { issueKey, verdict: VERDICTS[verdictKey], causeIssueKey: causeKey, linked, commented: true };
});

// =============================================================================
// PR link checking (Rovo agent: PR Link Checker) and the get-pr webtrigger
// =============================================================================

const PR_ISSUE_TYPE = process.env.PR_ISSUE_TYPE || 'Task';

const pullRequestOf = (analysis) => {
  const pr = analysis?.evidence?.pullRequest || analysis?.pullRequest;
  if (!pr?.id && !pr?.url) return null;
  return {
    id: pr.id ?? null,
    title: pr.title ?? null,
    state: pr.state ?? null,
    url: pr.url ?? null,
    sourceBranch: pr.sourceBranch ?? null,
    destinationBranch: pr.destinationBranch ?? null
  };
};

// get-pr  ->  Body: { issueKey }  (function: get-pr)
export const getPrTrigger = webtrigger(async ({ issueKey }) => {
  validateIssueKey(issueKey);

  const analysis = await getRippleValue(issueKey);
  const pullRequest = pullRequestOf(analysis);

  return pullRequest
    ? jsonResponse(200, { issueKey, linked: true, pullRequest })
    : jsonResponse(404, { issueKey, linked: false, error: 'No pull request is recorded for this work item.' });
});

// "Linked" only means Ripple holds a pull request for the work item.
export const rovoCheckPrLink = rovoSafe('check-pr-link', async (payload) => {
  const issueKey = rovoIssueKey(payload);

  const issue = await getIssueDetails(issueKey, ROVO_MODE);
  if (!issue) throw new Error(`${issueKey} was not found or you cannot view it.`);

  const analysis = await getRippleValue(issueKey, ROVO_MODE);
  const pullRequest = pullRequestOf(analysis);

  return {
    issueKey,
    linked: Boolean(pullRequest),
    pullRequest,
    source: pullRequest ? 'Ripple stored analysis (issue property ripple-impact)' : null,
    note: pullRequest
      ? 'The link comes from data sent to Ripple by the Bitbucket integration.'
      : 'No link was found in the data Ripple holds. A pull request may exist that has not been sent to Ripple yet.'
  };
});

export const rovoCheckPrReference = rovoSafe('check-pr-reference', async (payload) => {
  const keys = extractIssueKeys(payload.title, payload.sourceBranch, payload.description).slice(0, 5);

  const checked = [];
  for (const key of keys) {
    const issue = await getIssueDetails(key, ROVO_MODE).catch(() => null);
    checked.push({ key, exists: Boolean(issue), summary: issue?.summary ?? null, status: issue?.status ?? null });
  }

  const valid = checked.filter((c) => c.exists);

  return {
    keysFound: keys,
    validKeys: valid.map((c) => c.key),
    invalidKeys: checked.filter((c) => !c.exists).map((c) => c.key),
    workItems: valid,
    canCreateIssue: valid.length === 0,
    reason: valid.length
      ? 'At least one valid work item key was found, so a new work item is not needed.'
      : keys.length
        ? 'Keys were found but none exist or are visible to you.'
        : 'No Jira work item key was found in the title, branch or description.'
  };
});

export const rovoListUnlinkedWork = rovoSafe('list-unlinked-work', async (payload) => {
  const found = await searchJiraIssues({
    projectKey: payload.projectKey,
    jql: payload.jql,
    maxResults: 50,
    mode: ROVO_MODE
  });

  const rows = await inBatches(found.issues, 10, async (issue) => ({
    issue,
    analysis: await getRippleValue(issue.key, ROVO_MODE).catch(() => null)
  }));

  const unlinked = rows.filter((r) => !pullRequestOf(r.analysis)).map((r) => r.issue);

  return {
    checked: found.issues.length,
    unlinkedCount: unlinked.length,
    unlinked: unlinked.slice(0, 30),
    note: 'These work items have no pull request recorded in Ripple. Only the 50 most recent matches were checked.'
  };
});

export const rovoCreateIssueFromPr = rovoSafe('create-issue-from-pr', async (payload) => {
  const projectKey = String(payload.projectKey || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]*$/.test(projectKey)) throw new Error('A valid Jira project key is required.');

  const summary = String(payload.summary || '').trim();
  if (!summary) throw new Error('A summary is required.');

  const pullRequestId = payload.pullRequestId ? String(payload.pullRequestId).trim() : null;
  const pullRequestUrl = payload.pullRequestUrl ? String(payload.pullRequestUrl).trim() : null;

  const details = [
    payload.details ? String(payload.details) : 'Work item created from a pull request that had none.',
    pullRequestId ? `Pull request: #${pullRequestId}` : '',
    pullRequestUrl ? `Link: ${pullRequestUrl}` : ''
  ].filter(Boolean).join('\n');

  const response = await client(ROVO_MODE).requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fields: {
        project: { key: projectKey },
        summary: summary.slice(0, 250),
        description: buildAdf(details),
        issuetype: { name: PR_ISSUE_TYPE },
        labels: ['ripple-from-pr']
      }
    })
  });
  await failIfNotOk(response, 'Creating work item from pull request');

  const created = await response.json();

  // Record the link so the PR Link Checker reports this work item as linked.
  let linkRecorded = true;
  try {
    await saveRippleAnalysis(created.key, {
      analysisStatus: 'linked',
      pullRequest: { id: pullRequestId, title: summary, url: pullRequestUrl, state: 'OPEN' }
    });
  } catch (error) {
    linkRecorded = false;
    console.warn('Work item created but the pull request link was not recorded:', error.message);
  }

  return { created: created.key, projectKey, pullRequestId, pullRequestUrl, linkRecorded };
});

// =============================================================================
// Storage helpers (issue properties and Forge KVS)
// =============================================================================
// Shared storage helpers: Jira issue properties (per issue) and Forge KVS (per app).

export const DETAIL_PROPERTY = 'ripple-impact-detail';
export const REPORT_PROPERTY = 'ripple-report';
export const ROVO_INPUT_PROPERTY = 'ripple-rovo-input';

const MAX_CHARS = 30000; // Jira property limit is 32,768 bytes

// Forge KVS keys may only contain letters, digits and : . _ - # and spaces.
// Bitbucket delivery ids contain braces and repository paths contain "/",
// so every key is cleaned before it is used.
const kvKey = (key) => String(key).replace(/[^a-zA-Z0-9:._\-# ]/g, '_').slice(0, 480);
export const kvGet = (key) => kvs.get(kvKey(key));
export const kvSet = (key, value) => kvs.set(kvKey(key), value);

export const getIssueProperty = async (issueKey, key) => {
  const response = await api.asApp().requestJira(
    route`/rest/api/3/issue/${issueKey}/properties/${key}`
  );
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Reading ${key} on ${issueKey} failed (${response.status})`);
  return (await response.json()).value ?? null;
};

export const putIssueProperty = async (issueKey, key, value) => {
  const body = JSON.stringify(value);
  if (body.length > MAX_CHARS) {
    throw new Error(`Property ${key} is too large (${body.length} characters).`);
  }
  const response = await api.asApp().requestJira(
    route`/rest/api/3/issue/${issueKey}/properties/${key}`,
    {
      method: 'PUT',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body
    }
  );
  if (!response.ok) {
    throw new Error(`Saving ${key} on ${issueKey} failed (${response.status}): ${await response.text()}`);
  }
};

// Halves every long array until the value fits in an issue property.
export const fitToLimit = (value, limit = MAX_CHARS) => {
  let current = value;
  for (let i = 0; i < 6 && JSON.stringify(current).length > limit; i++) {
    current = JSON.parse(
      JSON.stringify(current, (_k, v) =>
        Array.isArray(v) && v.length > 5 ? v.slice(0, Math.ceil(v.length / 2)) : v
      )
    );
  }
  return current;
};

// =============================================================================
// Component map config
// =============================================================================
// Component map used for ownership, dependencies, workflows and consumers.
//
// forge variables set RIPPLE_COMPONENT_MAP '{"payments":{"paths":["src/payments"],
//   "owners":["Payments Team"],"service":"payments-service",
//   "dependsOn":["ledger"],"workflows":["Checkout"],"consumers":["mobile-app"]}}'
//
// "dependsOn" lists what a component depends on. Ripple reverses it to find
// the components that depend on a changed one.
export const loadComponentMap = () => {
  try {
    const raw = process.env.RIPPLE_COMPONENT_MAP;
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (error) {
    console.warn('RIPPLE_COMPONENT_MAP is not valid JSON:', error.message);
    return {};
  }
};

// =============================================================================
// Phase 2: Bitbucket API collection (steps 18-24)
// =============================================================================
// Phase 2 (steps 18-24): collect pull request data from the Bitbucket Cloud API.
// Needs: forge variables set --encrypt BITBUCKET_TOKEN <repository/workspace access token>
// with scopes: pullrequest, repository, pipeline (read).

const BB_BASE = 'https://api.bitbucket.org/2.0';
const MAX_DIFF_CHARS = 400000;

const bbRequest = async (path, { text = false } = {}) => {
  const token = process.env.BITBUCKET_TOKEN;
  if (!token) throw new Error('BITBUCKET_TOKEN is not set.');

  const url = path.startsWith('http') ? path : `${BB_BASE}${path}`;
  // Pagination links come from the API response; never send the token elsewhere.
  if (new URL(url).hostname !== 'api.bitbucket.org') {
    throw new Error('Refusing to call a host other than api.bitbucket.org.');
  }

  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: text ? 'text/plain' : 'application/json' }
  });
  if (!response.ok) {
    throw new Error(`Bitbucket request failed (${response.status}) for ${path.slice(0, 120)}`);
  }
  return text ? response.text() : response.json();
};

const bbPaged = async (path, maxPages = 2) => {
  const values = [];
  let next = path;
  let hasMore = false;
  for (let page = 0; next; page++) {
    if (page >= maxPages) {
      hasMore = true;
      break;
    }
    const data = await bbRequest(next);
    values.push(...(data.values || []));
    next = data.next || null;
  }
  return { values, hasMore };
};

const latestStatusPerKey = (statuses) => {
  const byKey = new Map();
  for (const s of statuses) {
    const existing = byKey.get(s.key);
    if (!existing || (s.updated_on || '') > (existing.updated_on || '')) byKey.set(s.key, s);
  }
  return [...byKey.values()];
};

// Steps 18-24. Returns the context shape that buildEvidence() in index.js expects,
// plus the raw diff (used for analysis, never stored).
export const getPullRequestContext = async ({ workspace, repoSlug, prId, repositoryId }) => {
  const base = `/repositories/${workspace}/${repoSlug}/pullrequests/${prId}`;
  const pr = await bbRequest(base); // 18. complete PR metadata (includes 19. branches)

  const names = ['commits', 'changedFiles', 'comments', 'pipelines', 'diff'];
  const settled = await Promise.allSettled([
    bbPaged(`${base}/commits?pagelen=50`, 2), // 20
    bbPaged(`${base}/diffstat?pagelen=100`, 3), // 21
    bbPaged(`${base}/comments?pagelen=50`, 2), // 23
    bbPaged(`${base}/statuses?pagelen=50`, 1), // 24
    bbRequest(`${base}/diff`, { text: true }) // 22
  ]);

  const gaps = [];
  const got = {};
  settled.forEach((result, i) => {
    if (result.status === 'fulfilled') got[names[i]] = result.value;
    else gaps.push(`${names[i]}: ${result.reason?.message || 'failed'}`);
  });

  const context = {
    workspaceId: workspace,
    repositoryId: repositoryId || pr.destination?.repository?.uuid,
    repositorySlug: repoSlug,
    pullRequest: {
      id: pr.id,
      title: pr.title,
      description: pr.description || '',
      state: pr.state,
      sourceBranch: pr.source?.branch?.name,
      destinationBranch: pr.destination?.branch?.name,
      author: pr.author?.display_name,
      reviewers: (pr.reviewers || []).map((r) => ({ name: r.display_name })),
      participants: (pr.participants || []).map((p) => ({
        role: p.role,
        approved: Boolean(p.approved),
        state: p.state
      })),
      mergeCommit: pr.merge_commit?.hash || null,
      url: pr.links?.html?.href || null,
      updatedOn: pr.updated_on
    }
  };

  if (got.commits) {
    context.commits = {
      hasMore: got.commits.hasMore,
      commits: got.commits.values.map((c) => ({ hash: c.hash, message: c.message || '' }))
    };
  }

  if (got.changedFiles) {
    context.changedFiles = {
      hasMore: got.changedFiles.hasMore,
      files: got.changedFiles.values.map((f) => ({
        status: f.status,
        oldPath: f.old?.path,
        newPath: f.new?.path,
        linesAdded: f.lines_added,
        linesRemoved: f.lines_removed
      }))
    };
  }

  if (got.comments) {
    context.comments = {
      comments: got.comments.values
        .filter((c) => !c.deleted)
        .map((c) => ({
          author: c.user?.display_name,
          content: c.content?.raw || '',
          filePath: c.inline?.path || null
        }))
    };
  }

  if (got.pipelines) {
    context.pipelines = {
      statuses: latestStatusPerKey(got.pipelines.values).map((s) => ({
        key: s.key,
        name: s.name,
        state: s.state, // SUCCESSFUL | FAILED | INPROGRESS | STOPPED
        url: s.url
      }))
    };
  }

  return { context, rawDiff: (got.diff || '').slice(0, MAX_DIFF_CHARS), gaps };
};

// Commit status events carry a commit hash, not a pull request id.
export const findPullRequestsForCommit = async (workspace, repoSlug, hash) => {
  const data = await bbRequest(`/repositories/${workspace}/${repoSlug}/commit/${hash}/pullrequests`);
  return (data.values || []).filter((p) => p.state === 'OPEN').map((p) => p.id);
};

// =============================================================================
// Phase 3: code understanding (steps 26-33)
// =============================================================================
// Phase 3 (steps 26-33): turn file lists and diffs into a structured code analysis.
// Pure functions, no network calls.

export const normalizePath = (value) =>
  String(value || '').replace(/\\/g, '/').replace(/^\.?\/+/, '').replace(/\/{2,}/g, '/'); // 26

const FILE_TYPE_RULES = [
  ['test', /(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.[a-z]+$|_test\.[a-z]+$/i],
  ['docs', /\.(md|mdx|txt|rst)$|(^|\/)docs?\//i],
  ['schema', /(^|\/)(migrations?|schema|db)\/|\.sql$|schema\.(prisma|graphql)$/i],
  ['dependency', /(package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|requirements\.txt|pom\.xml|go\.(mod|sum)|build\.gradle|Gemfile(\.lock)?)$/i],
  ['config', /(^|\/)(\.env|config|settings)|\.ya?ml$|\.toml$|dockerfile|terraform|helm|bitbucket-pipelines|\.github\/workflows/i],
  ['api', /(^|\/)(api|routes?|controllers?|graphql|openapi|swagger)(\/|\.|$)|\.proto$/i],
  ['frontend', /\.(jsx|tsx|vue|svelte|css|scss|html)$/i],
  ['source', /\.(js|mjs|cjs|ts|py|java|go|rb|cs|kt|php|rs|swift|scala)$/i]
];

export const classifyFile = (path) => {
  // 27
  for (const [type, re] of FILE_TYPE_RULES) if (re.test(path)) return type;
  return 'other';
};

const ROOT_DIRS = new Set(['src', 'lib', 'app', 'apps', 'packages', 'services', 'server', 'backend', 'frontend', 'source']);

const heuristicComponent = (path) => {
  const parts = path.split('/').filter(Boolean);
  let i = 0;
  while (i < parts.length - 1 && ROOT_DIRS.has(parts[i].toLowerCase())) i++;
  return parts.length - i > 1 ? parts[i] : 'root';
};

// 28-29: ownership and component mapping come from RIPPLE_COMPONENT_MAP when set.
export const componentFor = (path, map = {}) => {
  for (const [name, def] of Object.entries(map)) {
    const hit = (def.paths || []).some((p) => {
      const prefix = normalizePath(p);
      return path === prefix || path.startsWith(`${prefix}/`);
    });
    if (hit) return { name, mapped: true };
  }
  return { name: heuristicComponent(path), mapped: false };
};

const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'else', 'with']);

const symbolFrom = (text) => {
  const patterns = [
    /(?:function|class|interface|def|func|fn)\s+([A-Za-z_$][\w$]*)/,
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\(|function)/,
    /^\s*(?:(?:public|private|protected|static|async)\s+)*([A-Za-z_$][\w$]*)\s*\(/
  ];
  for (const re of patterns) {
    const m = String(text).match(re);
    if (m && !KEYWORDS.has(m[1])) return m[1];
  }
  return null;
};

// 30 + 31: changed symbols and signals from a unified diff.
export const parseDiff = (diff = '') => {
  const symbols = new Map();
  let file = null;
  let removedExports = 0;
  let schemaChanges = 0;

  const addSymbol = (name) => {
    if (!file || !name) return;
    if (!symbols.has(file)) symbols.set(file, new Set());
    symbols.get(file).add(name);
  };

  for (const line of diff.split('\n')) {
    const header = line.match(/^diff --git a\/(.+) b\/(.+)$/);
    if (header) {
      file = normalizePath(header[2]);
      continue;
    }
    if (line.startsWith('+++') || line.startsWith('---')) continue;

    if (line.startsWith('@@')) {
      addSymbol(symbolFrom(line.replace(/^@@[^@]*@@/, '')));
      continue;
    }

    if (line[0] === '-' || line[0] === '+') {
      const code = line.slice(1);
      if (/^\s*(export\s+)?(async\s+)?(function|class)\s|^\s*(export\s+)?(const|let)\s+\w+\s*=\s*(async\s*)?(\(|function)|^\s*def\s/.test(code)) {
        addSymbol(symbolFrom(code));
      }
      if (line[0] === '-' && /^-\s*export\s+(default\s+)?(async\s+)?(function|const|class|let|interface|type)\b|^-\s*(public|protected)\s+\w/.test(line)) {
        removedExports++;
      }
      if (line[0] === '+' && /\b(ALTER\s+TABLE|CREATE\s+TABLE|DROP\s+TABLE|ADD\s+COLUMN|DROP\s+COLUMN)\b/i.test(code)) {
        schemaChanges++;
      }
    }
  }

  return { symbols, diffSignals: { removedExports, schemaChanges } };
};

// 32
const classifyChange = (rows, text) => {
  if (!rows.length) return 'unclassified';
  const only = (type) => rows.every((r) => r.type === type);
  if (only('docs')) return 'documentation';
  if (only('test')) return 'test-only';
  if (only('dependency')) return 'dependency-update';
  if (/\b(fix|fixes|fixed|bug|hotfix|defect|patch)\b/.test(text)) return 'bug-fix';
  if (/\b(refactor|cleanup|clean up|rename|restructure)\b/.test(text)) return 'refactor';
  if (rows.some((r) => r.type === 'schema')) return 'schema-migration';
  if (/\b(feat|feature|add|adds|implement|introduce|new)\b/.test(text)) return 'feature';
  return 'mixed';
};

// 33
const confidenceOf = ({ hasDiff, symbolCount, mappedCount, commitCount, truncated }) => {
  const reasons = [];
  let score = 40;
  if (hasDiff) { score += 15; reasons.push('diff available'); } else { score -= 10; reasons.push('no diff available'); }
  if (symbolCount) { score += 15; reasons.push('changed symbols detected'); }
  if (mappedCount) { score += 10; reasons.push('files mapped through the component map'); }
  if (commitCount) { score += 10; reasons.push('commit messages available'); }
  if (truncated) { score -= 15; reasons.push('file list was truncated'); }
  score = Math.max(0, Math.min(100, score));
  return { score, level: score >= 70 ? 'High' : score >= 45 ? 'Medium' : 'Low', reasons };
};

export const analyzeCode = ({
  files = [],
  rawDiff = '',
  pullRequest = {},
  commits = [],
  hasMoreFiles = false,
  componentMap = {}
}) => {
  const diff = parseDiff(rawDiff);

  const rows = files
    .map((f) => {
      const path = normalizePath(f.newPath || f.oldPath);
      const { name, mapped } = componentFor(path, componentMap);
      return {
        path,
        status: f.status,
        type: classifyFile(path),
        component: name,
        mapped,
        symbols: [...(diff.symbols.get(path) || [])].slice(0, 15),
        lines: (f.linesAdded || 0) + (f.linesRemoved || 0)
      };
    })
    .filter((r) => r.path);

  const typeCounts = {};
  const componentCounts = new Map();
  for (const r of rows) {
    typeCounts[r.type] = (typeCounts[r.type] || 0) + 1;
    componentCounts.set(r.component, (componentCounts.get(r.component) || 0) + 1);
  }

  let ranked = [...componentCounts.entries()].sort((a, b) => b[1] - a[1]);
  if (ranked.length > 1) ranked = ranked.filter(([name]) => name !== 'root');
  const components = ranked.slice(0, 8).map(([name, count]) => ({ name, files: count }));

  const text = [pullRequest.title, pullRequest.sourceBranch, ...commits.map((c) => (c.message || '').split('\n')[0])]
    .join(' ')
    .toLowerCase();

  const flags = {
    api: Boolean(typeCounts.api),
    schema: Boolean(typeCounts.schema) || diff.diffSignals.schemaChanges > 0,
    config: Boolean(typeCounts.config),
    dependency: Boolean(typeCounts.dependency)
  };

  const symbolCount = rows.reduce((n, r) => n + r.symbols.length, 0);
  const confidence = confidenceOf({
    hasDiff: Boolean(rawDiff),
    symbolCount,
    mappedCount: rows.filter((r) => r.mapped).length,
    commitCount: commits.length,
    truncated: hasMoreFiles
  });

  const result = {
    files: rows,
    typeCounts,
    components,
    ...flags,
    changeType: classifyChange(rows, text),
    confidence,
    diffSignals: diff.diffSignals
  };

  result.summary = {
    changeType: result.changeType,
    confidence,
    typeCounts,
    components,
    flags,
    diffSignals: diff.diffSignals,
    files: rows.slice(0, 40)
  };

  return result;
};

// =============================================================================
// Phase 4: Jira and Confluence evidence (steps 34-46)
// =============================================================================
// Phase 4 (steps 34-46): Jira and Confluence evidence.

const STALE_AFTER_DAYS = 180;

const clean = (term) => String(term || '').replace(/[^A-Za-z0-9_-]/g, '');

const titleWords = (title) =>
  String(title || '')
    .split(/\s+/)
    .map(clean)
    .filter((w) => w.length >= 5)
    .slice(0, 3);

const adfText = (node) => {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';
  const inner = (node.content || []).map(adfText).join('');
  return ['paragraph', 'heading', 'listItem'].includes(node.type) ? `${inner}\n` : inner;
};

// 34-38
export const collectJiraEvidence = async ({ issueKey, issue, components, pr }) => {
  const gaps = [];

  let description = '';
  try {
    const response = await api.asApp().requestJira(
      route`/rest/api/3/issue/${issueKey}?fields=description`
    );
    if (response.ok) description = adfText((await response.json()).fields?.description).trim().slice(0, 1500);
  } catch (error) {
    gaps.push(`description: ${error.message}`);
  }

  const terms = [...new Set([...components, ...titleWords(pr?.title)].map(clean).filter((t) => t.length >= 3))].slice(0, 4);

  let related = [];
  if (terms.length) {
    const clause = terms.map((t) => `text ~ "${t}"`).join(' OR ');
    try {
      const found = await searchJiraIssues({
        jql: `project = ${issue.project} AND key != ${issueKey} AND (${clause}) ORDER BY updated DESC`,
        maxResults: 10
      });
      related = found.issues;
    } catch (error) {
      gaps.push(`related search: ${error.message}`);
    }
  }

  return {
    available: true,
    issue: {
      key: issue.key,
      summary: issue.summary,
      description,
      status: issue.status,
      priority: issue.priority,
      assignee: issue.assignee,
      reporter: issue.reporter
    },
    linked: issue.links.filter((l) => l.key),
    related,
    searchTerms: terms,
    gaps
  };
};

// 41-44: page labels and attachments (optional, never fatal)
const pageExtras = async (pageId) => {
  const read = async (request) => {
    try {
      const response = await request();
      return response.ok ? (await response.json()).results || [] : [];
    } catch {
      return [];
    }
  };
  const headers = { Accept: 'application/json' };
  const [labels, attachments] = await Promise.all([
    read(() => api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}/labels?limit=20`, { headers })),
    read(() => api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}/attachments?limit=5`, { headers }))
  ]);
  return {
    labels: labels.map((l) => l.name).filter(Boolean),
    attachments: attachments.map((a) => ({ title: a.title, mediaType: a.mediaType }))
  };
};

// 39-45
export const collectConfluenceEvidence = async ({ components, pr, apiOrSchemaChange }) => {
  const found = await findDocumentation(components, { mode: 'app', perComponent: 4 });

  if (!found.available) {
    return { available: false, reason: found.reason, pages: [], missingFor: [], freshness: { stale: 0, total: 0 } };
  }

  const prMs = Date.parse(pr?.updatedOn);
  const pages = [];

  for (const hit of found.pages.slice(0, 6)) {
    const detail = await getPage(hit.id, { mode: 'app', maxChars: 1500 }).catch(() => null);
    const extras = await pageExtras(hit.id);

    const lastUpdated = detail?.lastUpdated || hit.lastModified || null;
    const updatedMs = Date.parse(lastUpdated);
    const ageDays = Number.isFinite(updatedMs) ? Math.round((Date.now() - updatedMs) / DAY_MS) : null;

    pages.push({
      id: hit.id,
      title: detail?.title || hit.title,
      url: detail?.url || hit.url,
      space: hit.space,
      matchedComponent: hit.matchedComponent,
      excerpt: hit.excerpt,
      ancestors: (detail?.ancestors || []).map((a) => a.title),
      labels: extras.labels,
      attachments: extras.attachments,
      lastUpdated,
      ageDays,
      stale: ageDays !== null && ageDays > STALE_AFTER_DAYS,
      predatesChange: Boolean(apiOrSchemaChange && Number.isFinite(updatedMs) && Number.isFinite(prMs) && updatedMs < prMs)
    });
  }

  const matched = new Set(pages.map((p) => p.matchedComponent));
  return {
    available: true,
    pages,
    missingFor: components.filter((c) => c && c !== 'root' && !matched.has(c)),
    freshness: { stale: pages.filter((p) => p.stale).length, total: pages.length },
    searchedAt: found.searchedAt
  };
};

// 46
export const buildCandidateEvidence = ({ jira, docs }) => [
  ...jira.linked.map((l) => ({ kind: 'jira-linked', id: l.key, title: l.summary, status: l.status, linkType: l.type })),
  ...jira.related.map((i) => ({ kind: 'jira-related', id: i.key, title: i.summary, status: i.status })),
  ...docs.pages.map((p) => ({
    kind: 'confluence',
    id: p.id,
    title: p.title,
    url: p.url,
    matchedComponent: p.matchedComponent,
    stale: p.stale,
    predatesChange: p.predatesChange
  }))
];

// =============================================================================
// Phase 5: Teamwork Graph relationships (steps 47-53)
// =============================================================================
// Phase 5 (steps 47-53): relationships between Jira items, pages and people.
//
// Teamwork Graph is optional. It is used only when both variables are set:
//   forge variables set TEAMWORK_GRAPH_ENABLED true
//   forge variables set TEAMWORK_GRAPH_QUERY '<GraphQL query that takes $issueKey>'
// The query must return data.relatedObjects as [{ type, id, title, url, status }].
// Confirm the schema in your site's Atlassian GraphQL explorer before enabling it.
// If it is off, unauthorised or fails, Ripple falls back to Jira and Confluence data.

// 47
const probe = () =>
  process.env.TEAMWORK_GRAPH_ENABLED === 'true' && process.env.TEAMWORK_GRAPH_QUERY
    ? { available: true }
    : { available: false, reason: 'Teamwork Graph is not configured for this app.' };

const queryGraph = async (issueKey) => {
  const response = await api.asApp().requestGraph(process.env.TEAMWORK_GRAPH_QUERY, { issueKey });
  const json = typeof response?.json === 'function' ? await response.json() : response;
  if (json?.errors?.length) throw new Error(json.errors[0].message || 'Teamwork Graph query failed.');
  return json?.data?.relatedObjects || [];
};

const person = (name, role, accountId) => (name ? { name, role, accountId: accountId || null } : null);

const fromFallback = ({ issue, jira, docs, pr }) => {
  const relatedIssues = [
    ...jira.linked.map((l) => ({ key: l.key, summary: l.summary, status: l.status, via: `linked (${l.type})` })),
    ...jira.related.map((i) => ({ key: i.key, summary: i.summary, status: i.status, via: 'text match', assignee: i.assignee }))
  ];

  const people = [
    person(issue.assignee?.displayName, 'Jira assignee', issue.assignee?.accountId),
    person(issue.reporter?.displayName, 'Jira reporter', issue.reporter?.accountId),
    person(pr?.author, 'Pull request author'),
    ...(pr?.reviewers || []).map((r) => person(r.name || r, 'Reviewer')),
    ...jira.related.map((i) => (i.assignee && i.assignee !== 'Unassigned' ? person(i.assignee, 'Assignee of related work') : null))
  ].filter(Boolean);

  const relationships = [
    ...relatedIssues.map((i) => ({ from: issue.key, to: i.key, type: i.via })),
    ...docs.pages.map((p) => ({ from: `page:${p.id}`, to: p.matchedComponent, type: 'documents' }))
  ];

  return {
    relatedIssues,
    pages: docs.pages.map((p) => ({ id: p.id, title: p.title, url: p.url })),
    people,
    relationships
  };
};

export const getTeamworkRelationships = async ({ issueKey, issue, components, jira, docs, pr }) => {
  const status = probe();
  let reason = status.reason;

  if (status.available) {
    try {
      const nodes = await queryGraph(issueKey); // 48-51
      const base = fromFallback({ issue, jira, docs, pr });
      const isType = (n, re) => re.test(String(n.type || ''));

      const graphIssues = nodes.filter((n) => isType(n, /issue/i)).map((n) => ({ key: n.id, summary: n.title, status: n.status, via: 'teamwork graph' }));
      const graphPages = nodes.filter((n) => isType(n, /page/i)).map((n) => ({ id: n.id, title: n.title, url: n.url }));
      const graphPeople = nodes.filter((n) => isType(n, /person|user|team/i)).map((n) => person(n.title, 'Teamwork Graph', n.id));

      const dedupe = (items, key) => [...new Map(items.map((i) => [i[key], i])).values()];

      return {
        source: 'teamwork-graph',
        relatedIssues: dedupe([...base.relatedIssues, ...graphIssues], 'key'),
        pages: dedupe([...base.pages, ...graphPages], 'id'),
        people: [...base.people, ...graphPeople],
        relationships: [...base.relationships, ...nodes.map((n) => ({ from: issueKey, to: n.id, type: n.type }))]
      };
    } catch (error) {
      reason = error.message; // not authorised, schema mismatch, etc.
    }
  }

  // 52: direct Jira and Confluence fallback
  return { source: 'jira-confluence-fallback', reason, ...fromFallback({ issue, jira, docs, pr }) };
};

// =============================================================================
// Phase 6: impact mapping (steps 54-65)
// =============================================================================
// Phase 6 (steps 54-65): impact graph, dependency traversal and structured input for Rovo.
// Steps 66-76 (summaries, hypotheses, recommended tests) are done by the Rovo agent,
// which reads what this file prepares. Pure functions, no network calls.

const uniq = (items) => [...new Set(items.filter(Boolean))];
const DONE_RE = /done|closed|resolved/i;

// 55: components that depend (directly or indirectly) on the changed ones.
export const traverseDependents = (changed, map, maxDepth = 3) => {
  const reverse = {};
  for (const [name, def] of Object.entries(map)) {
    for (const dependency of def.dependsOn || []) (reverse[dependency] ||= []).push(name);
  }

  const start = new Set(changed);
  const seen = new Map();
  const queue = changed.map((c) => [c, 0]);

  while (queue.length) {
    const [current, depth] = queue.shift();
    if (depth >= maxDepth) continue;
    for (const dependent of reverse[current] || []) {
      if (start.has(dependent) || seen.has(dependent)) continue;
      seen.set(dependent, { name: dependent, depth: depth + 1, via: current });
      queue.push([dependent, depth + 1]);
    }
  }
  return [...seen.values()];
};

const rankEvidence = ({ docs, graph, components }) => {
  const items = [];

  for (const page of docs.pages || []) {
    let score = 30;
    const why = ['matched a changed component'];
    if (components.includes(page.matchedComponent)) score += 20;
    if (page.labels?.some((l) => components.map((c) => c.toLowerCase()).includes(l))) { score += 10; why.push('label match'); }
    if (page.stale) { score -= 10; why.push('stale'); }
    if (page.predatesChange) { score += 10; why.push('predates an API or schema change'); }
    items.push({ kind: 'confluence', id: page.id, title: page.title, url: page.url, score, why });
  }

  for (const issue of graph.relatedIssues || []) {
    let score = issue.via?.startsWith('linked') ? 60 : 25;
    if (issue.via === 'teamwork graph') score += 15;
    if (!DONE_RE.test(issue.status || '')) score += 10;
    items.push({ kind: 'jira', id: issue.key, title: issue.summary, status: issue.status, score, why: [issue.via] });
  }

  return items.sort((a, b) => b.score - a.score).slice(0, 12);
};

export const buildImpact = ({ pr, code, components, graph, docs, issue, componentMap }) => {
  const def = (name) => componentMap[name] || {};

  const dependents = traverseDependents(components, componentMap); // 55-56
  const everything = [...components, ...dependents.map((d) => d.name)];

  const services = uniq(everything.map((n) => def(n).service)); // 57
  const workflows = uniq(everything.flatMap((n) => def(n).workflows || [])); // 58
  const consumers = uniq(components.flatMap((n) => def(n).consumers || [])); // 59
  const impactedIssues = (graph.relatedIssues || []).filter((i) => !DONE_RE.test(i.status || '')).slice(0, 15); // 60
  const teams = uniq(everything.flatMap((n) => def(n).owners || [])); // 61

  const missingDocs = docs.available ? docs.missingFor || [] : []; // 62

  const conflicts = []; // 63
  for (const page of docs.pages || []) {
    if (page.predatesChange) conflicts.push(`"${page.title}" was last updated before this API or schema change.`);
  }
  if (pr.state === 'OPEN' && DONE_RE.test(issue.status || '')) {
    conflicts.push(`${issue.key} is "${issue.status}" but its pull request is still open.`);
  }
  if (pr.state === 'MERGED' && /to do|open|backlog/i.test(issue.status || '')) {
    conflicts.push(`${issue.key} is "${issue.status}" but its pull request is already merged.`);
  }
  const outdated = (docs.pages || []).filter((p) => p.stale).map((p) => p.title);

  const ranked = rankEvidence({ docs, graph, components }); // 64

  // 54: relationship graph
  const nodes = new Map();
  const edges = [];
  const node = (id, type, label) => { if (!nodes.has(id)) nodes.set(id, { id, type, label }); return id; };
  const edge = (from, to, type) => edges.push({ from, to, type });

  const prNode = node(`pr:${pr.id}`, 'pull-request', pr.title);
  edge(prNode, node(`issue:${issue.key}`, 'jira-issue', issue.summary), 'implements');
  for (const c of components) edge(prNode, node(`component:${c}`, 'component', c), 'changes');
  for (const d of dependents) edge(`component:${d.via}`, node(`component:${d.name}`, 'component', d.name), 'dependedOnBy');
  for (const n of everything) {
    if (def(n).service) edge(`component:${n}`, node(`service:${def(n).service}`, 'service', def(n).service), 'runsIn');
    for (const w of def(n).workflows || []) edge(`component:${n}`, node(`workflow:${w}`, 'workflow', w), 'supports');
  }
  for (const c of consumers) {
    const owner = components.find((n) => (def(n).consumers || []).includes(c));
    edge(`component:${owner}`, node(`consumer:${c}`, 'consumer', c), 'consumedBy');
  }
  for (const i of impactedIssues) edge(`issue:${issue.key}`, node(`issue:${i.key}`, 'jira-issue', i.summary), 'relatedTo');
  for (const p of docs.pages || []) edge(node(`doc:${p.id}`, 'confluence-page', p.title), `component:${p.matchedComponent}`, 'documents');

  const people = graph.people || [];

  const impact = {
    components,
    dependents,
    services,
    workflows,
    consumers,
    impactedIssues,
    teams,
    people,
    missingDocs,
    conflicts,
    outdated,
    ranked,
    graph: { nodes: [...nodes.values()], edges }
  };

  impact.summary = {
    components,
    dependents: dependents.slice(0, 10),
    services,
    workflows,
    consumers,
    impactedIssues: impactedIssues.slice(0, 10).map((i) => ({ key: i.key, summary: i.summary, status: i.status })),
    teams,
    missingDocs,
    conflicts,
    outdated,
    ranked: ranked.slice(0, 8),
    graphSize: { nodes: nodes.size, edges: edges.length },
    graphSource: graph.source
  };

  // 65: compact, structured input for the Rovo agent
  impact.rovoInput = {
    issueKey: issue.key,
    pullRequest: { id: pr.id, title: pr.title, url: pr.url, state: pr.state },
    changeType: code.changeType,
    analysisConfidence: code.confidence,
    changedComponents: components,
    dependentComponents: dependents.map((d) => d.name),
    services,
    workflows,
    apiOrDataConsumers: consumers,
    teams,
    impactedWorkItems: impactedIssues.slice(0, 10).map((i) => ({ key: i.key, summary: i.summary, status: i.status })),
    documentation: ranked.filter((r) => r.kind === 'confluence').slice(0, 5),
    missingDocumentation: missingDocs,
    conflictingOrOutdatedEvidence: [...conflicts, ...outdated.map((t) => `"${t}" has not been updated for over 180 days.`)],
    limits: [
      'Only file-level changes, changed symbol names and diff signals are available, not full diffs.',
      `Relationship data came from: ${graph.source}${graph.reason ? ` (${graph.reason})` : ''}.`,
      'Dependencies, services, workflows and consumers exist only if RIPPLE_COMPONENT_MAP defines them.'
    ]
  };

  return impact;
};

// =============================================================================
// Phase 7: risk engine and approval decision (steps 77-90)
// =============================================================================
// Phase 7 (steps 77-90): deterministic, weighted risk engine and approval decision.
// Takes the factors scoreEvidence() produces, documentation
// and history. Rovo explains the result and never changes it.

export const WEIGHTS = {
  severity: 0.25,
  likelihood: 0.2,
  blastRadius: 0.2,
  verification: 0.15,
  documentation: 0.1,
  history: 0.1
};

const GROUPS = {
  severity: { cap: 40, ids: ['security', 'payments', 'data', 'config', 'api', 'deps', 'exports', 'schema', 'protected-branch'] }, // 78
  likelihood: { cap: 40, ids: ['size', 'spread', 'changes-requested', 'no-approvals'] }, // 79
  verification: { cap: 25, ids: ['ci-failed', 'ci-running', 'ci-missing', 'no-tests'] } // 81
};

const sumPoints = (items) => items.reduce((t, f) => t + f.points, 0);
const pct = (points, cap) => Math.min(100, Math.round((points / cap) * 100));
const dimensionOf = (id) => Object.keys(GROUPS).find((d) => GROUPS[d].ids.includes(id)) || 'other';

export const readHistory = async (components) => {
  // 83
  const scores = [];
  for (const name of (components || []).slice(0, 5)) {
    const stored = await kvGet(`history:${name}`).catch(() => null);
    if (Array.isArray(stored)) scores.push(...stored);
  }
  return { count: scores.length, average: scores.length ? sumPoints(scores.map((s) => ({ points: s }))) / scores.length : 0 };
};

export const recordHistory = async (components, score) => {
  for (const name of (components || []).slice(0, 5)) {
    const stored = (await kvGet(`history:${name}`).catch(() => null)) || [];
    await kvSet(`history:${name}`, [...stored, score].slice(-10)).catch(() => {});
  }
};

export const computeRisk = ({ baseFactors = [], impact, history }) => {
  const factors = baseFactors.map((f) => ({ ...f, dimension: dimensionOf(f.id) }));
  const add = (id, label, points, detail, dimension) => {
    if (points > 0) factors.push({ id, label, points, detail, dimension });
  };

  const dimensions = {};
  for (const [name, group] of Object.entries(GROUPS)) {
    const used = factors.filter((f) => group.ids.includes(f.id));
    dimensions[name] = { score: pct(sumPoints(used), group.cap), factors: used.map((f) => f.id) };
  }

  // 80: blast
  const blast = [
    ['blast-dependents', 'Dependent components affected', impact.dependents.length * 8, impact.dependents.map((d) => d.name).join(', ')],
    ['blast-consumers', 'API or data consumers affected', impact.consumers.length * 5, impact.consumers.join(', ')],
    ['blast-workflows', 'Business workflows affected', impact.workflows.length * 6, impact.workflows.join(', ')],
    ['blast-issues', 'Open related work items', Math.min(impact.impactedIssues.length, 5) * 2, `${impact.impactedIssues.length} open item(s)`],
    ['blast-spread', 'Multiple components changed', Math.max(0, impact.components.length - 1) * 3, impact.components.join(', ')]
  ];
  for (const [id, label, points, detail] of blast) add(id, label, points, detail, 'blastRadius');
  dimensions.blastRadius = {
    score: pct(factors.filter((f) => f.dimension === 'blastRadius').reduce((t, f) => t + f.points, 0), 40),
    factors: factors.filter((f) => f.dimension === 'blastRadius').map((f) => f.id)
  };

  // 82: documentation mismatches
  add('docs-missing', 'No documentation found', impact.missingDocs.length * 8, impact.missingDocs.join(', '), 'documentation');
  add('docs-outdated', 'Outdated documentation', impact.outdated.length * 5, impact.outdated.join(', '), 'documentation');
  add('docs-conflict', 'Conflicting evidence', impact.conflicts.length * 10, impact.conflicts.join(' | '), 'documentation');
  const docPoints = factors.filter((f) => f.dimension === 'documentation').reduce((t, f) => t + f.points, 0);
  dimensions.documentation = { score: pct(docPoints, 30), factors: factors.filter((f) => f.dimension === 'documentation').map((f) => f.id) };

  // 83: history is left out (and the other weights rescaled) when there is none
  if (history?.count) {
    const score = Math.round(history.average);
    dimensions.history = { score, factors: [] };
    add('history', 'Past changes to these components scored high', Math.round(score / 10), `average ${score}/100 over ${history.count} earlier change(s)`, 'history');
  } else {
    dimensions.history = { score: null, factors: [], note: 'No history yet' };
  }

  // 84-85
  const available = Object.entries(dimensions).filter(([, d]) => d.score !== null);
  const totalWeight = available.reduce((t, [name]) => t + WEIGHTS[name], 0);
  const weighted = available.reduce((t, [name, d]) => t + WEIGHTS[name] * d.score, 0) / totalWeight;
  const maxDimension = Math.max(...available.map(([, d]) => d.score));
  // A single very bad dimension should not be averaged away.
  const riskScore = Math.min(100, Math.round(Math.max(weighted, maxDimension * 0.6)));

  for (const [name, d] of Object.entries(dimensions)) d.weight = WEIGHTS[name];

  const riskLevel = levelFor(riskScore); // 86
  const failedBuild = factors.some((f) => f.id === 'ci-failed');

  return {
    riskScore,
    riskLevel,
    riskFactors: factors.sort((a, b) => b.points - a.points),
    dimensions,
    requiresIntervention: riskLevel !== 'Low' || failedBuild, // 87
    approvalRequired: riskLevel === 'High' // 90
  };
};

// 90: a previous approval stays valid unless the risk clearly got worse.
export const decideApproval = (risk, previousApproval, previousScore) => {
  if (!risk.approvalRequired) return { required: false, status: 'not-required' };

  const worse = typeof previousScore === 'number' && risk.riskScore >= previousScore + 10;
  // Reuse an earlier human decision. "not-required" is not a decision: if the
  // risk has since become High, a review is needed.
  if (['approved', 'rejected'].includes(previousApproval?.status) && !worse) return previousApproval;

  return {
    required: true,
    status: 'pending',
    requestedAt: new Date().toISOString(),
    reason: `${risk.riskLevel} risk (${risk.riskScore}/100)`
  };
};

// =============================================================================
// Phase 8: reporting and mitigation (steps 91-100)
// =============================================================================
// Phase 8 (steps 91-100): report, review flag, mitigation task, summary comment,
// mitigation tracking and closing the cycle.

const ACTIONS = {
  'no-tests': 'Add or update automated tests for the changed source files.',
  'ci-failed': 'Fix the failing build or pipeline before merging.',
  'ci-missing': 'Make sure a build runs for this pull request and reports its status.',
  'changes-requested': 'Resolve the reviewer feedback and ask for a re-review.',
  'no-approvals': 'Get at least one reviewer approval.',
  security: 'Ask a security-aware reviewer to check the authentication and permission changes.',
  payments: 'Have the payments owners review the change and run end-to-end checkout tests.',
  data: 'Review the migration for rollback and run it against production-sized data.',
  config: 'Verify configuration and deployment changes in a staging environment.',
  api: 'Check API consumers for compatibility and update the API documentation.',
  exports: 'Check the callers of the removed or changed exports.',
  schema: 'Confirm the schema change is backward compatible and has a rollback plan.',
  size: 'Consider splitting this large change into smaller pull requests.',
  'blast-dependents': 'Tell the owners of dependent components and run their regression tests.',
  'blast-consumers': 'Tell API and data consumers about the change.',
  'docs-missing': 'Write or update documentation for the affected components.',
  'docs-outdated': 'Update the outdated Confluence pages.',
  'docs-conflict': 'Resolve the conflicting evidence listed in the report.'
};

const recommendationsFor = (factors) =>
  [...new Set(factors.map((f) => ACTIONS[f.id]).filter(Boolean))].slice(0, 8);

const jiraWrite = async (issueKey, body) => {
  const response = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}`, {
    method: 'PUT',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!response.ok) throw new Error(`Jira update failed (${response.status}): ${(await response.text()).slice(0, 200)}`);
};

// 91
export const buildReportText = ({ issueKey, pr, risk, code, impact, docs, approval }) => {
  const list = (items) => (items.length ? items.join(', ') : 'none found');
  const lines = [
    `Ripple impact report: ${issueKey}`,
    `Generated: ${new Date().toISOString()}`,
    `Pull request #${pr.id}: ${pr.title}${pr.url ? ` (${pr.url})` : ''} [${pr.state}, ${pr.sourceBranch} -> ${pr.destinationBranch}]`,
    `Risk: ${risk.riskLevel} (${risk.riskScore}/100). Intervention required: ${risk.requiresIntervention ? 'yes' : 'no'}. Approval: ${approval.status}.`,
    `Change type: ${code.changeType} (analysis confidence ${code.confidence.score}%: ${code.confidence.reasons.join('; ')})`,
    '',
    'Risk dimensions:',
    ...Object.entries(risk.dimensions).map(([name, d]) =>
      `- ${name}: ${d.score === null ? 'not available' : `${d.score}/100`} (weight ${Math.round(d.weight * 100)}%)`),
    '',
    'Main risk factors:',
    ...risk.riskFactors.slice(0, 8).map((f) => `- ${f.label} (+${f.points}): ${f.detail}`),
    '',
    `Changed components: ${list(impact.components)}`,
    `Dependent components: ${list(impact.dependents.map((d) => d.name))}`,
    `Services: ${list(impact.services)}`,
    `Business workflows: ${list(impact.workflows)}`,
    `API or data consumers: ${list(impact.consumers)}`,
    `Responsible teams: ${list(impact.teams)}`,
    '',
    'Related open work items:',
    ...(impact.impactedIssues.length ? impact.impactedIssues.slice(0, 8).map((i) => `- ${i.key} (${i.status}): ${i.summary}`) : ['- none found']),
    '',
    'Documentation:',
    ...(docs.available
      ? (docs.pages.length ? docs.pages.slice(0, 6).map((p) => `- ${p.title}${p.stale ? ' (stale)' : ''}${p.url ? ` ${p.url}` : ''}`) : ['- none found'])
      : [`- lookup unavailable: ${docs.reason || 'unknown reason'}`]),
    `Missing documentation for: ${list(impact.missingDocs)}`,
    `Conflicting or outdated evidence: ${list([...impact.conflicts, ...impact.outdated])}`,
    '',
    'Recommended actions:',
    ...(recommendationsFor(risk.riskFactors).map((a) => `- ${a}`) || []),
    '',
    'Limits: only file-level changes, changed symbol names and diff signals were analysed, not full code. This is an automated estimate, not a verdict.'
  ];
  return lines.join('\n');
};

// 92: link the most relevant Confluence pages to the work item (updates by globalId, no duplicates)
const linkDocs = async (issueKey, pages) => {
  for (const page of pages.slice(0, 3)) {
    if (!page.url) continue;
    try {
      await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/remotelink`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ globalId: `ripple-doc-${page.id}`, object: { url: page.url, title: `Ripple: ${page.title}` } })
      });
    } catch (error) {
      console.warn('Could not link documentation:', error.message);
    }
  }
};

// 89
const setReviewLabel = async (issueKey, on) => {
  try {
    await jiraWrite(issueKey, { update: { labels: [on ? { add: 'ripple-review' } : { remove: 'ripple-review' }] } });
  } catch (error) {
    console.warn('Could not update the review label:', error.message);
  }
};

const mitigationJql = (issueKey) => `issue in linkedIssues("${issueKey}") AND labels = "ripple-mitigation"`;

const addDays = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

// 93-96
export const ensureMitigation = async ({ issueKey, issue, level, factors, prTitle }) => {
  const existing = await searchJiraIssues({ jql: `${mitigationJql(issueKey)} ORDER BY created DESC`, maxResults: 5 });
  if (existing.issues.length) return { created: false, key: existing.issues[0].key };

  const actions = recommendationsFor(factors);
  const created = await createMitigationIssue(issueKey, {
    summary: `Mitigate ${level} risk: ${prTitle || issueKey}`,
    details: `Ripple found ${level} risk for ${issueKey}.\n\nActions:\n${actions.map((a) => `- ${a}`).join('\n') || '- Review the Ripple impact report on the linked work item.'}`,
    assigneeAccountId: issue?.assignee?.accountId || issue?.reporter?.accountId // 95
  });

  // 96: priority and target date. Each is optional because screens differ per project.
  try { await jiraWrite(created.key, { fields: { priority: { name: level === 'High' ? 'High' : 'Medium' } } }); }
  catch (error) { console.warn('Could not set priority:', error.message); }
  try { await jiraWrite(created.key, { fields: { duedate: addDays(level === 'High' ? 3 : 7) } }); }
  catch (error) { console.warn('Could not set due date:', error.message); }

  return { created: true, key: created.key, linked: created.linked };
};

// 91-97, called by the pipeline
export const finalizeReport = async ({ issueKey, issue, pr, risk, code, impact, docs, approval, previousDetail }) => {
  const text = buildReportText({ issueKey, pr, risk, code, impact, docs, approval });

  await putIssueProperty(issueKey, REPORT_PROPERTY, fitToLimit({
    generatedAt: new Date().toISOString(),
    riskScore: risk.riskScore,
    riskLevel: risk.riskLevel,
    approval,
    pullRequest: { id: pr.id, url: pr.url },
    text: text.slice(0, 20000)
  }));
  await linkDocs(issueKey, docs.pages || []);

  let mitigation = previousDetail?.mitigation || null;

  if (risk.requiresIntervention) {
    await setReviewLabel(issueKey, true); // 89
    if (!approval.required || approval.status !== 'pending') {
      try {
        mitigation = await ensureMitigation({ issueKey, issue, level: risk.riskLevel === 'Low' ? 'Medium' : risk.riskLevel, factors: risk.riskFactors, prTitle: pr.title });
      } catch (error) {
        console.warn(`Mitigation task failed for ${issueKey}:`, error.message);
      }
    }
  } else {
    await setReviewLabel(issueKey, false); // 88
  }

  // 97: comment on the first run and whenever the level or approval state changes
  const stamp = `${risk.riskLevel}:${approval.status}`;
  if (previousDetail?.lastComment !== stamp) {
    const lines = [
      `Ripple impact analysis: ${risk.riskLevel} risk (${risk.riskScore}/100). Approval: ${approval.status}.`,
      `Pull request #${pr.id}: ${pr.title}${pr.url ? ` (${pr.url})` : ''}`,
      ...risk.riskFactors.slice(0, 4).map((f) => `- ${f.label}: ${f.detail}`),
      mitigation?.key ? `Mitigation task: ${mitigation.key}` : '',
      approval.status === 'pending' ? 'A human review is needed before mitigation work is created.' : ''
    ].filter(Boolean);
    try { await addIssueComment(issueKey, lines.join('\n')); }
    catch (error) { console.warn(`Could not comment on ${issueKey}:`, error.message); }
  }

  return { lastComment: stamp, mitigation };
};

// 90: record a human decision (called from the approve-impact webtrigger)
export const approveImpact = async ({ issueKey, decision, approver, note }) => {
  validateIssueKey(issueKey);
  if (!['approved', 'rejected'].includes(decision)) throw new Error('decision must be "approved" or "rejected".');

  const detail = await getIssueProperty(issueKey, DETAIL_PROPERTY);
  if (detail?.approval?.status !== 'pending') throw new Error(`No pending approval for ${issueKey}.`);

  const approval = { ...detail.approval, status: decision, decidedBy: approver || 'unknown', decidedAt: new Date().toISOString(), note: note || '' };
  const value = await getRippleValue(issueKey);

  await putIssueProperty(issueKey, DETAIL_PROPERTY, fitToLimit({ ...detail, approval }));
  if (value) await saveRippleAnalysis(issueKey, { ...value, analysisStatus: decision === 'approved' ? 'complete' : 'changes-required' });

  await addIssueComment(issueKey, `Ripple review ${decision} by ${approval.decidedBy}.${note ? ` ${note}` : ''}`);

  let mitigation = null;
  if (value) {
    mitigation = await ensureMitigation({
      issueKey,
      issue: await getIssueDetails(issueKey),
      level: value.riskLevel,
      factors: value.riskFactors || [],
      prTitle: value.pullRequest?.title
    });
  }
  return { issueKey, approval, mitigation };
};

// 98
export const trackMitigation = async (issueKey) => {
  const all = await searchJiraIssues({ jql: mitigationJql(issueKey), maxResults: 25 });
  const done = await searchJiraIssues({ jql: `${mitigationJql(issueKey)} AND statusCategory = Done`, maxResults: 25 });
  const doneKeys = new Set(done.issues.map((i) => i.key));
  return all.issues.map((i) => ({ key: i.key, status: i.status, assignee: i.assignee, done: doneKeys.has(i.key) }));
};

// 100
export const evaluateCycle = async (issueKey) => {
  const value = await getRippleValue(issueKey);
  if (!value || value.analysisStatus === 'closed') return { issueKey, closed: false };

  const detail = await getIssueProperty(issueKey, DETAIL_PROPERTY);
  const prFinished = ['MERGED', 'DECLINED', 'SUPERSEDED'].includes(detail?.prState || value.pullRequest?.state);
  const tasks = await trackMitigation(issueKey);
  const open = tasks.filter((t) => !t.done);
  const needsTasks = value.riskLevel !== 'Low';
  const approvalPending = detail?.approval?.status === 'pending';

  const resolved = prFinished && !approvalPending && !open.length && (!needsTasks || tasks.length > 0);
  if (!resolved) return { issueKey, closed: false, openMitigations: open.map((t) => t.key), prFinished, approvalPending };

  await saveRippleAnalysis(issueKey, { ...value, analysisStatus: 'closed' });
  await setReviewLabel(issueKey, false);
  await addIssueComment(issueKey, 'Ripple impact cycle closed: the pull request is finished and all required mitigation work is done.');
  return { issueKey, closed: true };
};

// Replaces index.onIssueUpdated in the manifest. Re-checks the cycle when a mitigation task changes.
export const onIssueUpdatedEvent = async (event) => {
  if (event.selfGenerated) return;
  const issueKey = event.issue?.key;
  if (!issueKey) return;

  try {
    const issue = await getIssueDetails(issueKey);
    if (!issue?.labels.includes('ripple-mitigation')) return;
    for (const link of issue.links) {
      if (link.key) await evaluateCycle(link.key);
    }
  } catch (error) {
    console.error('Ripple could not process the issue update:', error);
  }
};

// =============================================================================
// Pipeline orchestration
// =============================================================================
// Orchestrates phases 2-8 for one pull request event.

const slimPage = (p) => ({
  id: p.id,
  title: p.title,
  url: p.url,
  space: p.space,
  matchedComponent: p.matchedComponent,
  lastModified: p.lastUpdated,
  stale: p.stale
});

const analyzeIssue = async (issueKey, { context, code, componentMap, eventKey, gaps }) => {
  const issue = await getIssueDetails(issueKey); // 34-38
  if (!issue) return { issueKey, status: 'skipped', reason: 'Issue not found in this Jira site.' };

  const [previous, previousDetail] = await Promise.all([
    getRippleValue(issueKey),
    getIssueProperty(issueKey, DETAIL_PROPERTY)
  ]);

  const evidence = buildEvidence(context, previous?.evidence);
  const base = scoreEvidence(evidence); // rules from index.js
  const pr = evidence.pullRequest;
  const components = code.components.length ? code.components.map((c) => c.name) : base.affectedComponents;

  const jira = await collectJiraEvidence({ issueKey, issue, components, pr }); // 34-38
  const docs = await collectConfluenceEvidence({ components, pr, apiOrSchemaChange: code.api || code.schema }); // 39-45
  const candidates = buildCandidateEvidence({ jira, docs }); // 46
  const graph = await getTeamworkRelationships({ issueKey, issue, components, jira, docs, pr }); // 47-52
  // 53: everything is now consolidated in jira, docs, graph and candidates
  const impact = buildImpact({ pr, code, components, graph, docs, issue, componentMap }); // 54-65

  const history = await readHistory(components);
  const risk = computeRisk({ baseFactors: base.riskFactors, impact, history }); // 77-86
  const approval = decideApproval(risk, previousDetail?.approval, previous?.riskScore); // 87-90

  await saveRippleAnalysis(issueKey, {
    riskScore: risk.riskScore,
    riskLevel: risk.riskLevel,
    riskFactors: risk.riskFactors,
    affectedComponents: components,
    pullRequest: { id: pr.id, title: pr.title, url: pr.url, state: pr.state },
    analysisStatus: approval.status === 'pending' ? 'pending-approval' : 'complete',
    evidence,
    documentation: {
      available: docs.available,
      reason: docs.reason,
      pages: docs.pages.map(slimPage),
      searchedAt: docs.searchedAt
    },
    owners: {
      assignee: issue.assignee?.displayName ?? null,
      reporter: issue.reporter?.displayName ?? null,
      prAuthor: pr.author ?? null,
      reviewers: pr.reviewers || [],
      teams: impact.teams
    },
    mitigationsCreated: previous?.mitigationsCreated ?? 0
  });

  const report = await finalizeReport({ issueKey, issue, pr, risk, code, impact, docs, approval, previousDetail }); // 91-97

  await putIssueProperty(issueKey, DETAIL_PROPERTY, fitToLimit({
    runs: (previousDetail?.runs || 0) + 1, // 99: every PR event re-runs this whole function
    lastEvent: eventKey,
    analyzedAt: new Date().toISOString(),
    prState: pr.state,
    dimensions: risk.dimensions,
    codeAnalysis: code.summary,
    impact: impact.summary,
    candidateEvidenceCount: candidates.length,
    approval,
    collectionGaps: [...gaps, ...jira.gaps],
    lastComment: report.lastComment,
    mitigation: report.mitigation
  }));
  await putIssueProperty(issueKey, ROVO_INPUT_PROPERTY, fitToLimit(impact.rovoInput));
  await recordHistory(components, risk.riskScore);

  return {
    issueKey,
    status: 'analyzed',
    riskScore: risk.riskScore,
    riskLevel: risk.riskLevel,
    approval: approval.status,
    mitigation: report.mitigation?.key || null,
    graphSource: graph.source,
    documentationAvailable: docs.available
  };
};

const analyzePullRequest = async (job) => {
  const { workspace, repoSlug, repositoryId, prId, eventKey, issueKey } = job;

  const { context, rawDiff, gaps } = await getPullRequestContext({ workspace, repoSlug, prId, repositoryId }); // 18-24
  const pr = context.pullRequest;

  const keys = issueKey
    ? [issueKey]
    : extractIssueKeys(pr.title, pr.sourceBranch, pr.description, ...(context.commits?.commits || []).map((c) => c.message)).slice(0, 3);

  if (!keys.length) {
    return { prId, status: 'skipped', reason: 'No Jira issue key found in the PR title, branch, description or commits.' };
  }

  await kvSet(`snapshot:${workspace}/${repoSlug}/${prId}`, {
    // 25
    updatedOn: pr.updatedOn,
    state: pr.state,
    eventKey,
    keys,
    savedAt: new Date().toISOString()
  });

  const componentMap = loadComponentMap();
  const code = analyzeCode({
    files: context.changedFiles?.files,
    rawDiff,
    pullRequest: pr,
    commits: context.commits?.commits || [],
    hasMoreFiles: context.changedFiles?.hasMore,
    componentMap
  }); // 26-33
  if (rawDiff) context.diffSignals = code.diffSignals;

  const results = [];
  for (const key of keys) {
    try {
      results.push(await analyzeIssue(key, { context, code, componentMap, eventKey, gaps }));
    } catch (error) {
      console.error(`Ripple analysis failed for ${key}:`, error);
      results.push({ issueKey: key, status: 'failed', reason: error.message });
    }
  }
  return { prId, status: 'processed', results };
};

export const runPipeline = async (job) => {
  let prIds = job.prId ? [job.prId] : [];

  if (!prIds.length && job.commitHash) {
    prIds = (await findPullRequestsForCommit(job.workspace, job.repoSlug, job.commitHash)).slice(0, 3);
  }
  if (!prIds.length) return { status: 'skipped', reason: 'No open pull request found for this event.' };

  const results = [];
  for (const prId of prIds) results.push(await analyzePullRequest({ ...job, prId }));
  return { status: 'processed', results };
};

// 99: re-run from what is stored for the work item (for example after docs change).
export const reanalyzeIssue = async (issueKey) => {
  const value = await getRippleValue(issueKey);
  const pr = value?.evidence?.pullRequest;
  if (!pr?.id || !pr.workspaceId || !pr.repositorySlug) {
    throw new Error(`No stored pull request reference for ${issueKey}.`);
  }
  return runPipeline({
    eventKey: 'manual:reanalyze',
    workspace: pr.workspaceId,
    repoSlug: pr.repositorySlug,
    repositoryId: pr.repositoryId,
    prId: pr.id,
    issueKey
  });
};

// =============================================================================
// Bitbucket webhook receiver, queue consumer and helper webtriggers (steps 11-17)
// =============================================================================
// Phase 2 (steps 11-17): receive Bitbucket events, validate, de-duplicate and queue them.
// The queue consumer runs the pipeline, so Bitbucket gets a fast answer.

const queue = new Queue({ key: 'ripple-pr-events' });

const PR_EVENTS = new Set([
  'pullrequest:created',
  'pullrequest:updated',
  'pullrequest:approved',
  'pullrequest:unapproved',
  'pullrequest:changes_request_created',
  'pullrequest:changes_request_removed',
  'pullrequest:fulfilled',
  'pullrequest:rejected',
  'pullrequest:comment_created',
  'pullrequest:comment_updated'
]);
const STATUS_EVENTS = new Set(['repo:commit_status_created', 'repo:commit_status_updated']);

const reply = (statusCode, payload) => ({
  statusCode,
  headers: { 'Content-Type': ['application/json'] },
  body: JSON.stringify(payload)
});

const header = (request, name) => request.headers?.[name.toLowerCase()]?.[0];

// 13: Bitbucket signs the body with the webhook secret (X-Hub-Signature: sha256=...).
const validSignature = (rawBody, signature) => {
  const secret = process.env.BITBUCKET_WEBHOOK_SECRET;
  if (!secret || !signature) return false;
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(rawBody || '').digest('hex')}`;
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

export const bitbucketWebhook = async (request) => {
  if (request.method !== 'POST') return reply(405, { error: 'Method Not Allowed' });

  if (!validSignature(request.body, header(request, 'x-hub-signature'))) {
    console.warn('Rejected Bitbucket webhook: bad or missing signature.');
    return reply(401, { error: 'Unauthorized' });
  }

  let payload; // 14
  try {
    payload = JSON.parse(request.body || '{}');
  } catch {
    return reply(400, { error: 'Body must be valid JSON.' });
  }

  const eventKey = header(request, 'x-event-key');
  if (!PR_EVENTS.has(eventKey) && !STATUS_EVENTS.has(eventKey)) {
    return reply(200, { status: 'ignored', reason: `Unsupported event: ${eventKey}` }); // 17
  }

  // 15: Bitbucket retries a delivery with the same request UUID.
  const deliveryId = header(request, 'x-request-uuid');
  const deliveryKey = deliveryId ? `delivery:${deliveryId}` : null;
  if (deliveryKey && (await kvGet(deliveryKey))) return reply(200, { status: 'duplicate' });

  // 16
  const fullName = payload.repository?.full_name || '';
  const [workspace, repoSlug] = fullName.split('/');
  if (!workspace || !repoSlug) return reply(400, { error: 'Could not identify the workspace and repository.' });

  const prId = payload.pullrequest?.id;
  const commitHash = payload.commit_status?.commit?.hash;
  if (!prId && !commitHash) return reply(200, { status: 'ignored', reason: 'No pull request or commit in the event.' });

  await queue.push({ eventKey, workspace, repoSlug, repositoryId: payload.repository?.uuid, prId, commitHash });
  if (deliveryKey) await kvSet(deliveryKey, { at: new Date().toISOString() });

  return reply(202, { status: 'queued', eventKey, workspace, repoSlug, prId: prId || null });
};

// Queue consumer (manifest: consumer ripple-pr-consumer, method "process").
const prWorker = new Resolver();
prWorker.define('process', async ({ payload }) => {
  try {
    const result = await runPipeline(payload);
    console.log('Ripple pipeline finished:', JSON.stringify(result));
  } catch (error) {
    // Not rethrown: a retry would re-run side effects such as comments.
    console.error('Ripple pipeline failed:', error);
  }
});
export const prEventWorker = prWorker.getDefinitions();

// -----------------------------------------------------------------------------
// Authenticated helper webtriggers (same WEBTRIGGER_AUTH header as index.js)
// -----------------------------------------------------------------------------

const authorized = (request) =>
  Boolean(process.env.WEBTRIGGER_AUTH) && request.headers?.authorization?.[0] === process.env.WEBTRIGGER_AUTH;

const guarded = (handler) => async (request) => {
  if (!authorized(request)) return reply(401, { error: 'Unauthorized' });
  if (request.method !== 'POST') return reply(405, { error: 'Method Not Allowed' });
  let body;
  try {
    body = JSON.parse(request.body || '{}');
  } catch {
    return reply(400, { error: 'Body must be valid JSON.' });
  }
  try {
    return reply(200, await handler(body));
  } catch (error) {
    return reply(400, { error: error.message });
  }
};

// Body: { issueKey, decision: "approved" | "rejected", approver, note? }  (step 90)
export const approveImpactTrigger = guarded(approveImpact);

// Body: { issueKey }  (step 99)
export const reanalyzeTrigger = guarded(async ({ issueKey }) => {
  validateIssueKey(issueKey);
  return reanalyzeIssue(issueKey);
});