# Ripple

Know what a pull request will break before you merge it. Ripple scores the impact of every Bitbucket change inside Jira.

Ripple is an Atlassian Forge app. When a Bitbucket pull request is opened or updated, Ripple finds the linked Jira work item, analyses the change, and attaches a risk score, a blast-radius map and a report to that work item. High-risk changes wait for a human decision before any mitigation work is created.

## What it does

- **Scores risk from 0 to 100** using fixed rules: file sensitivity (auth, payments, migrations, config, APIs), change size, missing tests, failed builds and review state. The same pull request always gets the same score, and every factor is listed.
- **Maps the blast radius:** changed components, components that depend on them, services, business workflows, API consumers, responsible teams, open related tickets, and Confluence pages that are missing, stale or out of date.
- **Asks for approval** on High-risk changes before mitigation tasks are created.
- **Creates mitigation tasks** with an owner, priority, due date and recommended actions, and closes the impact cycle when the pull request is finished and the tasks are done.
- **Three Rovo agents** explain the results in plain language:
  - **Ripple Impact Analyst:** why a change is risky, what to fix first, whether a release is ready.
  - **PR Link Checker:** whether a work item is linked to a pull request, and which work items are not.
  - **PR Cause Analyst:** whether a recent pull request could have caused a reported bug.
- **A control panel** on every Jira issue for the report, approval, mitigation tracking and re-analysis.

The score is deterministic. Rovo only explains it and is instructed never to recompute or adjust it.

## How it works

```
Bitbucket webhook -> verify signature -> skip duplicates -> queue
  -> collect pull request data (Bitbucket API)
  -> understand the code (file types, components, changed symbols)
  -> gather Jira and Confluence evidence
  -> map relationships and impact
  -> score risk
  -> approval gate (High risk only)
  -> report, comment, mitigation task, tracking, close
```

The stored results live in Jira issue properties on the work item (`ripple-impact`, `ripple-impact-detail`, `ripple-report`), so they can be read by the panel and by the Rovo agents.

The app also exposes read-only tools through a `rovo:mcp` module and ships a `ripple-change-review` Rovo skill. External MCP clients need a site admin to enable the tools under Atlassian Administration, Connected apps.

## Project structure

```
manifest.yml            Forge modules, Rovo agents and actions, permissions
src/index.js            All backend code: webhook, queue worker, analysis pipeline,
                        risk engine, reporting, Rovo action handlers, panel resolvers
src/frontend/index.jsx  Jira issue panel (Forge UI Kit)
package.json            Dependencies
```

## Requirements

- A Jira Cloud site where you are an admin, with a project and the `Task` issue type
- Confluence on the same site (optional, recommended)
- Rovo enabled on the site
- A Bitbucket Cloud workspace and repository
- Node.js and the Forge CLI: `npm install -g @forge/cli`, then `forge login`

