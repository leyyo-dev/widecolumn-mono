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

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/widecolumn-bigtable

The Google Cloud Bigtable driver of `@leyyo/widecolumn`, on `@google-cloud/bigtable`.
Applications import the library from here (`bigtable`) and never install it themselves.

```ts
import { BigtableDatabase } from '@leyyo/widecolumn-bigtable';

const events = BigtableDatabase.create('events')
  .bigtable({ projectId: 'acme', instanceId: 'main', appProfileId: 'app' })
  .attach();

await events.put('clicks', 'user-1#2026-11-07', { click: { page: '/home' } });
await events.scan('clicks', { prefix: 'user-1#', limit: 20 });
```

`.bigtable(...)` takes the client options as they are (`credentials`, `keyFilename`,
`appProfileId`, ...) and the `instanceId`; for the emulator, `apiEndpoint` is its `host:port`.
`createTable` sets one version per family, reads take the latest cell, a `put` is one atomic
mutation of the row. `timeoutMs` is the gax `timeout` of every call. `native` is the `Instance`.
