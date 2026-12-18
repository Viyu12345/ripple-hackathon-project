import React, { createContext, useContext, useEffect, useState } from 'react';
import ForgeReconciler, {
  Text,
  Heading,
  Stack,
  Inline,
  Box,
  Button,
  Textfield,
  TextArea,
  SectionMessage,
  Spinner,
  CodeBlock,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Forge UI Kit inputs pass the change *event* to onChange, not the value.
const bind = setter => event => setter(event.target.value);

const ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9_]*-\d+$/;
const normalizeKey = value => (value || '').trim().toUpperCase();
const isValidKey = value => ISSUE_KEY_PATTERN.test(normalizeKey(value));

const isValidScore = value => {
  if (!String(value).trim()) return false;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 100;
};

const toJsonText = value => {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
};

// ---------------------------------------------------------------------------
// Presentational components (defined OUTSIDE App so they keep their identity
// between renders; otherwise every keystroke remounts them and resets state)
// ---------------------------------------------------------------------------

const ActionContext = createContext({
  loading: '',
  results: {},
  runAction: async () => {},
});

const Result = ({ result }) => {
  if (!result) return null;

  // A report is long multi-line text, so show it as text instead of an escaped JSON string.
  const reportText =
    result.success && typeof result.data?.report === 'string' ? result.data.report : null;
  const shown = result.success
    ? reportText
      ? { ...result.data, report: undefined }
      : result.data
    : result.error;

  return (
    <Box padding="space.150" backgroundColor="color.background.neutral">
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center">
          <Text weight="bold">Response</Text>
          <Text color={result.success ? 'color.text.success' : 'color.text.danger'}>
            {result.success ? 'Success' : 'Failed'}
          </Text>
        </Inline>
        <CodeBlock language="json" text={toJsonText(shown)} />
        {reportText ? <CodeBlock language="text" text={reportText} /> : null}
      </Stack>
    </Box>
  );
};

const ActionButton = ({
  name,
  action,
  payload,
  label,
  disabled = false,
  appearance = 'primary',
  showResult = true,
}) => {
  const { loading, results, runAction } = useContext(ActionContext);
  const isRunning = loading === name;

  return (
    <Stack space="space.100">
      <Inline space="space.100" alignBlock="center">
        <Button
          appearance={appearance}
          isDisabled={loading !== '' || disabled}
          onClick={() => runAction(name, action, payload)}
        >
          {isRunning ? 'Running...' : label}
        </Button>
        {isRunning && <Spinner />}
      </Inline>
      {showResult ? <Result result={results[name]} /> : null}
    </Stack>
  );
};

const Section = ({ title, description, children }) => (
  <Box padding="space.200" backgroundColor="color.background.neutral">
    <Stack space="space.150">
      <Heading size="large">{title}</Heading>
      {description ? <Text>{description}</Text> : null}
      {children}
    </Stack>
  </Box>
);

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

