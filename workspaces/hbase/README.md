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

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/widecolumn-hbase

The Apache HBase driver of `@leyyo/widecolumn`, over the HBase REST server (Stargate) through the
`HttpClient` of `@leyyo/http`. The application attaches an http-client provider
(`@leyyo/http-axios`).

```ts
import { AxiosProvider } from '@leyyo/http-axios';
import { WidecolumnHbase } from '@leyyo/widecolumn-hbase';

AxiosProvider.create().attach();
const logs = WidecolumnHbase.create('logs')
  .configure({ url: 'http://hbase-rest:8080', namespace: 'app' }) // or WIDECOLUMN_HBASE_CONFIG
  .attach();

await logs.put('entries', 'svc#2026-11-07T10:00', { e: { level: 'info', text: 'started' } });
```

The REST server is a third party: no correlation id, credentials only from `tokenProvider`
(Bearer), or `user` and `password` (Basic; `basicAuth` in the options to give them late).
`tokenProvider`, `basicAuth` and `headers` only code gives; the config
(`WIDECOLUMN_HBASE_*`, `WidecolumnHbaseConf`) has the rest. `createTable` sets one version per family; a `put` is one atomic
mutation of the row. Keys, families and qualifiers go into the path encoded, keys and values into
the JSON in Base64. `timeoutMs` is the timeout of every request (the http-client provider's when missing or `0`). `native` is the `HttpClient`.

<!-- lists:start -->

## Environment variables

| Key                              | Type                 | Default    | Secret | Aliases |
| -------------------------------- | -------------------- | ---------- | ------ | ------- |
| `WIDECOLUMN_HBASE_URL`           | text                 | (required) |        |         |
| `WIDECOLUMN_HBASE_NAMESPACE`     | text \| undefined    | (optional) |        |         |
| `WIDECOLUMN_HBASE_USER`          | text \| undefined    | (optional) |        |         |
| `WIDECOLUMN_HBASE_PASSWORD`      | text \| undefined    | (optional) | secret |         |
| `WIDECOLUMN_HBASE_TIMEOUT_MS`    | integer \| undefined | (optional) |        |         |
| `WIDECOLUMN_HBASE_MAX_SCAN_ROWS` | integer \| undefined | (optional) |        |         |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The package defines no developer error codes.

## Literals

The package defines no literals.

<!-- lists:end -->
