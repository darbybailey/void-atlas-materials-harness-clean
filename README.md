# Void Atlas materials harness

Reusable calculation architecture for first-pass screening of inorganic compositions.

This repository is the Void Atlas materials harness. It ships one shared TypeScript calculation core (`packages/core`), a Preact page (`apps/web`), empty catalog files, and a 118-element boot table. A user can load their own open JSON tables in the schema in [docs/DATA_SCHEMA.md](docs/DATA_SCHEMA.md).

It carries no compound catalog, no candidate list, and no near-hull dump.

The optional hosted server in `apps/worker` is part of the original monorepo harness. It is off by default. Do not deploy it from this repository.

Version `0.1.0` is the current code version.

The architecture is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## What is empty

| File | This copy |
|---|---|
| `data/example/known.json` | empty columns |
| `data/example/cands_1.json`, `cands_2.json` | empty columns |
| `data/example/near.json` | empty near-hull table |
| `data/example/phases.json` | empty |
| `data/example/reference_gaps.json` | empty object |
| `data/example/elements.json` | 118 element rows so the page can boot |

The element table is documented in [DATA_REMAINING.md](DATA_REMAINING.md). Load your own open known-compound, candidate, and near-hull tables in the same schema if you want a filled desk.

With no near-hull table loaded, hull checks report `Reference data unavailable`.

## Run it

```bash
npm ci
npm test
npm run build
npm run typecheck
npm run dev         # http://localhost:5173
```

Worker tests:

```bash
npm run test:server
```

Access tests run without a server. The 16 integration tests skip unless a local worker is answering. To run them locally:

```bash
npm run build
cp apps/worker/.dev.vars.example apps/worker/.dev.vars
npm run db:migrate:local -w apps/worker
npm run dev:server
# in another shell:
npm run test:server
```

The default worker port is 8787. If that port is already taken, start `wrangler dev --local --port 8788` in `apps/worker`, set `SITE_URL` in `.dev.vars` to the same origin, and run `DESK_URL=http://localhost:8788 npm run test:server`.

`apps/web/dist` is a static site. Serve it from any static host. See [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md).

## Layout

```
packages/core   chemistry, properties, stability, the hull solver, searches by need, dossier, hypergraph
apps/web        the desk (Preact)
apps/worker     optional hosted server, default off, not deployed from this repository
data/example    empty tables plus the boot element table
standards       designations, titles, and short scopes
docs            architecture, schema, methods, and short notes
```

## Docs

- [Architecture](docs/ARCHITECTURE.md)
- [Data schema](docs/DATA_SCHEMA.md)
- [Methods](docs/METHODS.md)
- [Data remaining](DATA_REMAINING.md)
- [Data sources and licences](docs/DATA_SOURCES_AND_LICENSES.md)
- [Licences](docs/LICENSES.md)
- [Self-hosting](docs/SELF_HOSTING.md)
- [Security of the optional worker](docs/SECURITY.md)

## Licence

The code is licensed under the Apache License 2.0 ([LICENSE](LICENSE)). Remaining data sources are listed in [NOTICE](NOTICE) and [docs/LICENSES.md](docs/LICENSES.md).

How AI tools were used: [AI_USE.md](AI_USE.md). How to cite: [CITATION.cff](CITATION.cff).

Copyright 2026 Pip Projects, Inc.