See [Set up Forge](https://developer.atlassian.com/platform/forge/set-up-forge/) if you are new to Forge.

## Installation

### Option A: install from the link

Open the installation link provided with the submission and install it into your Jira site (and Confluence, if you want documentation matching). The Bitbucket token and webhook secret are app environment variables that only the app's developer can set, so to run the Bitbucket flow with your own repository, use Option B.

### Option B: deploy from source

```
npm install
forge register          # gives the app your own ID
forge lint
forge deploy
forge install           # choose Jira, then your site
```

If you change scopes or permissions later, redeploy and then run `forge install --upgrade`.

## Configuration

Set these in the app folder, then run `forge deploy`. Variables marked **encrypted** are stored securely.

| Variable | Required | What it is |
|---|---|---|
| `BITBUCKET_TOKEN` (encrypted) | Yes | Bitbucket repository or workspace access token with read access to repositories, pull requests and pipelines |
| `BITBUCKET_WEBHOOK_SECRET` (encrypted) | Yes | Any secret string. Use the same value in the Bitbucket webhook |
| `WEBTRIGGER_AUTH` (encrypted) | Yes | Value for the `Authorization` header on Ripple's helper webtriggers, for example `Basic <secret>`. If unset, those webtriggers reject every call |
| `MITIGATION_ISSUE_TYPE` | No | Issue type for mitigation tasks. Defaults to `Task` |
| `PR_ISSUE_TYPE` | No | Issue type for work items created from a pull request. Defaults to `Task` |
| `RIPPLE_APPROVER_IDS` | No | Comma-separated Atlassian account IDs allowed to approve or reject. If unset, anyone who can open the panel can |
| `RIPPLE_COMPONENT_MAP` | No | JSON describing components, owners, services, workflows and dependencies (see below) |
| `CONFLUENCE_SPACE_KEYS` | No | Comma-separated space keys to limit documentation searches |
| `FEEDBACK_PROJECT_KEY`, `FEEDBACK_ISSUE_TYPE_ID` | No | Target for the feedback form in the panel |
| `TEAMWORK_GRAPH_ENABLED`, `TEAMWORK_GRAPH_QUERY` | No | Optional Teamwork Graph lookup. Without them Ripple uses Jira and Confluence data |

Example:

```
forge variables set --encrypt BITBUCKET_TOKEN <token>
forge variables set --encrypt BITBUCKET_WEBHOOK_SECRET <secret>
forge variables set --encrypt WEBTRIGGER_AUTH "Basic <secret>"
forge variables set MITIGATION_ISSUE_TYPE Task
forge deploy
```

### Component map

The component map lets Ripple show dependent services, workflows and consumers. Without it Ripple still scores the change and lists changed components, but cannot show what depends on them.

```
forge variables set RIPPLE_COMPONENT_MAP '{
  "payments": {
    "paths": ["src/payments"],
    "owners": ["Payments Team"],
    "service": "payments-service",
    "dependsOn": ["ledger"],
    "workflows": ["Checkout"],
    "consumers": ["mobile-app"]
  },
  "ledger": {
    "paths": ["src/ledger"],
    "owners": ["Finance Platform"],
    "service": "ledger-service"
  }
}'
```

`dependsOn` lists what a component depends on. Ripple reverses it to find the components affected by a change.

For the NorthWind Shopping demo repository, use this map instead (team names are examples):

```
forge variables set RIPPLE_COMPONENT_MAP '{
  "api": {
    "paths": ["src/api"],
    "owners": ["Web Team"],
    "service": "shop-api",
    "workflows": ["Cart", "Checkout"],
    "consumers": ["storefront"]
  },
  "storefront": {
    "paths": ["app.js", "index.html"],
    "owners": ["Web Team"],
    "dependsOn": ["api"]
  }
}'
```

### Connect the Bitbucket webhook

1. Run `forge webtrigger list` and copy the URL for `ripple-webtrigger-bitbucket`.
2. In Bitbucket open the repository, then Repository settings, Webhooks, Add webhook.
3. Paste the URL and set the secret to your `BITBUCKET_WEBHOOK_SECRET` value.
4. Tick all pull request events and the commit status events, then save.

## Testing instructions for judges

Use the hosted demo site and demo repository described in the private testing instructions of the submission, or deploy from source (Option B) to use your own.

### Run the full flow

1. Install and configure the app (see above), including the webhook.
2. In Jira, create an issue in your project, for example `BLAS-1`.
3. In the repository, create a branch named `BLAS-1-test` and change a few files. To raise the score, change files under `src/payments/` and add no tests.
4. Open a pull request titled `BLAS-1 test change`. The Jira key in the title, branch name or description is what links the pull request to the work item.
5. Wait up to a minute.

### Demo scenario: a small change that breaks the cart

This uses the NorthWind Shopping demo repository.

1. In Jira, create a work item and note its key, for example `BLAS-2`.
2. From an up-to-date `main`, create the branch `BLAS-2-rename-cart-lines`.
3. In `src/api/routes.js`, in the `GET /api/cart` response, change `{ lines, totals: ... }` to `{ items: lines, totals: ... }`.
4. Commit, push and open a pull request titled `BLAS-2 rename cart lines to items`.

The storefront (`app.js`) still reads `lines`, so the cart breaks, while the existing tests still pass. Ripple flags the change to an API file with no tests, and with the component map above it shows the storefront in the blast radius. Ripple does not detect the broken field itself, so a reviewer needs to check the consumers it lists.

### What you should see on the work item

- A comment beginning "Ripple impact analysis" with the risk level, score and main factors.
- A `ripple-review` label for Medium or High risk.
- In the **Ripple** panel (in the Apps section on the right of the issue, or under the `...` menu), section 11 shows the full report.
- For High risk, section 12 shows the approval as pending. Click **Approve** and a mitigation task is created and linked to the work item.
- Remote links to matching Confluence pages, if any were found.
- In Rovo chat, choose **Ripple Impact Analyst** and ask "Why is BLAS-1 high risk?" The answer should quote the stored score and factors. Choose **PR Link Checker** and ask "Is BLAS-1 linked to a pull request?"

Re-pushing to the branch re-runs the analysis. Section 13 of the panel can also track mitigation tasks, close the cycle once everything is resolved, or re-run the analysis.

### Test without Bitbucket

This checks the panel and the agents, but not the Bitbucket pipeline.

1. Open the panel on any issue.
2. In section 7, save a test analysis with a score and some components.
3. Use sections 8, 11 and 13 to read it back.
4. Ask the Rovo agents about that issue.

### Troubleshooting

| Symptom | Likely cause |
|---|---|
| Webhook shows `401` in Bitbucket's request history | The webhook secret does not match `BITBUCKET_WEBHOOK_SECRET` |
| Webhook shows `202` but nothing appears in Jira | The pull request title, branch and description contain no Jira key, or `BITBUCKET_TOKEN` is missing or lacks access |
| Analysis runs but no mitigation task appears | The risk is High and approval is still pending, or the project has no issue type named in `MITIGATION_ISSUE_TYPE` |
| The panel is not visible on the issue | The app is not installed on Jira, or the page needs a hard refresh |
| Documentation is empty | Confluence is not installed on the site, or no pages match the component names |

Check the app logs with `forge logs --since 15m`.

## Limitations

- Ripple analyses file-level changes, changed symbol names and diff signals. It does not read or understand full code, and the agents say so.
- Only pull requests that have been sent to Ripple and tied to a Jira key are searched by the PR Cause Analyst. "None found" does not prove no pull request is responsible.
- Dependencies, services, workflows and consumers appear only if `RIPPLE_COMPONENT_MAP` defines them.
- Some panel actions run with the app's permissions, not the viewer's. Use `RIPPLE_APPROVER_IDS` to limit who can approve.
- The Teamwork Graph lookup is optional and needs a query you confirm against your site's schema.

## Development

```
forge lint              # check the manifest and code
forge deploy            # deploy to the development environment
forge install --upgrade # needed after scope or permission changes
forge tunnel            # run locally with hot reload
forge logs --since 15m  # recent app logs
```

## Built with

Atlassian Forge, Forge UI Kit (`@forge/react`), Forge Resolver, Forge Events, Forge Key-Value Storage, Rovo agents and actions, Jira Cloud REST API, Confluence Cloud REST API, Bitbucket Cloud REST API and webhooks, JavaScript, Node.js.

See [developer.atlassian.com/platform/forge](https://developer.atlassian.com/platform/forge) for Forge documentation.
