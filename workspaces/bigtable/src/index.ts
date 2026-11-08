import './guard.ts';

export {
  WidecolumnBigtable,
  WidecolumnBigtableSetup,
  type WidecolumnBigtableNative,
} from './bigtable.ts';
export {
  WIDECOLUMN_BIGTABLE_CONFIG,
  WidecolumnBigtableConfig,
  type WidecolumnBigtableOptions,
} from './config/bigtable.config.ts';
export * as bigtable from '@google-cloud/bigtable';
