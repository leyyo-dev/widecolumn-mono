import { HookSet, type SourceHook } from '@leyyo/core';

/**
 * The hook of the widecolumn connections (`docs/hooks.md` of leyyo/common-mono): `opened` when a
 * connection opened, `closed` when it closed. Attached with the pool's `hook(...)`.
 */
export type WidecolumnHook = SourceHook;

/** The hooks attached to the pool; the base calls them, the pool attaches them. */
export const widecolumnHooks: HookSet<WidecolumnHook> = new HookSet<WidecolumnHook>(
  'widecolumn',
  '@leyyo/widecolumn',
);
