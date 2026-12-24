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

░██       ░██
░██       ░██
░████████ ░████████  ░██████  ░███████  ░███████
░██    ░██░██    ░██      ░██░██       ░██    ░██
░██    ░██░██    ░██ ░███████ ░███████ ░█████████
░██    ░██░███   ░██░██   ░██       ░██░██
░██    ░██░██░█████  ░█████░██░███████  ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 widecolumn
🟩 database
🟩 hbase
🟩 hadoop
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/widecolumn-hbase

The Apache HBase driver of `@leyyo/widecolumn`, over the HBase REST server (Stargate) through the
`HttpClient` of `@leyyo/http`. The application attaches an http-client provider
(`@leyyo/http-axios`).

```ts
import { AxiosProvider } from '@leyyo/http-axios';
import { WidecolumnHbase } from '@leyyo/widecolumn-hbase';

AxiosProvider.create().attach();
const logs = WidecolumnHbase.create('logs')
  .configure({ url: 'https://hbase-rest:8443', namespace: 'app' }) // or WIDECOLUMN_HBASE_CONFIG
  .attach();

await logs.put('entries', 'svc#2026-11-07T10:00', { e: { level: 'info', text: 'started' } });
```

The connection opens on its first call; its config is still checked at start. `eager: true`
(`WIDECOLUMN_HBASE_EAGER`, `WIDECOLUMN_HBASE_<NAME>_EAGER` for a named connection, or
`WIDECOLUMN_EAGER` for every connection) opens it at bootstrap (see "When a connection opens" of
`@leyyo/widecolumn`).

The REST server is a third party: no correlation id, credentials only from `tokenProvider`
(Bearer), or `user` and `password` (Basic; `basicAuth` in the options to give them late).
`tokenProvider`, `basicAuth` and `headers` only code gives; the config
(`WIDECOLUMN_HBASE_*`, `WidecolumnHbaseConf`) has the rest. A `put` is one atomic
mutation of the row. A write takes a timestamp (`timestampMs`, the `timestamp` of each cell; the
region server's clock without one) and `findVersions` reads the versions back with `?v=`; a family
keeps the `maxVersions` (1 by default) and the `ttlSeconds` of `createTable` as `VERSIONS` and
`TTL` of its schema, and HBase itself leaves older versions and cells past their time out of every
read (widecolumn-t181). The REST server has no time to live per write: `ttlSeconds` of `put` is
refused (`leyyo.widecolumn.no-cell-ttl`, `hasCellTtl` is `false`). Keys, families and qualifiers go into the path encoded, keys and values into
the JSON in Base64. `timeoutMs` is the timeout of every request (the http-client provider's when missing or `0`). `native` is the `HttpClient`.

`putIf` and `deleteIf` are the REST server's check-and-put and check-and-delete
(`PUT /<table>/<row>?check=put` and `?check=delete`; the last cell of the cell set is the cell to
compare, `304 Not Modified` when it differs), atomic on the region server:

- A cell that must be missing (`value: undefined`) is checked with an empty value, which HBase reads
  as "missing or empty": a cell that holds empty bytes counts as missing too.
- The server checks only a cell that the same request writes. A check of a value that the cells
  don't write writes that value back unchanged; a check of a missing cell that the cells don't write
  can't be sent and is a developer error (`leyyo.widecolumn.invalid-check`).
- `deleteIf` of a whole row deletes all the families of the table (one schema read first).

`scan` is the stateless scanner of the REST server (`GET /<table>/*?startrow=&endrow=&limit=`):
`startrow` is inclusive, `endrow` exclusive. A `prefix` is sent as the range of its keys
(`startrow` = the prefix, `endrow` = the first key after them), never as the scanner's own prefix
(`/<table>/<prefix>*`): on HBase 2.1 that only starts at the prefix and reads on to the end of the
table, since the server filters by the prefix only together with a `filter` parameter
(widecolumn-t46 on a real server, widecolumn-t189). A range without rows is an empty cell set.

## Transport security

**Behaviour change (2026-12-02, common-1660):** the calls go through `HttpClient` of
`@leyyo/http`, which reports its address to the transport policy of `@leyyo/core` when the
connection opens (at bootstrap with `eager`, else on the first call): off loopback the `url` must
be `https://` in every environment, else the open fails with `leyyo.core.transport.refused`
(widecolumn-t148). On loopback (`http://localhost:8080`) nothing changes. Only when something
else protects the path (a service mesh doing mTLS, a closed network), give the connection an
exception with its reason: `.configure({ ..., insecure: { reason: 'mTLS by the mesh' } })` or
`WIDECOLUMN_HBASE_INSECURE_REASON`, or trust the network of the deployment once
(`TRANSPORT_TRUSTED_HOSTS`). The reason is required in `staging` and `production`; every
exception is listed in the health output (`transport-exceptions`).

<!-- lists:start -->

## Environment variables

| Key                                | Type                 | Default    | Secret | Aliases |
| ---------------------------------- | -------------------- | ---------- | ------ | ------- |
| `WIDECOLUMN_HBASE_URL`             | text                 | (required) |        |         |
| `WIDECOLUMN_HBASE_NAMESPACE`       | text \| undefined    | (optional) |        |         |
| `WIDECOLUMN_HBASE_USER`            | text \| undefined    | (optional) |        |         |
| `WIDECOLUMN_HBASE_PASSWORD`        | text \| undefined    | (optional) | secret |         |
| `WIDECOLUMN_HBASE_INSECURE_REASON` | text \| undefined    | (optional) |        |         |
| `WIDECOLUMN_HBASE_TIMEOUT_MS`      | integer \| undefined | (optional) |        |         |
| `WIDECOLUMN_HBASE_MAX_SCAN_ROWS`   | integer \| undefined | (optional) |        |         |
| `WIDECOLUMN_HBASE_EAGER`           | boolean \| undefined | (optional) |        |         |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The codes of the `DeveloperError`s the package throws: a mistake in the code or its setup, never a runtime failure.

| Code                             | Message                                                      |
| -------------------------------- | ------------------------------------------------------------ |
| `leyyo.widecolumn.invalid-check` | HBase checks a missing cell only when putIf writes that cell |

## Literals

The package defines no literals.

<!-- lists:end -->
