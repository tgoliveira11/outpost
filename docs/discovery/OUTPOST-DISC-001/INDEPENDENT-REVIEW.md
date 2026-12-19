# Independent review • 2026-12-19

A fresh Codex technical reviewer without authorship reviewed a detached copy at base ef131a7 against the handoff. Review scope included design, access control, sequencing, local link destinations, evidence wording and a targeted search for private identifiers. The first pass requested changes. The coordinator revised the documents and supplied a second snapshot. No owner acceptance or runtime certification follows.

|Finding|Initial severity|Resolution and closure check|
|---|---|---|
|IR1 · Duplicate command disclosed current state without read scope|High|Both POST operations now return Duplicate, without state. MCP mutations mirror Queued and Duplicate. Status requires read grant. Negative schema fixture rejects state injection, T14 and T17 require authorization tests.|
|IR2 · Dispatch lacked an explicit generation and revocation contract|High|T32 specifies a host ledger, authenticated occurrence resolver, revision fence, one-use permit and deny/timeout handling. Revocation during provider I/O remains non-atomic. All existing consumers remain outside rollout scope.|
|IR3 · Tests required registry before it existed|Medium|T10 uses command port, T17 raw, T27 registered fixture and G6 verified CI publication.|
|IR4 · Sequence failure walkthrough missing|Medium|T04 now records six adverse transitions and expected dispositions.|
|IR5 · Evidence overstated the changed field|Medium|T01 and findings name the changed subject. No inference about a changed text payload from that observation.|
|IR6 · Approval retention was ambiguous|Medium|Seal final approved content and digest without storing variables. Erase intent after decision or expiry.|

**Historical second pass** • Reviewer confirmed closure in the design and documentation, reran the [API validation block](API-SPEC.md) and observed “OpenAPI PASS, examples + hostile fixtures PASS”. Runtime enforcement remains untested. Original review verdict **BLOCKED** on F05 before the owner amendment, with F06 and F07 limiting cost and deployment conclusions. See [findings](FINDINGS-REGISTER.md).

The final check of the time-sensitive command ordering and clause index identified no material contradiction. The client example now explicitly separates a stable correlation ID from the server trace per attempt.

## Owner scope amendment

After the owner clarified the Vercel site, financial deferral and independent Server delivery, the reviewer flagged disclosure through combinations of host metadata and an instruction to transition old keys. The revised public inventory groups integration patterns. Per-host evidence remains private. The identity design now requires fresh Server credentials and leaves all standalone credentials untouched. The original F05 verdict is historical. [Current discovery status](VALIDATION-REPORT.md) applies to this revision.

The independent reviewer rechecked both corrections and found no remaining publication blocker in those two areas.
