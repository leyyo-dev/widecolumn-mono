import { builtin, registry } from '@leyyo/core';
import type { WidecolumnDatabase } from './database.ts';
import { widecolumns, type WidecolumnDatabaseClass } from './pool.ts';

/** What `@InjectWidecolumn` was given. */
interface InjectWidecolumnOptions {
  readonly cls?: WidecolumnDatabaseClass<WidecolumnDatabase>;
  readonly name?: string;
}

const injectWidecolumnDef = builtin('leyyo.widecolumn.InjectWidecolumn', () =>
  registry.define<InjectWidecolumnOptions>({
    fqn: 'leyyo.widecolumn.InjectWidecolumn',
    targets: ['accessor'],
    category: 'di',
    tags: ['widecolumn'],
    replace: ({ cls, name }) => ({
      get: (): WidecolumnDatabase =>
        cls === undefined ? widecolumns.get(name) : widecolumns.get(cls, name),
    }),
  }),
);

/** The accessor decorator of `@InjectWidecolumn`. */
type WidecolumnAccessorDecorator<T> = <This>(
  target: ClassAccessorDecoratorTarget<This, T>,
  context: ClassAccessorDecoratorContext<This, T>,
) => ClassAccessorDecoratorResult<This, T>;

/**
 * Injects a wide-column connection of the pool, read on every access, so the order of setup and
 * bootstrap does not matter: `@InjectWidecolumn('profiles') accessor db!: WidecolumnDatabase`, typed with
 * `@InjectWidecolumn(CassandraDatabase, 'profiles') accessor cs!: CassandraDatabase`. Without a name it is
 * `default`; a missing connection, or one of another class, throws on access.
 */
export const InjectWidecolumn = injectWidecolumnDef.factory(
  <D extends WidecolumnDatabase = WidecolumnDatabase>(
    clsOrName?: WidecolumnDatabaseClass<D> | string,
    name?: string,
  ): WidecolumnAccessorDecorator<D> => {
    const options: InjectWidecolumnOptions =
      typeof clsOrName === 'string'
        ? { name: clsOrName }
        : clsOrName === undefined
          ? {}
          : { cls: clsOrName, ...(name === undefined ? {} : { name }) };
    return injectWidecolumnDef.decorate(options) as unknown as WidecolumnAccessorDecorator<D>;
  },
);
