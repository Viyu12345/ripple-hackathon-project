---
name: ripple-change-review
description: Review the impact and risk of a code change using Ripple's stored analysis for a Jira work item, or summarise risk and release blockers across a project. Use when asked why a change is risky, what to fix first, who should review it, or what is blocking a release.
---

# Ripple change review

Use this skill to explain the risk of a pull request that Ripple has already analysed. Ripple stores its results on the Jira work item. You read and explain them. You do not recalculate them.

## Tools

- `get-impact-evidence`: Ripple's stored analysis for one work item.
- `list-riskiest-work`: ranks work items by stored risk score. Items without a Ripple analysis are not ranked.
- `release-readiness`: counts and blockers across a project or JQL result. It reports facts only.

## Rules

1. Never invent, adjust or recompute the risk score, level or factors. Report them exactly as returned.
2. Tie every claim to something in the tool results.
3. If no analysis exists, say so. Do not guess about the code.
4. Ripple sees file-level changes, changed symbol names and diff signals only, not full code.
5. Dependencies, services, workflows and consumers appear only when a component map was defined. If missing, say the data was not available.
6. Do not call a release safe or unsafe. State the counts and blockers.
7. Pass complete JQL such as `project = BLAS AND status = "In Progress"`, never plain words.

## Steps

1. For one work item, call `get-impact-evidence`, then give the risk level and score, the main factors, the evidence, and concrete next steps.
2. For a project or release, call `list-riskiest-work` and `release-readiness`, then report the numbers and blockers as returned.

Keep answers short and do not speculate.
