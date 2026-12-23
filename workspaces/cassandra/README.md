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

                                                                ░██
                                                                ░██
 ░███████  ░██████  ░███████░███████  ░██████  ░████████  ░████████░██░████░██████
░██    ░██      ░██░██     ░██             ░██ ░██    ░██░██    ░██░███         ░██
░██        ░███████ ░███████░███████  ░███████ ░██    ░██░██    ░██░██     ░███████
░██    ░██░██   ░██       ░██     ░██░██   ░██ ░██    ░██░██   ░███░██    ░██   ░██
 ░███████  ░█████░██░███████░███████  ░█████░██░██    ░██ ░█████░██░██     ░█████░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 widecolumn
🟩 database
🟩 cassandra
🟩 scylladb
🟩 keyspaces
🟩 experimental
🟩 node-only

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

Runtime: Node.js only (cassandra-driver).

# @leyyo/widecolumn-cassandra

The Cassandra driver of `@leyyo/widecolumn`, on `cassandra-driver`. It speaks the Cassandra
protocol, so it covers ScyllaDB, Amazon Keyspaces, Azure Cosmos DB for Apache Cassandra and
DataStax Astra too. Applications import the library from `@leyyo/widecolumn-cassandra/sdk`
(`cassandra`) and never install it themselves.

The library is loaded when a connection opens, never when the driver is imported: importing
`@leyyo/widecolumn-cassandra` loads no cassandra-driver (widecolumn-t155). It is re-exported from
the `/sdk` entry only; an application that imported `cassandra` from `@leyyo/widecolumn-cassandra` changes the import
(breaking):

```ts
import { cassandra } from '@leyyo/widecolumn-cassandra/sdk'; // was: import { cassandra } from '@leyyo/widecolumn-cassandra'
```

```ts
import { readFileSync } from 'node:fs';
import { WIDECOLUMN_CASSANDRA_CONFIG, WidecolumnCassandra } from '@leyyo/widecolumn-cassandra';

WidecolumnCassandra.configure(WIDECOLUMN_CASSANDRA_CONFIG); // WIDECOLUMN_CASSANDRA_*
const profiles = WidecolumnCassandra.create('profiles')
  .configure({
    contactPoints: ['cassandra:9042'],
    localDataCenter: 'dc1',
    keyspace: 'app',
    timeoutMs: 5_000,
  })
  // cassandra-driver's own options: a server signed by a private CA is verified against that CA
  .native({ sslOptions: { ca: readFileSync('/etc/ssl/certs/db-ca.pem', 'utf8') } })
  .attach();

await profiles.createTable('users', ['profile']);
await profiles.put('users', 'user-1', { profile: { name: 'Ada' } });
await profiles.execute('SELECT * FROM orders WHERE customer_id = ?', [customerId]);
```

