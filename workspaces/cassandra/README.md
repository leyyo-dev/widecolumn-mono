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

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/widecolumn-cassandra

The Cassandra driver of `@leyyo/widecolumn`, on `cassandra-driver`. It speaks the Cassandra
protocol, so it covers ScyllaDB, Amazon Keyspaces, Azure Cosmos DB for Apache Cassandra and
DataStax Astra too. Applications import the library from here (`cassandra`) and never install it
themselves.

```ts
import { WIDECOLUMN_CASSANDRA_CONFIG, WidecolumnCassandra } from '@leyyo/widecolumn-cassandra';

WidecolumnCassandra.configure(WIDECOLUMN_CASSANDRA_CONFIG); // WIDECOLUMN_CASSANDRA_*
const profiles = WidecolumnCassandra.create('profiles')
  .configure({
    contactPoints: ['cassandra:9042'],
    localDataCenter: 'dc1',
    keyspace: 'app',
    timeoutMs: 5_000,
  })
  .native({ sslOptions: { rejectUnauthorized: true } }) // cassandra-driver's own options; optional
  .attach();

await profiles.createTable('users', ['profile']);
await profiles.put('users', 'user-1', { profile: { name: 'Ada' } });
await profiles.execute('SELECT * FROM orders WHERE customer_id = ?', [customerId]);
```

The row methods keep their tables in one shape, a wide row per key:
`(key text, family text, qualifier text, value blob, PRIMARY KEY ((key), family, qualifier))`.
A row is one partition, so a `put` is atomic. A `find` reads the whole partition page by page
(5000 cells a page, following the driver's `pageState`), so a wide row is never cut off. Rows are
spread by a hash of their key, so `scan` is refused (`hasScan` is `false`), and families are not
checked. The application's own tables are
reached with `execute(cql, params?)`, prepared, with `?` and an array or `:name` and an object;
it is measured (`op` `execute`) and tells an optional connection its state like the row methods;
it gives the rows of the first page only (the driver's `fetchSize`, 5000), so a larger result is
read through `native` with paging.
The keyspace is required and must exist. `timeoutMs` is the driver's `readTimeout`. `native` is
the cassandra-driver `Client`.

<!-- lists:start -->

## Environment variables

| Key                                      | Type                 | Default    | Secret | Aliases |
| ---------------------------------------- | -------------------- | ---------- | ------ | ------- |
| `WIDECOLUMN_CASSANDRA_CONTACT_POINTS`    | List<text>           | (required) |        |         |
| `WIDECOLUMN_CASSANDRA_LOCAL_DATA_CENTER` | text                 | (required) |        |         |
| `WIDECOLUMN_CASSANDRA_KEYSPACE`          | text                 | (required) |        |         |
| `WIDECOLUMN_CASSANDRA_USER`              | text \| undefined    | (optional) |        |         |
| `WIDECOLUMN_CASSANDRA_PASSWORD`          | text \| undefined    | (optional) | secret |         |
| `WIDECOLUMN_CASSANDRA_TIMEOUT_MS`        | integer \| undefined | (optional) |        |         |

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
