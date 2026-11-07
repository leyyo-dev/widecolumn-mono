import { DeveloperError } from '@leyyo/core';
import type { WidecolumnDatabase } from './database.ts';

/**
 * A class of wide-column connections, abstract ones included. Only its prototype and name are needed, so
 * classes with a protected constructor (every driver) fit too.
 */
export interface WidecolumnDatabaseClass<D extends WidecolumnDatabase> {
  /** The prototype every connection of the class has. */
  readonly prototype: D;
  /** The class name, for messages. */
  readonly name: string;
}

/** The wide-column connections of the process, by name. */
export interface WidecolumnPool {
  /**
   * The connection of the name (`default` when none is given).
   * @throws {DeveloperError} `leyyo.widecolumn.not-found` when there is none.
   */
  get(name?: string): WidecolumnDatabase;
  /**
   * The connection of the name, typed by its class (`default` when no name is given).
   * @throws {DeveloperError} `leyyo.widecolumn.not-found` when there is none, `leyyo.widecolumn.wrong-class`
   * when it is of another class.
   */
  get<D extends WidecolumnDatabase>(cls: WidecolumnDatabaseClass<D>, name?: string): D;
  /** The connection of the name, or `undefined`. */
  find(name?: string): WidecolumnDatabase | undefined;
  /** Every connection, in the order they were attached. */
  list(): WidecolumnDatabase[];
  /** Only for tests: forgets every connection and setup without closing them. */
  $testReset(): void;
}

/** The pool with the methods the package uses itself; not exported from the package. */
export class WidecolumnPoolImpl implements WidecolumnPool {
  private readonly _databases = new Map<string, WidecolumnDatabase>();
  private readonly _pending = new Set<object>();

  /** The connection of the name. */
  get(name?: string): WidecolumnDatabase;
  /** The connection of the name, typed by its class. */
  get<D extends WidecolumnDatabase>(cls: WidecolumnDatabaseClass<D>, name?: string): D;
  get<D extends WidecolumnDatabase>(
    clsOrName?: string | WidecolumnDatabaseClass<D>,
    name?: string,
  ): WidecolumnDatabase | D {
    const cls = typeof clsOrName === 'string' ? undefined : clsOrName;
    const given = (typeof clsOrName === 'string' ? clsOrName : name) ?? 'default';
    const found = this._databases.get(given);
    if (found === undefined) {
      throw new DeveloperError(
        'leyyo.widecolumn.not-found',
        'No wide-column connection of this name',
        {
          name: given,
        },
      );
    }
    if (cls !== undefined && !Object.prototype.isPrototypeOf.call(cls.prototype, found)) {
      throw new DeveloperError(
        'leyyo.widecolumn.wrong-class',
        'The wide-column connection of this name is of another class',
        { name: given, expected: cls.name, actual: found.constructor.name },
      );
    }
    return found;
  }

  find(name = 'default'): WidecolumnDatabase | undefined {
    return this._databases.get(name);
  }

  list(): WidecolumnDatabase[] {
    return [...this._databases.values()];
  }

  $testReset(): void {
    this._databases.clear();
    this._pending.clear();
  }

  /** Remembers a setup until it is attached. */
  track(setup: object): void {
    this._pending.add(setup);
  }

  /**
   * Adds an attached connection.
   * @throws {DeveloperError} `leyyo.widecolumn.duplicate-name`.
   */
  add(setup: object, database: WidecolumnDatabase): void {
    this._pending.delete(setup);
    if (this._databases.has(database.name)) {
      throw new DeveloperError(
        'leyyo.widecolumn.duplicate-name',
        'A wide-column connection of this name is already attached',
        { name: database.name },
      );
    }
    this._databases.set(database.name, database);
  }

  /**
   * Stops the start when a setup was created and never attached.
   * @throws {DeveloperError} `leyyo.widecolumn.not-attached`.
   */
  verify(): void {
    if (this._pending.size > 0) {
      throw new DeveloperError(
        'leyyo.widecolumn.not-attached',
        'A wide-column setup was created but never attached',
        { count: this._pending.size },
      );
    }
  }
}

/** The wide-column connections of the process: `widecolumns.get('profiles')`. */
export const widecolumns: WidecolumnPool = new WidecolumnPoolImpl();
