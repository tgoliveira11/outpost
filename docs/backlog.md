# Product backlog

Working list for agents changing this repository. Items are **not** approved
implementations. "Current" is what the code does. "Open" is unresolved work.
Evidence for the discovery pass lives outside this repo. Do not copy secrets
or reproduction steps into git.

Discovery baseline: `7f239002477123ec4c9a50b0a40ada37662c240e`. Re-check `HEAD`
before relying on that SHA.

## Current behavior that is easy to misread

| Topic | Current | Not yet decided |
|---|---|---|
| Delivery | Enqueue is deduped on Postgres. A stale dispatch claim does not overwrite a newer row, and an audit failure after `sent` does not requeue. A provider can still be called again after a lost lease or a lost state write. SMTP sends no idempotency key. Resend is given the message id as `Idempotency-Key`. Official Resend docs describe a 24 hour window. That window was not called live. | The Resend idempotency window was not called live. |
| `ProviderError` across entries | Entries are still separate bundles (`splitting: false`), so `instanceof` across entries can be false. Classification uses the public pair `errorClass` + `code`. A matching permanent pair is dead-lettered on the first dispatch. See F016. | Decided. Evidence and limits are in F016. |
| Lease | Dispatch leaves `sending` only through `updateStateWhileSending`, matching the claim `updatedAt`. `updateState` stays unfenced for webhook and replay. A lease expiry while the first send is still running can still call the provider twice. `SendWorker` can overlap ticks. `RetentionWorker` serializes start/stop. | Decided for the dispatch fence. A second provider call after lease loss stays possible. |
| Transactions | `send()` takes no transaction argument. Shipped Drizzle and in-memory repositories commit the outbox row and the `enqueued` or `suppressed` audit together. If that audit write throws, no row remains. A custom repository without `insertWithEnqueueAudit` keeps two steps, and a failed audit append can leave the row. A Postgres insert that loses `outpost_outbox_idempotency_key_uq` returns the existing row with `deduplicated: true` (HTTP 200). In-memory does not emulate that index. A caller can still pass Drizzle repositories built on a transaction handle. | Decided. |
| Encryption | Default mode is `none`. Admin config refuses a key marked secret. `createOutpost` does not read overrides. | Whether the default stays off, and whether non-secret overrides load. |
| Webhooks | Signature is checked. A signed event with no lifecycle effect is acknowledged and not stored. Verified lifecycle webhooks outside five minutes are rejected and not stored. A repeated provider event does not change state or audit twice. An event that arrives before the provider message id is applied once when that id is stored. Suppression runs only with the bounce or complaint transition. Replay and requeue clear the provider message id. `queued` does not move to `failed`. | Decided. |
| Retention | The purge write repeats the terminal, aged, not-yet-redacted select, using the cutoff for that cycle. A custom repository must implement `redactBatchIfEligible` and `deleteBatchIfEligible` or retention throws before it writes. `redactBatch` and `deleteBatch` stay id-only. On redact, subject, metadata, and `last_error` remain. Webhook rows older than that cutoff are deleted. A new webhook record does not store the recipient. No region column. | Per-region retention is absent, not approved. |
| Rate limits | In-process buckets when configured. Not shared across processes. | Distributed limits and per-key limits are separate. |
| Telemetry | Default is no-op unless a telemetry adapter is passed. | Docs that say otherwise are drift, not a silent default change. |
| Admin | Host `requireAdmin`. Public router has no admin routes. Secret keys are refused. Non-secret overrides persist and do not drive the worker. | Whether non-secret settings are applied. |
| Audit gate | Pull request and `main` CI run `npm run audit:security` (`npm audit --omit=dev --audit-level=high`) after `validate` on Node 20. `high` is the exit threshold. The shipped `zod` dependency is 4.6.7 and is not a public export. Node 24 runs `npm run audit:security:integrations`: a temporary lock of `zod` and the seven optional peers at the lockfile's exact versions, including `@modelcontextprotocol/server@2.4.0`, audited with `--package-lock-only`, without `node_modules`. Admin config schemas remain two objects. | Dev-tree `npm audit` is separate and is not the PR gate. The integrations profile does not replace the core gate. |
| Package types | Published declarations use `Buffer`. A consumer typecheck needs `@types/node`. | Whether the public types should avoid `Buffer`. |

Phase 2 items in `docs/tdr.md` that are still absent: provider fallback, SES, SendGrid, Postmark, template editor, SPF/DKIM/DMARC tooling, a second transport, cold storage. SMTP and `scheduled_for` already exist. The design record is stale on those two.

## F016 — classificação de erro de provider entre entries

