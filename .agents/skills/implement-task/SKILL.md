---
name: implement-task
description: Coordinates an Outpost product change from request through review. Use when the user asks to implement, fix, or change Outpost behavior. Do not use for a read-only question or for repository agent setup.
---

# Implement a task

Work in the primary conversation. Delegate only when the change is cross-cutting, risky, or naturally parallel. A one-file edit does not need every specialist.

1. Understand the request and the approved item in `docs/backlog.md`. That requirement guides the change. An unapproved backlog row is not a task.
2. Identify the ADR or contract and the acceptance check. Code is current behavior. The ADR is intended behavior. Escalate contradictions that would change the design.
3. Select specialists from `.cursor/agents/`. Skip delegation when you can do the change safely in this conversation.
4. Plan dependencies and file ownership. Two agents must not write the same files.
5. Implement only the requested paths. Do not fix unrelated backlog items.
6. Cover the applicable flow with tests, then validate the stated acceptance criteria. Use Node 20 and `npm run validate` for a behavior change. Use `.agents/skills/artifact-validation/SKILL.md` when the change crosses a published entry. A green source suite does not satisfy criteria that name `dist/` or an installed package.
7. Delegate `technical-reviewer` for an independent read-only review before the task is done. Do not review your own change by role-play in this context.
8. Address findings that the reviewer tied to the requested behavior. Do not expand scope.
9. Keep the docs that describe the change true (README, AGENTS.md, contributing, architecture, TDR, providers, backlog, engineering memory, changelog, examples, and skills). The orchestrator coordinates that work. The implementer updates the affected docs in the same change. The technical-reviewer audits the claims and links and reports gaps before the task is done. Consult the architect when a contract or ADR is involved. Do not rewrite unrelated docs or record session ids, host paths, or private evidence. Include `CHANGELOG.md` under `## [Unreleased]` when the behavior a consumer can observe changes.
10. Present the diff, the checks you ran, and the risks you did not close.

Ask the human before an architectural change, a new security or privacy behavior, a public API or export change, a dependency or CI change, or any commit, push, or release.

Do not commit or push unless the user asked. When the human asks for a pull request, the body maps each approved acceptance criterion to the scenario, the command, and the observed result, and states the limits of that evidence. Do not open a pull request unless asked.
