# Self-hosting the static page

This empty harness is a static site. After `npm ci && npm run build`, serve `apps/web/dist`. The page loads scripts and data by relative paths.

The local backend keeps saved sets in this browser. Claude answers are off. Quick answers from the loaded data still work.

To load your own open tables, put files of the same schema in `data/example/` (or set `DESK_DATA`) and rebuild. See `docs/DATA_SCHEMA.md` and `docs/ARCHITECTURE.md`.

The optional worker is off. Do not deploy it from this repository.