Status: **Implementado**. O mantenedor aprovou a decisão, incluindo objetos com o par correspondente. A evidência abaixo dá, para cada critério aprovado, o cenário, o comando e o resultado observado, e fecha com os limites.

HEAD da análise: `91df4843d865a370876a07bc310ec4856dd2e1bb`, na branch `feature/f016-provider-error-classification`, igual a `origin/main` nessa leitura. O baseline de descoberta acima não substitui esse SHA. Antes da implementação, essa leitura não reinstalou o tarball, e o retry do pacote instalado era o comportamento então descrito na linha "`ProviderError` across entries". O comportamento desta branch está na tabela do topo e na evidência abaixo.

### Requisito

No pacote publicado, em ESM e em CJS, uma falha permanente do provider não volta à fila. Uma falha transitória volta a `queued` com backoff até esgotar o orçamento. Um erro fora dessa classificação mantém a política atual de retry. O resultado é o mesmo quando o erro nasce em `@tgoliveira/outpost/adapters` ou `@tgoliveira/outpost/testing` e quem classifica é o `tickSend` da raiz ou o `SendWorker` de `@tgoliveira/outpost/workers`.

Partilhar uma classe é uma opção de implementação. O requisito é o efeito no outbox. `instanceof` entre entries não é o requisito.

### Causa

Antes desta correção, `handleError` só fazia dead-letter quando `err instanceof ProviderError && err.errorClass === "permanent"`, e `isTransient` repetia esse `instanceof`. `tsup.config.ts` publica entries separados com `splitting: false`, então cada bundle tinha a sua cópia da classe e o `instanceof` falhava entre entries. O Vitest carrega um único grafo, por isso o teste de fonte ficava verde sem ver o pacote instalado. O default de retry é `maxAttempts: 5`. O código agora classifica pelo par de campos, não pela identidade da classe.

Resend, SMTP e Fake constroem `ProviderError` dentro dos bundles `adapters` e, no caso do Fake reexportado, `testing`. Um 409 do Resend já cai no ramo permanente da fonte. Esse mapa de status fica fora desta correção.

### Decisão proposta

Classificar pelo par público que o construtor já grava: `errorClass` com `code` `provider_permanent` ou `provider_transient`, nos dois sítios (`handleError` e `isTransient`). `tsup`, o mapa de `exports` e `EmailProvider.send()` ficam como estão. `send()` continua a lançar `ProviderError`.

Tradeoff aceite: um valor que traga os dois campos é classificado, mesmo sem ser a classe do bundle. `instanceof` entre entries pode continuar falso. Dentro do mesmo entry, `instanceof` mantém-se.

### Alternativas deixadas de lado

- Classe única em runtime ou `splitting` ligado: muda o grafo de `dist/`. ESM e CJS continuam dois objetos de classe, salvo um módulo partilhado em cada formato.
- Subpath público novo: muda a superfície exportada.
- `send()` a devolver um resultado em vez de lançar: contradiz `docs/providers.md`.
- `Symbol` criado dentro de cada bundle: não atravessa entries.
- Documentar apenas o `instanceof` cruzado: o `tickSend` publicado continua a reencaminhar o permanente sem o consumidor escrever `instanceof`.

### Critérios de aceite

Vitest verde não aceita a F016. A barra é um tarball instalado fora do repositório, nos exports `import` e `require`:

- Permanente no primeiro ciclo, Fake de `adapters` e de `testing`, classificado pela raiz e por `workers`: `failed`, `attempts` 0, auditoria `dead_lettered`, sem `retry_scheduled` e sem `Retries exhausted`.
- Transitório no primeiro ciclo, nas mesmas células: `queued`, `attempts` 1, não `failed`. A fila sozinha não prova o predicado transitório, porque um `Error` simples já faz retry.
- Transitório até às 5 tentativas por omissão, raiz e `workers`, ESM e CJS: `failed` com `Retries exhausted`.
- `Error` simples, falha de `open` com `Error`, e sósia com um só campo: retry, não dead-letter imediato.
- Sósia com o par permanente completo: dead-letter imediato. O mantenedor aprovou este alargamento.
- `isTransient`, importada da raiz, sobre erros de `adapters` e de `testing`: transitório verdadeiro, permanente falso, `Error` falso, par transitório completo verdadeiro, um campo falso. O outbox não observa este helper.
- Contrato preservado: mapa de `exports`, ficheiros do pack (`dist`, `styles.css`, `README.md`, `AGENTS.md`, `LICENSE`), `ProviderError` exportado pela raiz, fábricas `transient` e `permanent`, `send()` a lançar, `instanceof` verdadeiro dentro do mesmo entry.

