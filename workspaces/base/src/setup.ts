import { attachGuard, DeveloperError } from '@leyyo/core';
import type { WidecolumnDatabase } from './database.ts';
import { widecolumns, type WidecolumnPoolImpl } from './pool.ts';

// The pool with the methods the package uses itself.
const databasePool = widecolumns as WidecolumnPoolImpl;

/** The options of `.widecolumn(...)`, the same for every driver. */
export interface WidecolumnOptions {
  /** How long one operation may take; the driver stops waiting after that. */
  readonly timeoutMs?: number;
}

/** Options a setup collects, by setup method; a driver adds its own methods'. */
export interface WidecolumnSetupOptions {
  /** The options of `.widecolumn(...)`. */
  readonly widecolumn?: WidecolumnOptions;
}

/** Creates the connection from the collected options; a driver passes a closure over its constructor. */
export type WidecolumnFactory<D extends WidecolumnDatabase, O extends WidecolumnSetupOptions> = (
  options: Readonly<O>,
  name: string | undefined,
) => D;

/**
 * The setup of a wide-column connection: `.widecolumn(...)`, the driver's own method, `.attach()`.
 * Exactly one of the driver's own methods is required. Each method is called at most once; a
 * setup is attached once, and one never attached stops the start.
 */
export class WidecolumnSetup<D extends WidecolumnDatabase, O extends WidecolumnSetupOptions> {
  private readonly _name: string | undefined;
  private readonly _create: WidecolumnFactory<D, O>;
  private readonly _required: readonly (keyof O & string)[];
  private readonly _options: Partial<O> = {};
  private _isUsed = false;

  /**
   * Takes the name given to `create`, how the connection is made and the driver's methods of
   * which exactly one must be called (`['cassandra']`).
   */
  constructor(
    name: string | undefined,
    create: WidecolumnFactory<D, O>,
    required: readonly (keyof O & string)[],
  ) {
    this._name = name;
    this._create = create;
    this._required = required;
    databasePool.track(this);
  }

  /**
   * The Leyyo options, the same for every driver; optional.
   * @throws {DeveloperError} `leyyo.widecolumn.repeated-option`, `leyyo.widecolumn.attached`.
   */
  widecolumn(options: WidecolumnOptions): this {
    return this.set('widecolumn', options);
  }

  /**
   * Creates the connection and adds it to the pool; it opens at bootstrap.
   * @throws {DeveloperError} `leyyo.core.pool.attach-in-construction`,
   * `leyyo.core.pool.attach-from-package` (`attachGuard`), `leyyo.widecolumn.missing-options`
   * without one of the driver's methods, `leyyo.widecolumn.conflicting-options` with more than one,
   * `leyyo.widecolumn.attached`, `leyyo.widecolumn.duplicate-name` and the checks of the connection.
   */
  attach(): D {
    this._assertOpen();
    const name = this._name ?? 'default';
    attachGuard.check({ kind: 'wide-column connection', name, owner: '@leyyo/widecolumn' });
    const given = this._required.filter((k) => Object.hasOwn(this._options, k));
    if (given.length === 0) {
      throw new DeveloperError(
        'leyyo.widecolumn.missing-options',
        'A wide-column setup needs the method of its driver before .attach()',
        { name, methods: this._required },
      );
    }
    if (given.length > 1) {
      throw new DeveloperError(
        'leyyo.widecolumn.conflicting-options',
        'A wide-column setup takes only one of the methods of its driver',
        { name, methods: given },
      );
    }
    this._isUsed = true;
    const database = this._create(this._options as O, this._name);
    databasePool.add(this, database);
    return database;
  }

  /**
   * Stores the options of one setup method.
   * @throws {DeveloperError} `leyyo.widecolumn.repeated-option`, `leyyo.widecolumn.attached`.
   */
  protected set<K extends keyof O>(key: K, value: O[K]): this {
    this._assertOpen();
    if (Object.hasOwn(this._options, key)) {
      throw new DeveloperError(
        'leyyo.widecolumn.repeated-option',
        `.${String(key)}() can be called once on a wide-column setup`,
        { method: String(key) },
      );
    }
    this._options[key] = value;
    return this;
  }

  private _assertOpen(): void {
    if (this._isUsed) {
      throw new DeveloperError(
        'leyyo.widecolumn.attached',
        'This wide-column setup is already attached; create a new one',
      );
    }
  }
}
