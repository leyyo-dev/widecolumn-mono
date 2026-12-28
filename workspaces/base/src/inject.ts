import { builtin, connections, registry } from '@leyyo/core';
import type { WidecolumnBase } from './base.ts';
import { widecolumns, type WidecolumnBaseClass } from './pool.ts';
import { FQN } from './leyyo/namespace.ts';

/** What `@InjectWidecolumn` was given. */
interface InjectWidecolumnOptions {
  readonly cls?: WidecolumnBaseClass<WidecolumnBase>;
  readonly name?: string;
}

const injectWidecolumnDef = builtin(FQN.of('InjectWidecolumn'), () =>
  registry.define<InjectWidecolumnOptions, 'accessor'>({
    fqn: FQN.of('InjectWidecolumn'),
    targets: ['accessor'],
    category: 'di',
    tags: ['widecolumn'],
    replace: ({ cls, name }) => ({
      get(this: object): WidecolumnBase {
        const database = cls === undefined ? widecolumns.get(name) : widecolumns.get(cls, name);
        // The class that injects it uses it (`usedBy` of /infra/ready).
        connections.find('widecolumn', database.name)?.use(this.constructor.name);
        return database;
      },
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
 * bootstrap does not matter: `@InjectWidecolumn('profiles') accessor db!: WidecolumnBase`, typed with
 * `@InjectWidecolumn(WidecolumnCassandra, 'profiles') accessor cs!: WidecolumnCassandra`. Without a name it is
 * `main`; a missing connection, or one of another class, throws on access.
 */
export const InjectWidecolumn = injectWidecolumnDef.factory(
  <D extends WidecolumnBase = WidecolumnBase>(
    clsOrName?: WidecolumnBaseClass<D> | string,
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
