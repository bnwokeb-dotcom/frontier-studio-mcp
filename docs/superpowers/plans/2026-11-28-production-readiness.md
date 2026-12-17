# Production Readiness Implementation Plan

**Goal:** Prepare Frontier for a secure, recoverable private VPS deployment and a verified filmmaking workflow.

**Architecture:** Harden network defaults first; establish an authenticated single-operator deployment boundary before exposing services. Replace non-transactional paid-job accounting and volatile queues with durable, recoverable state, then validate the creative workflow against actual provider capabilities and finished media.

**Tech stack:** TypeScript, Node.js, MCP, Vitest, FFmpeg, Docker.

**Scope:** The user's production-readiness request and the preceding repository audit.

## Work packages

- [ ] Default network listeners and Docker port publication to loopback; test configuration and explicit overrides.
- [ ] Design and test authentication, browser origin controls, request limits, and deployment topology together, including the extension and MCP clients.
- [ ] Make paid reservations, provider submissions, reconciliation, and job state durable and concurrency-safe; test concurrent submissions and crash recovery.
- [ ] Replace volatile SaaS ledger and bridge queue or explicitly disable unsupported service modes; test restart and ownership boundaries.
- [ ] Align filmmaking skills with actual tool contracts and validate representative creative briefs and delivered media.
- [ ] Run full tests in an environment permitting localhost, build and inspect the deployment image, test backup/restore, and conduct an authorized live production rehearsal.
- [ ] Deploy only to the identified target after deployment settings and remaining risks are concrete and reviewable.
