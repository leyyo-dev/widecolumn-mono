/**
 * The params of the package's errors that tell the inside of the service: the code that catches
 * an error reads them and the log writes them, but no caller gets them (`internalParams` of
 * `@ErrorDef`), so the default answer names no connection, driver, table, column family or column.
 * The `op`, the row `key` and the limits stay. A service that wants one of them in its answer turns
 * the error into its own.
 */
export const WIDECOLUMN_INTERNAL_PARAMS: readonly string[] = [
  'connection',
  'driver',
  'table',
  'family',
  'column',
];