Resend e SMTP não entram nesta medição. Usam o construtor do entry `adapters`, e o mapa de status não muda.

### Riscos

Sem correção, o consumidor publicado reenvia rejeições permanentes até ao orçamento. No SMTP não há chave de idempotência do provider. Com a correção, quem tenha passado a depender desse retry passa a ver `failed` imediato, que é o efeito descrito no TDR §3.4 e em `docs/providers.md`. Um predicado mais largo do que o par de campos pode fazer dead-letter de uma falha de decrypt ou de escrita de estado.

### Fora de escopo

Lease, transação de enqueue, auditoria, webhooks, retenção, mapeamento HTTP de outros erros, e reescrever os mapas de status.

### Leitura

Architect, platform-engineer, quality-engineer e technical-reviewer leram o HEAD `91df484` sem editar. O parecer ficou consistente e o mantenedor aprovou a decisão, incluindo o sósia com o par correspondente.

### Implementação e evidência

O predicado está em `src/domain/provider-failure.ts` (`classifyProviderFailure`) e é usado por `isTransient` e por `DispatchMessage.handleError`. O helper não entra no barrel público. `failureReason` grava `message` quando é string, para o sósia não ficar com `lastError` `[object Object]`.

Regressão de fonte: `test/units.test.ts` e `test/outpost.test.ts`. `fnm exec --using=20 -- npm run validate` em Node `v20.20.2` saiu 0: typecheck, lint, 139 testes, cobertura acima dos limiares (`provider-failure.ts` a 100%), build concluído.

Pacote instalado fora do repositório, Node `v20.20.2`. Tarball de 195 arquivos, shasum `daa6c5052cb67a434b15a4edcf53dd4eff561c27`. Comando da suíte: `fnm exec --using=20 -- npm run validate` (139 testes, exit 0). Comando do pacote: `fnm exec --using=20 -- npm pack --ignore-scripts`, instalação desse tarball fora do repositório, depois `fnm exec --using=20 -- node` em um script ESM e em um script CJS que importam a instalação, não `src/` nem `dist/` do repo. As linhas da tabela usam esses dois comandos.

| Critério (cenário) | Resultado observado |
|---|---|
| Pack | Só `package.json`, `dist/`, `styles.css`, `README.md`, `AGENTS.md`, `LICENSE`. Sem `docs/`, `.cursor/`, `.agents/`, `src/`, `test/`. |
| Exports | Os dez subpaths atuais. Sem subpath novo. `classifyProviderFailure` ausente de `dist/index.d.ts`. `ProviderError` na raiz; ausente dos `.d.ts` de adapters, workers e testing. `send` continua `Promise<ProviderReceipt>`. |
| `instanceof` na mesma entrada | `true`. Entre o Fake de adapters ou testing e o `ProviderError` da raiz: `false` em ESM e CJS. |
| P permanente | Raiz e workers, adapters e testing, ESM e CJS: `failed`, `attempts` 0, `lastError` `fake permanent failure`, auditoria `dead_lettered` sem `retry_scheduled`. |
| T1 transitório | Mesmas células: `queued`, `attempts` 1, `retry`, auditoria `retry_scheduled`, atraso 15000 ms. |
| T5 esgotamento | Raiz e workers, Fake de adapters, ESM e CJS: `failed`, `attempts` 5, `lastError` `Retries exhausted (5): fake transient failure`. |
| U `Error` e D `open` | Raiz e workers, ESM e CJS: `queued`, `attempts` 1, `retry_scheduled`. `lastError` `boom` e `decrypt`. |
| L par completo | Raiz e workers, ESM e CJS: `failed`, `attempts` 0, `lastError` `recipient rejected`, `dead_lettered`. |
| H1 e H2 pares parciais | Raiz e workers, ESM e CJS: `queued`, `attempts` 1, não `failed`. |
| `isTransient` na raiz | ESM e CJS, erros do Fake de adapters e de testing: transitório `true`, permanente `false`, `Error` `false`, par transitório completo `true`, um campo `false`, pares trocados `false`. |

Limite já existente, não introduzido por este predicado: no bundle, esbuild emite `class _ProviderError`, e `new.target.name` grava esse nome. `errorClass`, `code` e `instanceof` na mesma entrada mantêm-se. O nome público da classe no bundle não fazia parte do critério aprovado e o construtor não foi alterado.

A revisão independente não encontrou achado bloqueante. O parágrafo da causa acima descreve o comportamento anterior; a tabela do topo descreve o código desta branch.

## Agent rule

Do not fix this list unless the human asks for a specific item. A source test
passing is not evidence about `dist/` or an installed tarball.
