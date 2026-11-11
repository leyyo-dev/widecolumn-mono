import {
  attachGuard,
  connections,
  DeveloperError,
  HookSet,
  sourceSettings,
  type ConfigClass,
  type ConfigRef,
  type HookTransport,
  type TransportHookOptions,
} from '@leyyo/core';
import type { WidecolumnHook } from './hooks.ts';
import { WIDECOLUMN_DEFAULT_NAME, type WidecolumnBase, type WidecolumnSettings } from './base.ts';
import { widecolumns, type WidecolumnPoolImpl } from './pool.ts';

// The pool with the methods the package uses itself.
const databasePool = widecolumns as WidecolumnPoolImpl;

/**
 * Creates a wide-column connection from where its settings come from, its name, `.native(...)` and
 * the connection's own hooks (`.hook(...)`).
 */
export type WidecolumnFactory<D extends WidecolumnBase, O extends object, C extends object, L> = (
  settings: WidecolumnSettings<O, C>,
  name: string,
  native: L | undefined,
  hooks: HookSet<WidecolumnHook> | undefined,
) => D;

/**
 * What only the packages of leyyo use of a setup (`nam.1.6`).
 * @internal
 */
export interface WidecolumnSetupLeyyo<D extends WidecolumnBase> {
  /**
   * Creates the connection without adding it to the pool, for a package that owns it: no
   * `attachGuard`, no name in `widecolumns`; the package opens and closes it.
   * @throws {DeveloperError} `leyyo.widecolumn.missing-options`, `leyyo.widecolumn.no-config`,
   * `leyyo.widecolumn.attached`.
   */
  build(): D;
}

/**
 * The setup of a wide-column connection: `.configure(...)` (required), `.native(...)` and `.hook(...)`
 * (optional), `.attach()` (optional). Each method but `.hook(...)` is called at most once; a setup
 * is attached once, and one left without `.attach()` is attached at the start. `L` is the type of
 * the library's own options.
 */
export class WidecolumnSetup<
  D extends WidecolumnBase,
  O extends object,
  C extends object = O,
  L = never,
