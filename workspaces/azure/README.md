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

 ░██████  ░█████████░██    ░██░██░████░███████
      ░██      ░███ ░██    ░██░███   ░██    ░██
 ░███████    ░███   ░██    ░██░██    ░█████████
░██   ░██  ░███     ░██   ░███░██    ░██
 ░█████░██░█████████ ░█████░██░██     ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 widecolumn
🟩 database
🟩 azure
🟩 table-storage
🟩 cosmos-db

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/widecolumn-azure

The Azure Table Storage driver of `@leyyo/widecolumn`, on `@azure/data-tables`; it covers Azure
Cosmos DB for Table too. Applications import the library from here (`azureTables`) and never
install it themselves.

```ts
import { AzureTableDatabase } from '@leyyo/widecolumn-azure';

const carts = AzureTableDatabase.create('carts').azure({ connectionString }).attach();
// or .azure({ url: 'https://acme.table.core.windows.net', credential })

await carts.put('carts', 'user-1', { items: { 'sku-42': '2' } });
```

A cell is an entity: the row key is its `PartitionKey`, `family:qualifier` its `RowKey`, the bytes
its `value` property (64 KiB at most). Rows sort by `PartitionKey`, so `scan` works. A `put` of up
to 100 cells is one transaction of the partition, a larger one several. `/ \ # ?`, the control
characters and `%` are escaped in keys as `%XX`, so a range over them may sort differently. Tables
have no families; they are not checked. `timeoutMs` is an abort signal on every call. `native` is
the `TableServiceClient`. For Azurite, pass `clientOptions: { allowInsecureConnection: true }`.
