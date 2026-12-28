import {
  Config,
  Field,
  Sealed,
  Secret,
  TransportInsecureConfig,
  type TransportInsecure,
} from '@leyyo/core';
import type { NamedKeyCredential } from '@azure/data-tables';
import type { SASCredential, TokenCredential } from '@azure/core-auth';
import type { WidecolumnOptions } from '@leyyo/widecolumn';
import { azureCredentials, type AzureCredentialsOptions } from '@leyyo/cloud-azure';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `WidecolumnAzureConfig`, its token in `.configure(...)`. */
export const WIDECOLUMN_AZURE_CONFIG = FQN.of('WidecolumnAzureConfig');

/**
 * The options of an Azure Table connection, as its config carries them: a connection string, or
 * the table endpoint with a SAS in it or with the Entra ID credential of `@leyyo/cloud-azure`
 * (client secret, certificate, workload or managed identity; `DefaultAzureCredential` without a
 * source). A credential object comes only from code (`WidecolumnAzureOptions`).
 */
export interface WidecolumnAzureConf extends WidecolumnOptions, AzureCredentialsOptions {
  /** The connection string of the storage account or of Cosmos DB for Table. */
  readonly connectionString?: string | undefined;
  /**
   * The table endpoint of the account, `https://<account>.table.core.windows.net`, instead of a
   * connection string: with a SAS in it, with `credential`, or with Entra ID.
   */
  readonly url?: string | undefined;
  /**
   * The most table clients the connection keeps, one per table used; the one used least recently
   * is dropped first and made again on its next use. `WIDECOLUMN_AZURE_MAX_TABLES` (1000) when
   * missing, no limit with `0`.
   */
  readonly maxTables?: number | undefined;
  /**
   * The exception from the transport policy of `@leyyo/core` (common-1660): off loopback the table
   * endpoint (of `url` or of the connection string) must be `https://` unless the connection has
   * `insecure: { reason }`. Azurite on loopback needs none. The reason is required in `staging`
   * and `production`.
   */
  readonly insecure?: TransportInsecure | undefined;
}

/** The options of an Azure Table connection: those of the config and a credential object. */
export interface WidecolumnAzureOptions extends WidecolumnAzureConf {
  /** The credential of `url`: the account key, a SAS or a token of Microsoft Entra ID. */
  readonly credential?: NamedKeyCredential | SASCredential | TokenCredential | undefined;
}

/**
 * The config of an Azure Table connection, `WIDECOLUMN_AZURE_*`, read only when a connection uses
 * it (`.configure(WIDECOLUMN_AZURE_CONFIG)`). The Azure library reads no environment variable of
 * its own, and the connection string is a secret, so there are no aliases. A credential object
 * cannot come from the environment: with the config, the connection uses a connection string, a
 * URL with a SAS, or the URL with the Entra ID fields of `@leyyo/cloud-azure`
 * (`WIDECOLUMN_AZURE_TENANT_ID`, `_CLIENT_ID`, `_CLIENT_SECRET`, `_CLIENT_CERTIFICATE_PATH`,
 * `_CLIENT_CERTIFICATE_PASSWORD`, `_FEDERATED_TOKEN_FILE`, `_MANAGED_IDENTITY_CLIENT_ID`,
 * `_AUTHORITY_HOST`; the default chain without them).
 */
@Config(WIDECOLUMN_AZURE_CONFIG, { prefix: 'WIDECOLUMN_AZURE', onDemand: true })
export class WidecolumnAzureConfig
  extends azureCredentials.fieldsOf(Object)
  implements WidecolumnAzureConf
{
  /** `WIDECOLUMN_AZURE_CONNECTION_STRING`: the connection string of the account. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  connectionString: string | undefined;
  /** `WIDECOLUMN_AZURE_URL`: the table endpoint, instead of a connection string. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  url: string | undefined;
  /** `WIDECOLUMN_AZURE_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  @Sealed()
  insecure!: TransportInsecureConfig;
  /** `WIDECOLUMN_AZURE_TIMEOUT_MS`: how long one operation may take; 5 minutes when missing, no limit with `0`. */
  @Field('leyyo.core.Integer | undefined')
  timeoutMs: number | undefined;
  /**
   * `WIDECOLUMN_AZURE_MAX_SCAN_ROWS`: the most rows one scan reads (a larger `limit` is lowered
   * to it); 100 000 when missing, no limit with `0`.
   */
  @Field('leyyo.core.Integer | undefined')
  maxScanRows: number | undefined;
  /**
   * `WIDECOLUMN_AZURE_MAX_TABLES`: the most table clients kept, one per table used; the least
   * recently used is dropped first; 1000 when missing, no limit with `0`.
   */
  @Field('leyyo.core.Integer | undefined')
  maxTables: number | undefined;
  /**
   * `WIDECOLUMN_AZURE_EAGER`: the connection opens at start; off when missing (it opens on its first
   * call). `WIDECOLUMN_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
}
