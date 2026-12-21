# Security

Empty harness copy. The running path is a static page. The optional worker is off and is not deployed from this repository.

## Static copy

- No sign-in, no accounts, no server session.
- Saved sets stay in this browser (`localStorage`).
- Claude answers are off. The page does not call a model.
- Data files are the empty catalogs and the boot element table copied into `apps/web/dist/data`.
- Values from data are rendered as text.

## Optional worker, default off

`apps/worker` remains in the tree from the original monorepo. Its switches start with Claude answers, payments, and the data interface off. Do not deploy this repository. Do not put secrets in the repository.

A later hosted copy would need its own security review: site gate, sign-in, origin checks, rate limits, and a decision on whether the seven read-only tools run on the server before any public way to ask. Those hosted internals are not part of this empty-harness running path.

## Reporting a problem

Report a problem to the repository maintainer.
