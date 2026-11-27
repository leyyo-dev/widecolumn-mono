/**
 * The library the driver uses, for applications that need it (the client options of
 * `.native(...)`, `types`, `policies`): `import { cassandra } from '@leyyo/widecolumn-cassandra/sdk'`.
 * Kept out of the main entry, so importing the driver loads no library; the driver loads it when
 * the connection opens.
 */
export * as cassandra from 'cassandra-driver';
