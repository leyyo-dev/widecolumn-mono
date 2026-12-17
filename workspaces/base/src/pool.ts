import {
  dataSourcePools,
  DeveloperError,
  type DataSourceClass,
  type DataSourcePool,
} from '@leyyo/core';
import type { WidecolumnBase } from './base.ts';
import { widecolumnHooks, type WidecolumnHook } from './hooks.ts';

/**
 * A class of wide-column connections, abstract ones included. Only its prototype and name are needed, so
 * classes with a protected constructor (every driver) fit too.
 */
export type WidecolumnBaseClass<D extends WidecolumnBase> = DataSourceClass<D>;

/**
 * The wide-column connections of the process, by name: the pool of `@leyyo/core`.
 * A read attaches the setups left without `.attach()` first.
 */
export type WidecolumnPool = DataSourcePool<WidecolumnBase, WidecolumnHook>;

/** The wide-column connections of the process: `widecolumns.get('reports')`. */
export const widecolumns: WidecolumnPool = dataSourcePools.create<WidecolumnBase, WidecolumnHook>({
  hooks: widecolumnHooks,
  resetKey: 'leyyo.widecolumn.widecolumns',
  errors: {
    notFound: (name, known) =>
      new DeveloperError('leyyo.widecolumn.not-found', 'No wide-column connection of this name', {
        name,
        hint: 'The pool holds only attached connections, by name (main without one); setups left without .attach() are attached at bootstrap.',
        fix: `Create the setup under this name, e.g. WidecolumnBigtable.named('${name}').configure(WIDECOLUMN_BIGTABLE_CONFIG), or ask for an attached name (${known.join(', ') || 'none yet'}); read it after bootstrap.`,
      }),
    wrongClass: (name, expected, found) =>
      new DeveloperError(
        'leyyo.widecolumn.wrong-class',
        'The wide-column connection of this name is of another class',
        {
          name,
          expected,
          actual: found.constructor.name,
          hint: 'widecolumns.get(Class, name) checks that the connection of the name was created by that driver class.',
          fix: `Ask with the driver it was created with: widecolumns.get(${found.constructor.name}, '${name}'), or ask for the name of a ${expected} connection.`,
        },
      ),
    duplicateName: (database) =>
      new DeveloperError(
        'leyyo.widecolumn.duplicate-name',
        'A wide-column connection of this name is already attached',
        {
          name: database.name,
          hint: 'Wide-column connections are told apart by their names across every driver; a second one with the same name could not be found again.',
          fix: `Create the "${database.name}" setup once, or give the second one another name: ${database.constructor.name}.named('other-name').configure(...).`,
        },
      ),
  },
});
