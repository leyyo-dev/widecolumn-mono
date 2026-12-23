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

░██       ░██             ░██            ░██       ░██
░██                       ░██            ░██       ░██
░████████ ░██ ░████████░████████░██████  ░████████ ░██ ░███████
░██    ░██░██░██    ░██   ░██        ░██ ░██    ░██░██░██    ░██
░██    ░██░██░██    ░██   ░██   ░███████ ░██    ░██░██░█████████
░███   ░██░██░██   ░███   ░██  ░██   ░██ ░███   ░██░██░██
░██░█████ ░██ ░█████░██    ░████░█████░██░██░█████ ░██ ░███████
                    ░██
              ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 widecolumn
🟩 database
🟩 bigtable
🟩 google-cloud
🟩 gcp
🟩 experimental
🟩 node-only

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

Runtime: Node.js only (@google-cloud/bigtable).

# @leyyo/widecolumn-bigtable

The Google Cloud Bigtable driver of `@leyyo/widecolumn`, on `@google-cloud/bigtable`.
Applications import the library from `@leyyo/widecolumn-bigtable/sdk` (`bigtable`) and never
install it themselves.

The library is loaded when a connection opens, never when the driver is imported: importing
`@leyyo/widecolumn-bigtable` loads no `@google-cloud/bigtable` (widecolumn-t154). It is
re-exported from the `/sdk` entry only; an application that imported `bigtable` from
`@leyyo/widecolumn-bigtable` changes the import (breaking):

```ts
import { bigtable } from '@leyyo/widecolumn-bigtable/sdk'; // was: import { bigtable } from '@leyyo/widecolumn-bigtable'
```

```ts
import { WidecolumnBigtable } from '@leyyo/widecolumn-bigtable';

const events = WidecolumnBigtable.create('events')
  .configure({
    projectId: 'velo',
    instanceId: 'main',
    appProfileId: 'app',
    impersonateServiceAccount: 'events@velo.iam.gserviceaccount.com', // optional
  })
  .attach();

await events.put('clicks', 'user-1#2026-11-07', { click: { page: '/home' } });
await events.scan('clicks', { prefix: 'user-1#', limit: 20 });
```

The options are the project, the `instanceId`, the app profile and the endpoint (for the emulator,
`apiEndpoint` is its `host:port`); the config reads `GOOGLE_CLOUD_PROJECT` and
`BIGTABLE_EMULATOR_HOST` as aliases. The credentials are those of `@leyyo/cloud-gcp`:
`WIDECOLUMN_BIGTABLE_CREDENTIALS_JSON` (a service account key or a Workload Identity Federation
configuration, secret) and `_IMPERSONATE_SERVICE_ACCOUNT`; without them Application Default
Credentials, and none on the emulator (`BIGTABLE_EMULATOR_HOST`). A login of `.native(...)`
(`authClient`, `credentials`, `keyFilename`) wins over them; the other client options go there
too.
The connection opens on its first call, and the driver loads `@google-cloud/bigtable`, makes the client and checks the instance then; its config is
still checked at start. `eager: true` (`WIDECOLUMN_BIGTABLE_EAGER`, `WIDECOLUMN_BIGTABLE_<NAME>_EAGER` for a
named connection, or `WIDECOLUMN_EAGER` for every connection) opens it at bootstrap (see "When
a connection opens" of `@leyyo/widecolumn`).

Reads take the latest cell, a `put` is one atomic mutation of the row. A write takes a timestamp
(`timestampMs`, sent in microseconds; the client's clock without one) and `findVersions` reads the
versions back; a family keeps the `maxVersions` (1 by default) and the `ttlSeconds` of
`createTable` as its garbage collection rule (`versions`, or the union of `versions` and `age`).
Bigtable has no time to live per write: `ttlSeconds` of `put` is refused
(`leyyo.widecolumn.no-cell-ttl`, `hasCellTtl` is `false`).

Bigtable collects garbage when it compacts, up to a week later, and may still give a version past
the number its family keeps or a cell past its age. The driver reads the rules of a table once per
connection (the admin API's `GetTable`, so the principal needs `bigtable.tables.get`) and leaves
such cells out of `find`, `findMany`, `scan` and `findVersions`, by the clock of the process; in
`putIf` and `deleteIf` a cell past its age counts as missing (widecolumn-t180). `increment` adds in
the database and may still count from such a cell. A rule the driver did not write (an
intersection, a nested rule) is left to the database, and so is a table whose rules the principal
may not read: a warning is logged once and the reads give what Bigtable gives (widecolumn-t183).
A table changed from outside keeps its old rules in the connection until it closes. `timeoutMs` is the gax `timeout` of every call (5 minutes when missing, none with `0`). `native` is the `Instance`.

## Transport security

**Behaviour change (2026-12-02, common-1660):** the library talks to another endpoint
(`apiEndpoint`, or `BIGTABLE_EMULATOR_HOST`, which it reads itself) without TLS, so such an
endpoint is checked by the transport policy of `@leyyo/core` (`transportPolicy`) at attach, or
when the config is read at start: it goes only on loopback (the emulator at `localhost:8086` needs
no setting); off loopback it is refused with `leyyo.core.transport.refused` in every environment
(widecolumn-t151). Before, any endpoint went. Google's own endpoint, the default, is unchanged. An
emulator off loopback (in a test cluster) needs an exception with its reason:
`.configure({ ..., insecure: { reason: 'emulator in the test cluster' } })` or
`WIDECOLUMN_BIGTABLE_INSECURE_REASON`; the reason is required in `staging` and `production`, and
every exception is listed in the health output (`transport-exceptions`, widecolumn-t152).

<!-- lists:start -->

## Environment variables

| Key                                               | Type                 | Default    | Secret | Aliases                  |
| ------------------------------------------------- | -------------------- | ---------- | ------ | ------------------------ |
| `WIDECOLUMN_BIGTABLE_PROJECT_ID`                  | text \| undefined    | (optional) |        | `GOOGLE_CLOUD_PROJECT`   |
| `WIDECOLUMN_BIGTABLE_CREDENTIALS_JSON`            | text \| undefined    | (optional) | secret |                          |
| `WIDECOLUMN_BIGTABLE_IMPERSONATE_SERVICE_ACCOUNT` | text \| undefined    | (optional) |        |                          |
| `WIDECOLUMN_BIGTABLE_INSTANCE_ID`                 | text                 | (required) |        |                          |
| `WIDECOLUMN_BIGTABLE_APP_PROFILE_ID`              | text \| undefined    | (optional) |        |                          |
| `WIDECOLUMN_BIGTABLE_API_ENDPOINT`                | text \| undefined    | (optional) |        | `BIGTABLE_EMULATOR_HOST` |
| `WIDECOLUMN_BIGTABLE_INSECURE_REASON`             | text \| undefined    | (optional) |        |                          |
| `WIDECOLUMN_BIGTABLE_TIMEOUT_MS`                  | integer \| undefined | (optional) |        |                          |
| `WIDECOLUMN_BIGTABLE_MAX_SCAN_ROWS`               | integer \| undefined | (optional) |        |                          |
| `WIDECOLUMN_BIGTABLE_EAGER`                       | boolean \| undefined | (optional) |        |                          |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The package defines no developer error codes.

## Literals

The package defines no literals.

<!-- lists:end -->
