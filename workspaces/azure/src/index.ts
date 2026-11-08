import './guard.ts';

export { WidecolumnAzure, WidecolumnAzureSetup } from './azure.ts';
export {
  WIDECOLUMN_AZURE_CONFIG,
  WidecolumnAzureConfig,
  type WidecolumnAzureConf,
  type WidecolumnAzureOptions,
} from './config/azure.config.ts';
export * as azureTables from '@azure/data-tables';
