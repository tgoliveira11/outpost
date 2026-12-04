---
name: implement-task
description: Coordinates an Outpost product change from request through review. Use when the user asks to implement, fix, or change Outpost behavior. Do not use for a read-only question or for repository agent setup.
---

# Implement a task

Work in the primary conversation. Delegate only when the change is cross-cutting, risky, or naturally parallel. A one-file edit does not need every specialist.

1. Understand the request and the relevant item in `docs/backlog.md`.
2. Identify the ADR or contract and the acceptance check. Code is current behavior. The ADR is intended behavior. Escalate contradictions that would change the design.
3. Select specialists from `.cursor/agents/`. Skip delegation when you can do the change safely in this conversation.
4. Plan dependencies and file ownership. Two agents must not write the same files.
5. Implement only the requested paths. Do not fix unrelated backlog items.
6. Run deterministic validation. Use Node 20 and `npm run validate` for a behavior change. Use `.agents/skills/artifact-validation/SKILL.md` when the change crosses a published entry.
7. Delegate `technical-reviewer` for an independent read-only review. Do not review your own change by role-play in this context.
8. Address findings that the reviewer tied to the requested behavior. Do not expand scope.
9. Update docs that the change made false, including `CHANGELOG.md` under `## [Unreleased]` when the surface changes.
10. Present the diff, the checks you ran, and the risks you did not close.

Ask the human before an architectural change, a new security or privacy behavior, a public API or export change, a dependency or CI change, or any commit, push, or release.

Do not commit or push unless the user asked.
