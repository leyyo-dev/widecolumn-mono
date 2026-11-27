/**
 * The library the driver uses, for applications that need it (`AzureNamedKeyCredential`, the
 * client options of `.native(...)`): `import { azureTables } from '@leyyo/widecolumn-azure/sdk'`.
 * Kept out of the main entry, so importing the driver loads no library; the driver loads it when
 * the connection opens.
 */
export * as azureTables from '@azure/data-tables';
