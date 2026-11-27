/**
 * The library the driver uses, for applications that need it (the client options of
 * `.native(...)`, its filters and mutations): `import { bigtable } from '@leyyo/widecolumn-bigtable/sdk'`.
 * Kept out of the main entry, so importing the driver loads no library; the driver loads it when
 * the connection opens.
 */
export * as bigtable from '@google-cloud/bigtable';
