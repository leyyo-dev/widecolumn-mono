import { DeveloperError, type HookAddOptions, type HookTransport, testResets } from '@leyyo/core';
import { WIDECOLUMN_DEFAULT_NAME, type WidecolumnBase } from './base.ts';
import { widecolumnHooks, type WidecolumnHook } from './hooks.ts';

/**
 * A class of wide-column connections, abstract ones included. Only its prototype and name are needed, so
 * classes with a protected constructor (every driver) fit too.
 */
export interface WidecolumnBaseClass<D extends WidecolumnBase> {
  /** The prototype every connection of the class has. */
  readonly prototype: D;
  /** The class name, for messages. */
  readonly name: string;
}

/** The wide-column connections of the process, by name. */
export interface WidecolumnPool {
  /**
   * The connection of the name (`main` when none is given).
   * @throws {DeveloperError} `leyyo.widecolumn.not-found` when there is none.
   */
  get(name?: string): WidecolumnBase;
  /**
   * The connection of the name, typed by its class (`main` when no name is given).
   * @throws {DeveloperError} `leyyo.widecolumn.not-found` when there is none, `leyyo.widecolumn.wrong-class`
   * when it is of another class.
   */
  get<D extends WidecolumnBase>(cls: WidecolumnBaseClass<D>, name?: string): D;
  /** The connection of the name, or `undefined`. */
  find(name?: string): WidecolumnBase | undefined;
  /** Every connection, in the order they were attached. */
  list(): WidecolumnBase[];
  /**
   * Attaches a hook that is told when a connection opens and closes (`docs/hooks.md` of
   * leyyo/common-mono): a `WidecolumnHook`, or a transport that sends its events on `widecolumn.opened` and
   * `widecolumn.closed`. It takes the events of every connection without hooks of its own
   * (`.hook(...)` of its setup); with `options.override` also of those, and their own hooks are
   * skipped (section 1.1). `options.digestKey` digests the secrets of the options; without it they
   * are left out. Only the application attaches.
   * @throws {DeveloperError} `leyyo.core.pool.attach-in-construction`,
   * `leyyo.core.pool.attach-from-package`.
   */
  hook(hookOrTransport: WidecolumnHook | HookTransport, options?: HookAddOptions): void;
  /** Only for tests: forgets every connection, setup and hook without closing them. */
  $testReset(): void;
  /**
   * Members only leyyo packages use.
   * @internal
   */
  readonly $leyyo: WidecolumnPoolLeyyo;
}

/**
 * The members of `WidecolumnPool` only leyyo packages use: its `$leyyo` view.
 * @internal
 */
interface WidecolumnPoolLeyyo {
  /** Remembers a setup until it is attached. */
  track(setup: object): void;

  /** Forgets a setup that was built outside the pool (`WidecolumnSetup.$leyyo.build()`). */
  untrack(setup: object): void;

  /**
   * Adds an attached connection.
   * @throws {DeveloperError} `leyyo.widecolumn.duplicate-name`.
   */
  add(setup: object, database: WidecolumnBase): void;

  /**
   * Attaches every setup left without `.attach()`, in the order they were created; the host calls
   * it before it opens the connections.
   */
  verify(): void;
}

/** The pool with the methods the package uses itself; not exported from the package. */
class WidecolumnPoolImpl implements WidecolumnPool {
  private _view: WidecolumnPoolLeyyo | undefined;

  /**
   * Members only leyyo packages use.
   * @internal
   */
  get $leyyo(): WidecolumnPoolLeyyo {
    this._view ??= {
      track: (setup) => {
        this._track(setup);
      },
      untrack: (setup) => {
        this._untrack(setup);
      },
      add: (setup, database) => {
        this._add(setup, database);
      },
      verify: () => {
        this._verify();
      },
    };
    return this._view;
  }

  private readonly _databases = new Map<string, WidecolumnBase>();
  private readonly _pending = new Set<object>();

