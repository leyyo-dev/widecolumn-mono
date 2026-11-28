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
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental — 0.x, no stability promise yet.

# @leyyo/widecolumn-azure

The Azure Table Storage driver of `@leyyo/widecolumn`, on `@azure/data-tables`; it covers Azure
Cosmos DB for Table too. Applications import the library from `@leyyo/widecolumn-azure/sdk`
(`azureTables`, e.g. for `AzureNamedKeyCredential` or the client options of `.native(...)`) and
never install it themselves.

The library is loaded when a connection opens, never when the driver is imported: importing
`@leyyo/widecolumn-azure` loads no `@azure/data-tables`. It is re-exported from the `/sdk` entry
only; an application that imported `azureTables` from `@leyyo/widecolumn-azure` changes the import
(breaking):

```ts
import { azureTables } from '@leyyo/widecolumn-azure/sdk'; // was: import { azureTables } from '@leyyo/widecolumn-azure'
```

```ts
import { WIDECOLUMN_AZURE_CONFIG, WidecolumnAzure } from '@leyyo/widecolumn-azure';

const carts = WidecolumnAzure.create('carts').configure(WIDECOLUMN_AZURE_CONFIG).attach(); // WIDECOLUMN_AZURE_CARTS_*
// or .configure({ connectionString }), or .configure({ url: 'https://velo.table.core.windows.net', credential }),
// or .configure({ url, tenantId, clientId, clientSecret }) for Entra ID (the default chain with url alone)

await carts.put('carts', 'user-1', { items: { 'sku-42': '2' } });
```

The connection opens on its first call, and the driver loads `@azure/data-tables` and makes the service client then; its config is
still checked at start. `eager: true` (`WIDECOLUMN_AZURE_EAGER`, `WIDECOLUMN_AZURE_<NAME>_EAGER` for a
named connection, or `WIDECOLUMN_EAGER` for every connection) opens it at bootstrap (see "When
a connection opens" of `@leyyo/widecolumn`).

A cell is an entity: the row key is its `PartitionKey`, `family:qualifier` its `RowKey`, the bytes
its `value` property (64 KiB at most). Rows sort by `PartitionKey`, so `scan` works. A `put` of up
to 100 cells and 4 MiB of payload (values in base64) is one transaction of the partition, a larger
one several. `/ \ # ?`, the control
characters and `%` are escaped in keys as `%XX`, so a range over them may sort differently. Tables
have no families; they are not checked. `timeoutMs` is an abort signal on every call (5 minutes when missing, none with `0`); the transactions of one `put` or `delete` share it. A connection keeps one table client per table, at most `maxTables` (1000 by default, none with `0`); the one used least recently is dropped first. `native` is
the `TableServiceClient`. For Azurite, pass `.native({ allowInsecureConnection: true })`; `.native(...)` takes the client
options of `@azure/data-tables`. A credential object only code gives; the config has a connection
string, a URL with a SAS, or the URL with the Entra ID fields of `@leyyo/cloud-azure` (a client
secret, a certificate, a federated token file, a managed identity; `DefaultAzureCredential`
without them). The order is the credential of the code, the connection string, the SAS, then
Entra ID; Entra ID options together with one of the others are refused
(`leyyo.widecolumn.azure.repeated-credential`).

<!-- lists:start -->

## Environment variables

| Key                                            | Type                 | Default    | Secret | Aliases |
| ---------------------------------------------- | -------------------- | ---------- | ------ | ------- |
| `WIDECOLUMN_AZURE_CONNECTION_STRING`           | text \| undefined    | (optional) | secret |         |
| `WIDECOLUMN_AZURE_URL`                         | text \| undefined    | (optional) | secret |         |
| `WIDECOLUMN_AZURE_TENANT_ID`                   | text \| undefined    | (optional) |        |         |
| `WIDECOLUMN_AZURE_CLIENT_ID`                   | text \| undefined    | (optional) |        |         |
| `WIDECOLUMN_AZURE_CLIENT_SECRET`               | text \| undefined    | (optional) | secret |         |
| `WIDECOLUMN_AZURE_CLIENT_CERTIFICATE_PATH`     | text \| undefined    | (optional) |        |         |
| `WIDECOLUMN_AZURE_CLIENT_CERTIFICATE_PASSWORD` | text \| undefined    | (optional) | secret |         |
| `WIDECOLUMN_AZURE_FEDERATED_TOKEN_FILE`        | text \| undefined    | (optional) |        |         |
| `WIDECOLUMN_AZURE_MANAGED_IDENTITY_CLIENT_ID`  | text \| undefined    | (optional) |        |         |
| `WIDECOLUMN_AZURE_AUTHORITY_HOST`              | text \| undefined    | (optional) |        |         |
| `WIDECOLUMN_AZURE_TIMEOUT_MS`                  | integer \| undefined | (optional) |        |         |
| `WIDECOLUMN_AZURE_MAX_SCAN_ROWS`               | integer \| undefined | (optional) |        |         |
| `WIDECOLUMN_AZURE_MAX_TABLES`                  | integer \| undefined | (optional) |        |         |
| `WIDECOLUMN_AZURE_EAGER`                       | boolean \| undefined | (optional) |        |         |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The codes of the `DeveloperError`s the package throws: a mistake in the code or its setup, never a runtime failure.

| Code                                     | Message                                                                       |
| ---------------------------------------- | ----------------------------------------------------------------------------- |
| `leyyo.widecolumn.azure.missing-account` | An Azure Table connection needs a connection string or the URL of its account |

## Literals

The package defines no literals.

<!-- lists:end -->
