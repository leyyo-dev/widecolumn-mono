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
import { HbaseDatabase } from '@leyyo/widecolumn-hbase';

AxiosProvider.create().attach();
const logs = HbaseDatabase.create('logs')
  .hbase({ url: 'http://hbase-rest:8080', namespace: 'app' })
  .attach();

await logs.put('entries', 'svc#2026-11-07T10:00', { e: { level: 'info', text: 'started' } });
```

The REST server is a third party: no correlation id, credentials only from `tokenProvider`
(Bearer) or `basicAuth` (Basic). `createTable` sets one version per family; a `put` is one atomic
mutation of the row. Keys, families and qualifiers go into the path encoded, keys and values into
the JSON in Base64. `timeoutMs` is the timeout of every request. `native` is the `HttpClient`.