> {
  private readonly _name: string;
  private readonly _create: WidecolumnFactory<D, O, C, L>;
  private readonly _own: ConfigClass<C> | undefined;
  private _given: { readonly value: O | ConfigRef<C> } | undefined;
  private _native: { readonly value: L } | undefined;
  private _hooks: HookSet<WidecolumnHook> | undefined;
  private _isUsed = false;
  private _isOptional = false;
  private _leyyo: WidecolumnSetupLeyyo<D> | undefined;

  /**
   * Takes the name given to `create`, how the connection is made and the driver's own config class
   * (none for a driver without one).
   */
  constructor(
    name: string | undefined,
    create: WidecolumnFactory<D, O, C, L>,
    own: ConfigClass<C> | undefined,
  ) {
    this._name = name ?? WIDECOLUMN_DEFAULT_NAME;
    this._create = create;
    this._own = own;
    attachGuard.check({
      kind: 'wide-column connection',
      name: this._name,
      owner: '@leyyo/widecolumn',
      skipCreator: true,
    });
    databasePool.track(this);
  }

  /**
   * The settings of the connection: its options (`{ contactPoints, localDataCenter, keyspace }`), or its config, read
   * at bootstrap from the environment and the config files: the FQN token (`WIDECOLUMN_CASSANDRA_CONFIG`),
   * the config class, or an arrow returning it. A connection named other than `main` reads
   * `<PREFIX>_<NAME>_*` (`WIDECOLUMN_CASSANDRA_PROFILES_KEYSPACE`).
   * @throws {DeveloperError} `leyyo.widecolumn.repeated-option`, `leyyo.widecolumn.attached`.
   */
  configure(value: O | ConfigRef<C>): this {
    this._assertOpen();
    this._assertOnce(this._given, 'configure');
    this._given = { value };
    return this;
  }

  /**
   * The library's own options, which no environment variable carries (TLS objects, credential objects,
   * timeouts of the client). Leyyo's own settings win over them; the driver says which.
   * @throws {DeveloperError} `leyyo.widecolumn.repeated-option`, `leyyo.widecolumn.attached`.
   */
  native(options: L): this {
    this._assertOpen();
    this._assertOnce(this._native, 'native');
    this._native = { value: options };
    return this;
  }

  /**
   * Makes the connection optional: the application starts without it. When it cannot open, it is
   * logged once as down and tried again in the background; its operations fail at once with
   * `WidecolumnUnavailableError` until it is back. Every connection is required otherwise.
   * @throws {DeveloperError} `leyyo.widecolumn.repeated-option`, `leyyo.widecolumn.attached`.
   */
  optional(): this {
    this._assertOpen();
    this._assertOnce(this._isOptional ? true : undefined, 'optional');
    this._isOptional = true;
    connections.markOptional('widecolumn', this._name);
    return this;
  }

  /**
   * Attaches a hook of this connection only (`docs/hooks.md` of leyyo/common-mono, section 1.1): a
   * `WidecolumnHook`, or a transport that sends its events on `widecolumn.opened` and
   * `widecolumn.closed`. The one setup method that may be called several times; each call adds a
   * hook. A connection with hooks of its own sends only to them, not to the hooks of
   * `widecolumns.hook(...)` or `sourceHooks.hook(...)`, unless one of those was attached with
   * `override: true`. Only the application attaches.
   * @throws {DeveloperError} `leyyo.widecolumn.attached`, `leyyo.core.pool.attach-in-construction`,
   * `leyyo.core.pool.attach-from-package`.
   */
  hook(value: WidecolumnHook | HookTransport, options?: TransportHookOptions): this {
    this._assertOpen();
    this._hooks ??= new HookSet<WidecolumnHook>('widecolumn', '@leyyo/widecolumn');
    this._hooks.add(value, options);
    return this;
  }

  /**
   * Creates the connection and adds it to the pool; it opens at bootstrap.
   * @throws {DeveloperError} `leyyo.core.pool.attach-in-construction`,
   * `leyyo.core.pool.attach-from-package` (`attachGuard`), `leyyo.widecolumn.missing-options` without
   * `.configure(...)`, `leyyo.widecolumn.no-config`, `leyyo.widecolumn.attached`,
   * `leyyo.widecolumn.duplicate-name` and the checks of the connection.
   */
  attach(): D {
    this._assertOpen();
    attachGuard.check({
      kind: 'wide-column connection',
      name: this._name,
      owner: '@leyyo/widecolumn',
    });
    const database = this._build();
    databasePool.add(this, database);
    return database;
  }

  /**
   * The view of the setup for the packages of leyyo.
   * @internal
   */
  get $leyyo(): WidecolumnSetupLeyyo<D> {
    this._leyyo ??= {
      build: () => {
        this._assertOpen();
        const database = this._build();
        databasePool.untrack(this);
        return database;
      },
    };
    return this._leyyo;
  }

  /** Creates the connection from what the setup was given. */
  private _build(): D {
    if (this._given === undefined) {
      throw new DeveloperError(
        'leyyo.widecolumn.missing-options',
        'A wide-column setup needs .configure(...) before .attach()',
        {
          name: this._name,
          method: 'configure',
          hint: 'A connection is built from its settings: the options themselves or the config section read at bootstrap.',
          fix: `Configure the "${this._name}" setup before it is attached: .configure({ projectId, instanceId, ... }) or .configure(WIDECOLUMN_BIGTABLE_CONFIG) (the FQN of the driver's config).\nOr start with the static form: WidecolumnBigtable.named('${this._name}').configure(...).`,
        },
      );
    }
    this._isUsed = true;
    const settings = sourceSettings.of(
      this._given.value,
      this._own,
      { area: 'widecolumn', name: this._name },
      WIDECOLUMN_DEFAULT_NAME,
    );
    return this._create(settings, this._name, this._native?.value, this._hooks);
  }

  private _assertOnce(value: unknown, method: string): void {
    if (value !== undefined) {
      throw new DeveloperError(
        'leyyo.widecolumn.repeated-option',
        `.${method}() can be called once on a wide-column setup`,
        {
          method,
          hint:
            method === 'configure'
              ? 'A setup has one source of settings, options or a config; a second .configure(...) would silently replace the first.'
              : method === 'optional'
                ? 'A connection is optional or required; saying .optional() twice means nothing more.'
                : "The library's own options are given at once; a second .native(...) would silently replace the first.",
          fix:
            method === 'configure'
              ? `Call .configure(...) once on the "${this._name}" setup with the options or the config, e.g. .configure(WIDECOLUMN_BIGTABLE_CONFIG); for a second connection create another setup with another name.`
              : method === 'optional'
                ? `Call .optional() once on the "${this._name}" setup.`
                : `Merge the options into one .native({ ... }) call on the "${this._name}" setup.`,
        },
      );
    }
  }

  private _assertOpen(): void {
    if (this._isUsed) {
      throw new DeveloperError(
        'leyyo.widecolumn.attached',
        'This wide-column setup is already attached; create a new one',
        {
          hint: 'A setup builds its connection once, at .attach() or at bootstrap; changing it afterwards would not reach the connection.',
          fix: `Call .configure(...), .native(...) and .hook(...) before .attach() on the "${this._name}" setup; for another connection create a new setup, e.g. WidecolumnBigtable.named('other-name').configure(...).`,
        },
      );
    }
  }
}