  /** The connection of the name. */
  get(name?: string): WidecolumnBase;
  /** The connection of the name, typed by its class. */
  get<D extends WidecolumnBase>(cls: WidecolumnBaseClass<D>, name?: string): D;
  get<D extends WidecolumnBase>(
    clsOrName?: string | WidecolumnBaseClass<D>,
    name?: string,
  ): WidecolumnBase | D {
    const cls = typeof clsOrName === 'string' ? undefined : clsOrName;
    const given = (typeof clsOrName === 'string' ? clsOrName : name) ?? WIDECOLUMN_DEFAULT_NAME;
    const found = this._databases.get(given);
    if (found === undefined) {
      throw new DeveloperError(
        'leyyo.widecolumn.not-found',
        'No wide-column connection of this name',
        {
          name: given,
          hint: 'The pool holds only attached connections, by name (main without one); setups left without .attach() are attached at bootstrap.',
          fix: `Create the setup under this name, e.g. WidecolumnBigtable.named('${given}').configure(WIDECOLUMN_BIGTABLE_CONFIG), or ask for an attached name (${[...this._databases.keys()].join(', ') || 'none yet'}); read it after bootstrap.`,
        },
      );
    }
    if (cls !== undefined && !Object.prototype.isPrototypeOf.call(cls.prototype, found)) {
      throw new DeveloperError(
        'leyyo.widecolumn.wrong-class',
        'The wide-column connection of this name is of another class',
        {
          name: given,
          expected: cls.name,
          actual: found.constructor.name,
          hint: 'widecolumns.get(Class, name) checks that the connection of the name was created by that driver class.',
          fix: `Ask with the driver it was created with: widecolumns.get(${found.constructor.name}, '${given}'), or ask for the name of a ${cls.name} connection.`,
        },
      );
    }
    return found;
  }

  find(name = WIDECOLUMN_DEFAULT_NAME): WidecolumnBase | undefined {
    return this._databases.get(name);
  }

  list(): WidecolumnBase[] {
    return [...this._databases.values()];
  }

  hook(hookOrTransport: WidecolumnHook | HookTransport, options?: HookAddOptions): void {
    widecolumnHooks.add(hookOrTransport, options);
  }

  $testReset(): void {
    this._databases.clear();
    this._pending.clear();
    widecolumnHooks.$testReset();
  }

  /** Remembers a setup until it is attached. */
  private _track(setup: object): void {
    this._pending.add(setup);
  }

  /** Forgets a setup that was built outside the pool (`WidecolumnSetup.$leyyo.build()`). */
  private _untrack(setup: object): void {
    this._pending.delete(setup);
  }

  /**
   * Adds an attached connection.
   * @throws {DeveloperError} `leyyo.widecolumn.duplicate-name`.
   */
  private _add(setup: object, database: WidecolumnBase): void {
    this._pending.delete(setup);
    if (this._databases.has(database.name)) {
      throw new DeveloperError(
        'leyyo.widecolumn.duplicate-name',
        'A wide-column connection of this name is already attached',
        {
          name: database.name,
          hint: 'Wide-column connections are told apart by their names across every driver; a second one with the same name could not be found again.',
          fix: `Create the "${database.name}" setup once, or give the second one another name: ${database.constructor.name}.named('other-name').configure(...).`,
        },
      );
    }
    this._databases.set(database.name, database);
  }

  /**
   * Attaches every setup left without `.attach()`, in the order they were created; the host calls
   * it before it opens the connections.
   */
  private _verify(): void {
    for (const setup of [...this._pending]) {
      (setup as { attach(): unknown }).attach();
    }
  }
}

/** The wide-column connections of the process: `widecolumns.get('reports')`. */
export const widecolumns: WidecolumnPool = new WidecolumnPoolImpl();

// Back to the start in a test: testResets.$testRun() of @leyyo/core.
testResets.register('leyyo.widecolumn.widecolumns', () => {
  widecolumns.$testReset();
});
