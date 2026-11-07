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
import { CassandraDatabase } from '@leyyo/widecolumn-cassandra';

const profiles = CassandraDatabase.create('profiles')
  .widecolumn({ timeoutMs: 5_000 })
  .cassandra({ contactPoints: ['cassandra:9042'], localDataCenter: 'dc1', keyspace: 'app' })
  .attach();

await profiles.createTable('users', ['profile']);
await profiles.put('users', 'user-1', { profile: { name: 'Ada' } });
await profiles.execute('SELECT * FROM orders WHERE customer_id = ?', [customerId]);
```

The row methods keep their tables in one shape, a wide row per key:
`(key text, family text, qualifier text, value blob, PRIMARY KEY ((key), family, qualifier))`.
A row is one partition, so a `put` is atomic. Rows are spread by a hash of their key, so `scan`
is refused (`hasScan` is `false`), and families are not checked. The application's own tables are
reached with `execute(cql, params?)`, prepared, with `?` and an array or `:name` and an object.
The keyspace is required and must exist. `timeoutMs` is the driver's `readTimeout`. `native` is
the cassandra-driver `Client`.
