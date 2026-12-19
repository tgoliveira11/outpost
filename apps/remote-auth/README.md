# Optional remote auth email experiment

This private [T32](../../docs/discovery/OUTPOST-DISC-001/SECURE-AUTH-INTEGRATION.md#t32--generation-and-unlink-authorization-port) and T36 fixture has no production registration. With the server dependencies installed, run from the repository root

```sh
npm --prefix apps/client run build
npm --prefix apps/remote-auth test
```

The adapter implements the published Secure Auth email type using the sibling server installation. Construct one adapter per committed host occurrence. Retry with that same occurrence and identical rendered mail. Never share a fixed occurrence between requests. The published email callback alone cannot identify a generation. The host owns issuance and credential validation.

The fixture injects a resolver for one namespace and sender. A keyed fingerprint binds the original occurrence and canonical raw command. The host serializes replacement, unlink and final permit consumption on one event loop. Consumption blocks further calls for that occurrence even after an uncertain response. A timeout holds dispatch. Reconciliation would be required before resuming ambiguous work. Unlink during a provider call invalidates the local generation and cannot recall mail.

Tests use the built client with a fake HTTP transport. The OTP diagnostic measures one local issuance through simulated acceptance, including rejected route checks. TLS checks use synthetic verified protocol attributes from a trusted route. A separate transport test uses OpenSSL to generate temporary identities and binds an ephemeral IPv4 loopback port. It accepts a mutually authenticated TLS 1.3 session and rejects both a missing client certificate and a TLS 1.2 downgrade. The resolver itself remains in process. Recovery models local single-use code consumption only.

Keep sensitive routes disabled. Maps lose state on restart. Deployment would require durable host transactions, authenticated private transport, protected keys, sealed command storage, admission failure mapping to HTTP 503, durable attempt reconciliation and real provider route enforcement. This fixture does not process webhooks, validate actual Secure Auth tokens or establish delivery latency.