The row methods keep their tables in one shape, a wide row per key:
`(key text, family text, qualifier text, value blob, PRIMARY KEY ((key), family, qualifier))`.
A row is one partition, so a `put` is atomic. A `find` reads the whole partition page by page
(5000 cells a page, following the driver's `pageState`), so a wide row is never cut off
(widecolumn-t112). Rows are spread by a hash of their key, so `scan` is refused (`hasScan` is `false`), and families are not
checked. A `put` takes a timestamp (`timestampMs`, sent as `USING TIMESTAMP` in microseconds) and a
time to live (`ttlSeconds`, `USING TTL`, counted from the write; widecolumn-t182); a cell keeps one
version, which `findVersions` gives with its `WRITETIME`. The table holds every family, so a family
has neither versions nor a time to live of its own: `maxVersions` above 1 and `ttlSeconds` of
`createTable` are refused (`leyyo.widecolumn.no-versions`, `no-family-ttl`); give `ttlSeconds` to
each write instead. `putIf` and `increment` take neither (Cassandra refuses a timestamp on a
conditional statement). A delete is a tombstone at the time of the delete: a cell written with a
later timestamp stays. The application's own tables are
reached with `execute(cql, params?)`, prepared, with `?` and an array or `:name` and an object;
it is measured (`op` `execute`) and tells an optional connection its state like the row methods;
it reads every page of the result (5000 rows a page) up to `executeMaxRows` (100 000 by
default, `0` without a limit); a larger result fails with `WidecolumnQueryError` instead of coming
back cut off, so read it through `native` with paging or narrow the statement.
The connection opens on its first call, and the driver loads `cassandra-driver` then; its config is
still checked at start. `eager: true` (`WIDECOLUMN_CASSANDRA_EAGER`, `WIDECOLUMN_CASSANDRA_<NAME>_EAGER` for a
named connection, or `WIDECOLUMN_EAGER` for every connection) opens it at bootstrap (see "When
a connection opens" of `@leyyo/widecolumn`).

The keyspace is required and must exist. `timeoutMs` is the driver's `readTimeout` (its own 12 s
when missing, none with `0`). `native` is
the cassandra-driver `Client`.

## Transport security

**Behaviour change (2026-12-02, common-1660):** TLS is on by default off loopback, with the
server's certificate verified, in every environment, through the transport policy of
`@leyyo/core` (`transportPolicy`), checked for every contact point at attach or when the config is
read at start. Before, the connection had no TLS unless `.native({ sslOptions })` was given, and
the plain-text authenticator sent the password as it is.

- `ssl` (`WIDECOLUMN_CASSANDRA_SSL`) is new. Without it, a contact point off loopback turns TLS on
  with the certificate verified (`rejectUnauthorized: true` under the `sslOptions` of
  `.native(...)`: cassandra-driver itself turns the check off unless it is given); on loopback nothing changes: the
  `sslOptions` of `.native(...)`, none without it (widecolumn-t147).
- `ssl: false` or `.native({ sslOptions: { rejectUnauthorized: false } })` off loopback is refused
  with `leyyo.core.transport.refused` (widecolumn-t145). A server signed by a private CA is
  verified against it: `.native({ sslOptions: { ca } })`.
- Only when something else protects the path (a service mesh doing mTLS, a closed network), give
  the connection an exception with its reason: `.configure({ ..., ssl: false, insecure: { reason: 'mTLS by the mesh' } })` or `WIDECOLUMN_CASSANDRA_INSECURE_REASON`, or trust the network of the
  deployment once (`TRANSPORT_TRUSTED_HOSTS`). The reason is required in `staging` and
  `production`; every exception is warned about once and listed in the health output
  (`transport-exceptions`, widecolumn-t146).

<!-- lists:start -->

## Environment variables

| Key                                      | Type                 | Default    | Secret | Aliases |
| ---------------------------------------- | -------------------- | ---------- | ------ | ------- |
| `WIDECOLUMN_CASSANDRA_CONTACT_POINTS`    | List<text>           | (required) |        |         |
| `WIDECOLUMN_CASSANDRA_LOCAL_DATA_CENTER` | text                 | (required) |        |         |
| `WIDECOLUMN_CASSANDRA_KEYSPACE`          | text                 | (required) |        |         |
| `WIDECOLUMN_CASSANDRA_USER`              | text \| undefined    | (optional) |        |         |
| `WIDECOLUMN_CASSANDRA_PASSWORD`          | text \| undefined    | (optional) | secret |         |
| `WIDECOLUMN_CASSANDRA_SSL`               | boolean \| undefined | (optional) |        |         |
| `WIDECOLUMN_CASSANDRA_INSECURE_REASON`   | text \| undefined    | (optional) |        |         |
| `WIDECOLUMN_CASSANDRA_TIMEOUT_MS`        | integer \| undefined | (optional) |        |         |
| `WIDECOLUMN_CASSANDRA_EXECUTE_MAX_ROWS`  | integer \| undefined | (optional) |        |         |
| `WIDECOLUMN_CASSANDRA_EAGER`             | boolean \| undefined | (optional) |        |         |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The codes of the `DeveloperError`s the package throws: a mistake in the code or its setup, never a runtime failure.

| Code                                          | Message                                                      |
| --------------------------------------------- | ------------------------------------------------------------ |
| `leyyo.widecolumn.cassandra.missing-keyspace` | A Cassandra connection needs the keyspace its tables live in |

## Literals

The package defines no literals.

<!-- lists:end -->