const App = () => {
  const context = useProductContext();
  const issueKey = context?.extension?.issue?.key || '';
  const projectKey = context?.extension?.project?.key || 'BLAS';

  const [selectedIssue, setSelectedIssue] = useState(issueKey);
  const [sourceIssue, setSourceIssue] = useState(issueKey);
  const [targetIssue, setTargetIssue] = useState('');
  const [comment, setComment] = useState('');
  const [feedbackSummary, setFeedbackSummary] = useState('');
  const [feedbackDetails, setFeedbackDetails] = useState('');
  const [riskScore, setRiskScore] = useState('85');
  const [riskLevel, setRiskLevel] = useState('High');
  const [pullRequest, setPullRequest] = useState('PR-42');
  const [components, setComponents] = useState('Payment, Checkout');

  const [jql, setJql] = useState(`project = ${projectKey} ORDER BY created DESC`);
  const [updateSummary, setUpdateSummary] = useState('');
  const [updateDescription, setUpdateDescription] = useState('');
  const [updateAssignee, setUpdateAssignee] = useState('');
  const [updatePriority, setUpdatePriority] = useState('');

  // Report, approval and re-analysis
  const [reviewIssue, setReviewIssue] = useState(issueKey);
  const [reviewNote, setReviewNote] = useState('');

  const [loading, setLoading] = useState('');
  const [results, setResults] = useState({});

  // The product context can arrive after first render, so sync when it does.
  useEffect(() => {
    if (issueKey) {
      setSelectedIssue(issueKey);
      setSourceIssue(issueKey);
      setReviewIssue(issueKey);
    }
  }, [issueKey]);

  useEffect(() => {
    setJql(`project = ${projectKey} ORDER BY created DESC`);
  }, [projectKey]);

  const runAction = async (name, action, payload) => {
    try {
      setLoading(name);
      const data = await invoke(action, payload);
      setResults(previous => ({
        ...previous,
        [name]: { success: true, data },
      }));
    } catch (error) {
      setResults(previous => ({
        ...previous,
        [name]: { success: false, error: error?.message || String(error) },
      }));
    } finally {
      setLoading('');
    }
  };

  const sourceKey = normalizeKey(sourceIssue);
  const targetKey = normalizeKey(targetIssue);
  const selectedKey = normalizeKey(selectedIssue);
  const reviewKey = normalizeKey(reviewIssue);

  const sourceValid = isValidKey(sourceIssue);
  const targetValid = isValidKey(targetIssue);
  const selectedValid = isValidKey(selectedIssue);
  const reviewValid = isValidKey(reviewIssue);

  const updateFields = {
    ...(updateSummary.trim() ? { summary: updateSummary.trim() } : {}),
    ...(updateDescription.trim() ? { description: updateDescription.trim() } : {}),
    ...(updateAssignee.trim() ? { assigneeAccountId: updateAssignee.trim() } : {}),
    ...(updatePriority.trim() ? { priorityName: updatePriority.trim() } : {}),
  };

  return (
    <ActionContext.Provider value={{ loading, results, runAction }}>
      <Stack space="space.300">
        <Heading size="xlarge">Ripple Control Center</Heading>
        <Text color="color.text.subtle">
          Manage Jira integrations, run impact queries, and inspect Ripple responses.
        </Text>

        {!issueKey && (
          <SectionMessage appearance="information">
            <Text>
              Open a Jira issue to fill in its key automatically, or enter an issue key manually.
              Project context defaults to {projectKey}.
            </Text>
          </SectionMessage>
        )}

        <Section
          title="1. Get Project Issues"
          description="Retrieve the latest issues in this Jira project."
        >
          <ActionButton
            name="getIssues"
            action="runGetIssues"
            payload={{ projectKey }}
            label="Fetch Project Issues"
          />
        </Section>

        <Section title="2. JQL Search" description="Run a custom Jira Query Language search.">
          <TextArea label="JQL query" value={jql} onChange={bind(setJql)} />
          <ActionButton
            name="jqlSearch"
            action="runSearchIssues"
            payload={{ jql, projectKey, maxResults: 50 }}
            label="Run JQL Search"
            disabled={!jql.trim()}
          />
        </Section>

        <Section title="3. Read Comments">
          <Textfield label="Issue Key" value={sourceIssue} onChange={bind(setSourceIssue)} />
          <ActionButton
            name="readComments"
            action="runReadComments"
            payload={{ issueKey: sourceKey }}
            label="Fetch Comments"
            disabled={!sourceValid}
          />
        </Section>

        <Section title="4. Add Comment">
          <Textfield label="Issue Key" value={sourceIssue} onChange={bind(setSourceIssue)} />
          <TextArea label="Comment" value={comment} onChange={bind(setComment)} />
          <ActionButton
            name="addComment"
            action="runAddComment"
            payload={{ issueKey: sourceKey, details: comment }}
            label="Create Comment"
            disabled={!sourceValid || !comment.trim()}
          />
        </Section>

        <Section title="5. Create Feedback Issue">
          <Textfield
            label="Summary"
            value={feedbackSummary}
            onChange={bind(setFeedbackSummary)}
          />
          <TextArea
            label="Details"
            value={feedbackDetails}
            onChange={bind(setFeedbackDetails)}
          />
          <ActionButton
            name="createFeedback"
            action="runCreateFeedback"
            payload={{ summary: feedbackSummary, details: feedbackDetails, rating: 5 }}
            label="Create Feedback Issue"
            disabled={!feedbackSummary.trim()}
          />
        </Section>

        <Section title="6. Create Issue Link">
          <Textfield label="Source Issue" value={sourceIssue} onChange={bind(setSourceIssue)} />
          <Textfield label="Target Issue" value={targetIssue} onChange={bind(setTargetIssue)} />
          <ActionButton
            name="createIssueLink"
            action="runCreateIssueLink"
            payload={{ sourceIssue: sourceKey, targetIssue: targetKey, linkType: 'Relates' }}
            label="Link Issues"
            disabled={!sourceValid || !targetValid || sourceKey === targetKey}
          />
        </Section>

        <Section
          title="7. Save Ripple Analysis"
          description="Manual override. Normal analyses are created automatically from Bitbucket pull request events."
        >
          <Textfield label="Issue Key" value={selectedIssue} onChange={bind(setSelectedIssue)} />
          <Textfield
            label="Risk Score (0-100)"
            value={riskScore}
            onChange={bind(setRiskScore)}
          />
          <Textfield label="Risk Level" value={riskLevel} onChange={bind(setRiskLevel)} />
          <Textfield label="Pull Request" value={pullRequest} onChange={bind(setPullRequest)} />
          <Textfield
            label="Affected Components (comma separated)"
            value={components}
            onChange={bind(setComponents)}
          />
          <ActionButton
            name="saveAnalysis"
            action="runSaveRippleAnalysis"
            payload={{
              issueKey: selectedKey,
              analysis: {
                riskScore: Number(riskScore),
                riskLevel: riskLevel.trim(),
                pullRequest: pullRequest.trim(),
                affectedComponents: components
                  .split(',')
                  .map(value => value.trim())
                  .filter(Boolean),
                analysisStatus: 'Completed',
              },
            }}
            label="Save Analysis"
            disabled={!selectedValid || !isValidScore(riskScore) || !riskLevel.trim()}
          />
        </Section>

        <Section title="8. Get Ripple Analysis">
          <Textfield label="Issue Key" value={selectedIssue} onChange={bind(setSelectedIssue)} />
          <ActionButton
            name="getAnalysis"
            action="runGetRippleAnalysis"
            payload={{ issueKey: selectedKey }}
            label="Retrieve Analysis"
            disabled={!selectedValid}
          />
        </Section>

        <Section
          title="9. Update Jira Issue"
          description="Update supported Jira fields on an existing issue. Leave fields blank to keep them unchanged."
        >
          <Textfield label="Issue Key" value={selectedIssue} onChange={bind(setSelectedIssue)} />
          <Textfield
            label="New Summary"
            value={updateSummary}
            onChange={bind(setUpdateSummary)}
          />
          <TextArea
            label="New Description"
            value={updateDescription}
            onChange={bind(setUpdateDescription)}
          />
          <Textfield
            label="Assignee Account ID"
            value={updateAssignee}
            onChange={bind(setUpdateAssignee)}
          />
          <Textfield
            label="Priority Name (for example, High)"
            value={updatePriority}
            onChange={bind(setUpdatePriority)}
          />
          <ActionButton
            name="updateIssue"
            action="runUpdateIssue"
            payload={{ issueKey: selectedKey, fields: updateFields }}
            label="Update Jira Issue"
            disabled={!selectedValid || Object.keys(updateFields).length === 0}
          />
        </Section>

        <Section
          title="10. Project Impact Dashboard"
          description="Summarize stored Ripple risk analysis across the project."
        >
          <Text>Project: {projectKey}</Text>
          <ActionButton
            name="projectImpact"
            action="getProjectImpact"
            payload={{ projectKey }}
            label="Load Project Impact"
          />
        </Section>

        <Section
          title="11. Impact Report"
          description="The full report from the last analysis: risk dimensions, approval state, mitigation task and what could not be collected."
        >
          <Textfield label="Issue Key" value={reviewIssue} onChange={bind(setReviewIssue)} />
          <ActionButton
            name="getReport"
            action="runGetReport"
            payload={{ issueKey: reviewKey }}
            label="Load Impact Report"
            disabled={!reviewValid}
          />
        </Section>

        <Section
          title="12. Review and Approval"
          description="High-risk changes wait here for a human decision before mitigation work is created. The decision is recorded under your account."
        >
          <Textfield label="Issue Key" value={reviewIssue} onChange={bind(setReviewIssue)} />
          <TextArea
            label="Note (optional)"
            value={reviewNote}
            onChange={bind(setReviewNote)}
          />
          <Inline space="space.200">
            <ActionButton
              name="approveImpact"
              action="runApproveImpact"
              payload={{ issueKey: reviewKey, decision: 'approved', note: reviewNote }}
              label="Approve"
              disabled={!reviewValid}
            />
            <ActionButton
              name="rejectImpact"
              action="runApproveImpact"
              payload={{ issueKey: reviewKey, decision: 'rejected', note: reviewNote }}
              label="Reject"
              appearance="danger"
              disabled={!reviewValid}
            />
          </Inline>
        </Section>

        <Section
          title="13. Mitigation and Re-analysis"
          description="Track the mitigation tasks linked to a work item, close the impact cycle when everything is resolved, or re-run the analysis from the stored pull request."
        >
          <Textfield label="Issue Key" value={reviewIssue} onChange={bind(setReviewIssue)} />
          <ActionButton
            name="trackMitigation"
            action="runTrackMitigation"
            payload={{ issueKey: reviewKey }}
            label="Track Mitigation Tasks"
            disabled={!reviewValid}
          />
          <ActionButton
            name="evaluateCycle"
            action="runEvaluateCycle"
            payload={{ issueKey: reviewKey }}
            label="Close Cycle If Resolved"
            appearance="default"
            disabled={!reviewValid}
          />
          <ActionButton
            name="reanalyze"
            action="runReanalyze"
            payload={{ issueKey: reviewKey }}
            label="Re-run Analysis"
            appearance="default"
            disabled={!reviewValid}
          />
        </Section>
      </Stack>
    </ActionContext.Provider>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
