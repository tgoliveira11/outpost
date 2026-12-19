# Data lifecycle proposal

Treat email, content, pseudonymous matches, logs, traces and headers as potentially personal. Keep user identity, token issuance and session state in the consuming system. A reset link can still travel inside sealed content and to the provider. Encryption at rest does not remove that exposure. Document controller, processor, subprocessor, purpose, lawful basis, location, transfer mechanism and data-subject contact per cohort before admission. Obtain privacy review under applicable [LGPD](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm) and [GDPR](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng), including necessity, rights, transfers, retention and incident notification analysis. These are design proposals, no compliance finding.

|Class / purpose|Visibility|Proposed maximum and disposition|
|---|---|---|
|Queued sealed recipient, subject and bodies|Worker only, provider receives final content|Dispatch by expiry. Erase sensitive auth content on terminal state or expiry, whichever first. Other terminal content 7 days or earlier policy. No replay after redaction|
|Variables and preview|Isolated renderer|Memory only, no request body capture. Clear after render. Keep template digest, never rendered values in metadata|
|Approval and inbox|Bound reviewer / scoped reader|Intent until decision or ≤10 min. Sealed inbox 30 days unless shorter host policy|
|Command key MAC, outcome and receipt mapping|Reconciliation roles|30 days after terminal outcome, require shorter retry and provider horizons or extend with reviewed justification. Unresolved holds reviewed daily, no automatic resurrection|
|Webhook|Verifier|Drop raw bytes after verification, normalized event ≤30 days. Quarantine minimal fields 72 h before reviewed escalation|
|Suppression|Restricted matcher|Purpose-bound keyed match for duration of obligation, review every 90 days. Removal requires verified basis and approval. Never silently erase safety denials|
|Operational logs / audit|Tenant operators / independent auditor|Allowlisted codes and opaque trace only 14 days, audit 180 days. No arbitrary metadata, subject, last_error, body or bearer|
|Templates|Publisher and permitted rendering|Synthetic static content only. Review unused versions after 90 days. Preserve active locks and rollback horizon, keep digest tombstone|
|Backups|Dual-control restore role|Encrypted rolling 30 days. Keep external key recovery separately. Expire copies and replay erasure ledger before reopening|
|Provider copy|Approved processor|Verify contractual deletion, residence and subprocessor terms before routing. Unknown retention blocks sensitive traffic|

Daily bounded deletion by N, measure overdue records and store aggregate deletion receipts. Expiration and access denial are synchronous even when physical purge is delayed. Authenticate access or erasure requests at host, correlate by scoped opaque references, search derivatives, pending queues, provider and backups, restrict processing, record exception or legal hold with owner and next review. Reapply tombstones on restore and test with synthetic records. Keep audit without unnecessary identifiers. Review purpose changes before adding new metadata. Legacy Core leaves clear fields, requiring separate remediation or continued isolation.
