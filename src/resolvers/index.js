// -----------------------------------------------------------------------------
// UI resolvers: the backend functions the Jira issue panel calls through
// invoke() from @forge/bridge. The panel itself is src/frontend/index.jsx.
//
// All business logic lives in ../index.js. This file only validates the input
// from the panel and calls those functions.
// -----------------------------------------------------------------------------

import api, { route } from '@forge/api';
import Resolver from '@forge/resolver';
import {
  validateIssueKey,
  searchJiraIssues,
  addIssueComment,
  createFeedbackWorkItem,
  createIssueLink,
  getRippleValue,
  saveRippleAnalysis,
  getRippleAnalysis,
  updateJiraIssue,
  listProjectRisk,
  getIssueProperty,
  REPORT_PROPERTY,
  DETAIL_PROPERTY,
  approveImpact,
  trackMitigation,
  evaluateCycle,
  reanalyzeIssue
} from '../index';

const resolver = new Resolver();

resolver.define('runGetIssues', async ({ payload }) => {
  return searchJiraIssues({
    projectKey: payload?.projectKey || 'BLAS',
    maxResults: 20
  });
});

resolver.define('runSearchIssues', async ({ payload }) => {
  return searchJiraIssues({
    projectKey: payload?.projectKey,
    jql: payload?.jql,
    maxResults: payload?.maxResults
  });
});

resolver.define('runReadComments', async ({ payload }) => {
  validateIssueKey(payload?.issueKey);

  const response = await api.asApp().requestJira(
    route`/rest/api/3/issue/${payload.issueKey}/comment?maxResults=50`
  );

  if (!response.ok) {
    throw new Error(`Reading comments failed: ${await response.text()}`);
  }

  const data = await response.json();

  return {
    issueKey: payload.issueKey,
    total: data.total,
    comments: data.comments || []
  };
});

resolver.define('runAddComment', async ({ payload }) => {
  validateIssueKey(payload?.issueKey);

  if (typeof payload?.details !== 'string' || !payload.details.trim()) {
    throw new Error('Comment details are required.');
  }

  await addIssueComment(payload.issueKey, payload.details);

  return {
    success: true,
    issueKey: payload.issueKey,
    message: 'Comment created successfully'
  };
});

resolver.define('runCreateFeedback', async ({ payload }) => {
  if (typeof payload?.summary !== 'string' || !payload.summary.trim()) {
    throw new Error('Feedback summary is required.');
  }

  const result = await createFeedbackWorkItem({
    body: JSON.stringify({
      summary: payload.summary,
      details: payload.details || '',
      rating: payload.rating
    })
  });

  if (result.status >= 400) {
    throw new Error(result.message);
  }

  return {
    success: true,
    message: result.message
  };
});

resolver.define('runCreateIssueLink', async ({ payload }) => {
  validateIssueKey(payload?.sourceIssue);
  validateIssueKey(payload?.targetIssue);

  return createIssueLink(
    payload.sourceIssue,
    payload.targetIssue,
    payload.linkType || 'Relates'
  );
});

resolver.define('runSaveRippleAnalysis', async ({ payload }) => {
  validateIssueKey(payload?.issueKey);

  if (!payload?.analysis || typeof payload.analysis !== 'object') {
    throw new Error('Analysis data is required.');
  }

  // Merge so saving from the form doesn't wipe stored evidence or documentation.
  const existing = (await getRippleValue(payload.issueKey)) || {};
  await saveRippleAnalysis(payload.issueKey, { ...existing, ...payload.analysis });

  return {
    success: true,
    issueKey: payload.issueKey
  };
});

resolver.define('runGetRippleAnalysis', async ({ payload }) => {
  validateIssueKey(payload?.issueKey);
  return getRippleAnalysis(payload.issueKey);
});

resolver.define('runUpdateIssue', async ({ payload }) => {
  return updateJiraIssue(payload?.issueKey, payload?.fields || {});
});

// -----------------------------------------------------------------------------
// Project impact dashboard
// -----------------------------------------------------------------------------

resolver.define('getProjectImpact', async ({ payload }) => {
  const projectKey = payload?.projectKey;
  if (!projectKey || !/^[A-Z][A-Z0-9_]*$/.test(projectKey)) {
    throw new Error('Invalid project key');
  }
  const r = await listProjectRisk({ projectKey, limit: 50 });
  return {
    projectKey,
    totalIssues: r.analyzed,
    highRisk: r.counts.high,
    mitigations: r.issues.reduce((t, i) => t + i.mitigationsCreated, 0),
    issues: r.issues
  };
});
// -----------------------------------------------------------------------------
// Report, approval, mitigation tracking and re-analysis (UI actions)
// -----------------------------------------------------------------------------

resolver.define('runGetReport', async ({ payload }) => {
  validateIssueKey(payload?.issueKey);

  const [report, detail] = await Promise.all([
    getIssueProperty(payload.issueKey, REPORT_PROPERTY),
    getIssueProperty(payload.issueKey, DETAIL_PROPERTY)
  ]);

  if (!report && !detail) {
    return { found: false, message: `No Ripple report exists for ${payload.issueKey} yet.` };
  }

  return {
    found: true,
    generatedAt: report?.generatedAt,
    riskScore: report?.riskScore,
    riskLevel: report?.riskLevel,
    approval: detail?.approval,
    pullRequestState: detail?.prState,
    runs: detail?.runs,
    dimensions: detail?.dimensions,
    mitigation: detail?.mitigation,
    collectionGaps: detail?.collectionGaps,
    report: report?.text
  };
});

// Optional: forge variables set RIPPLE_APPROVER_IDS "accountId1,accountId2"
// When set, only these people can approve or reject. When unset, anyone who
// can open the panel can.
resolver.define('runApproveImpact', async ({ payload, context }) => {
  const approvers = (process.env.RIPPLE_APPROVER_IDS || '').split(',').map((v) => v.trim()).filter(Boolean);
  if (approvers.length && !approvers.includes(context?.accountId)) {
    throw new Error('You are not on the list of people who can approve Ripple reviews.');
  }

  return approveImpact({
    issueKey: payload?.issueKey,
    decision: payload?.decision,
    approver: context?.accountId || 'unknown',
    note: String(payload?.note || '').slice(0, 500)
  });
});

resolver.define('runTrackMitigation', async ({ payload }) => {
  validateIssueKey(payload?.issueKey);
  return { issueKey: payload.issueKey, tasks: await trackMitigation(payload.issueKey) };
});

resolver.define('runEvaluateCycle', async ({ payload }) => {
  validateIssueKey(payload?.issueKey);
  return evaluateCycle(payload.issueKey);
});

resolver.define('runReanalyze', async ({ payload }) => {
  validateIssueKey(payload?.issueKey);
  return reanalyzeIssue(payload.issueKey);
});

export const handler = resolver.getDefinitions();
