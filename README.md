<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
                 ░██       ░██                              ░██
                           ░██                              ░██
░██    ░██    ░██░██ ░████████ ░███████  ░███████  ░███████ ░██░██    ░██░█████████████ ░████████
░██    ░██    ░██░██░██    ░██░██    ░██░██    ░██░██    ░██░██░██    ░██░██   ░██   ░██░██    ░██
 ░██  ░████  ░██ ░██░██    ░██░█████████░██       ░██    ░██░██░██    ░██░██   ░██   ░██░██    ░██
  ░██░██ ░██░██  ░██░██   ░███░██       ░██    ░██░██    ░██░██░██   ░███░██   ░██   ░██░██    ░██
   ░███   ░███   ░██ ░█████░██ ░███████  ░███████  ░███████ ░██ ░█████░██░██   ░██   ░██░██    ░██

░█████████████  ░███████ ░████████  ░███████
░██   ░██   ░██░██    ░██░██    ░██░██    ░██
░██   ░██   ░██░██    ░██░██    ░██░██    ░██
░██   ░██   ░██░██    ░██░██    ░██░██    ░██
░██   ░██   ░██ ░███████ ░██    ░██ ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

_Adapters for wide-column databases that use row keys and column families._

🟩 leyyo
🟩 monorepo

🟦 typescript

🟥 x-monorepo

# @leyyo/widecolumn-mono

Wide-column databases of the Leyyo platform for Node.js: the wide-column base and its drivers. A
connection is named, set up the same way for every database, opens on its first call (at
bootstrap when eager) and closes at shutdown, and is injected into services. Every database is used through one row model: tables of
rows sorted by key, each row with cells in column families (`find`, `put`, `delete`, `scan`);
everything else goes through the library's own client (`native`). Errors of every library come
out as the same error classes. Each workspace versions on its own.

| Workspace                                                                                | Package                                                                                    | What it is                                                           |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| [base](https://github.com/leyyo-dev/widecolumn-mono/tree/main/workspaces/base)           | [`@leyyo/widecolumn`](https://www.npmjs.com/package/@leyyo/widecolumn)                     | the base and the memory database                                     |
| [testing](https://github.com/leyyo-dev/widecolumn-mono/tree/main/workspaces/testing)     | [`@leyyo/widecolumn-testing`](https://www.npmjs.com/package/@leyyo/widecolumn-testing)     | the shared driver tests, on Vitest; a dev dependency of tests only   |
| [cassandra](https://github.com/leyyo-dev/widecolumn-mono/tree/main/workspaces/cassandra) | [`@leyyo/widecolumn-cassandra`](https://www.npmjs.com/package/@leyyo/widecolumn-cassandra) | Cassandra, ScyllaDB, Keyspaces, Cosmos DB, Astra on cassandra-driver |
| [bigtable](https://github.com/leyyo-dev/widecolumn-mono/tree/main/workspaces/bigtable)   | [`@leyyo/widecolumn-bigtable`](https://www.npmjs.com/package/@leyyo/widecolumn-bigtable)   | Google Cloud Bigtable on @google-cloud/bigtable                      |
| [hbase](https://github.com/leyyo-dev/widecolumn-mono/tree/main/workspaces/hbase)         | [`@leyyo/widecolumn-hbase`](https://www.npmjs.com/package/@leyyo/widecolumn-hbase)         | Apache HBase over its REST server through @leyyo/http                |
| [azure](https://github.com/leyyo-dev/widecolumn-mono/tree/main/workspaces/azure)         | [`@leyyo/widecolumn-azure`](https://www.npmjs.com/package/@leyyo/widecolumn-azure)         | Azure Table Storage and Cosmos DB for Table on @azure/data-tables    |
| [migrate](https://github.com/leyyo-dev/widecolumn-mono/tree/main/workspaces/migrate)     | [`@leyyo/widecolumn-migrate`](https://www.npmjs.com/package/@leyyo/widecolumn-migrate)     | migrations and seeds of the connections, on `@leyyo/migrate`         |

The drivers are in `workspaces.md`, the design in `docs/design.md`, the later phases in
`docs/todo.md` of leyyo/common-mono.

## Commands

| Command                    | What it does                                                           |
| -------------------------- | ---------------------------------------------------------------------- |
| `npm run check`            | typecheck, lint, format check, knip and the tests                      |
| `npm run build`            | builds every workspace into its `dist/`                                |
| `npm test`                 | runs the tests; a server's suite runs only when its address is set     |
| `npm run test:dist`        | runs the tests against the built `dist/` output                        |
| `npm run fix`              | formats and fixes lint problems                                        |
| `leyyo commit "<message>"` | commits everything, raising the version of every workspace when needed |
| `leyyo publish`            | pushes, tests, builds and publishes every workspace the registry lacks |
