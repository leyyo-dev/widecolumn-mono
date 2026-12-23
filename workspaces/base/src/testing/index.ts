// The memory database; the shared tests of wide-column drivers (they need Vitest) are in
// `@leyyo/widecolumn-testing`.
export {
  WidecolumnMemory,
  WidecolumnMemorySetup,
  type WidecolumnMemoryOptions,
  type MemoryWidecolumnCell,
  type MemoryWidecolumnStore,
  type MemoryWidecolumnTable,
} from './memory.ts';
