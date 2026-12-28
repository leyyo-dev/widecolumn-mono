import {
  BaseError,
  config,
  type ConnectionDirection,
  connections,
  DeveloperError,
  logger,
  sourceSettings,
  type HookSet,
  type SourceSettings,
  sourceHookTool,
} from '@leyyo/core';
import { WidecolumnConfig } from './config/widecolumn.config.ts';
import { WidecolumnAuthenticationError } from './errors/widecolumn-authentication.error.ts';
import { WidecolumnDatabaseError } from './errors/widecolumn-database.error.ts';
import { WidecolumnQueryError } from './errors/widecolumn-query.error.ts';
import { WidecolumnQuotaError } from './errors/widecolumn-quota.error.ts';
import { WidecolumnTimeoutError } from './errors/widecolumn-timeout.error.ts';
import { WidecolumnUnavailableError } from './errors/widecolumn-unavailable.error.ts';
import { widecolumnHooks, type WidecolumnHook } from './hooks.ts';
import { widecolumnMetrics, type WidecolumnOperation } from './metrics.ts';
import type { WidecolumnConnectionScope } from './widecolumn-connection-scope.ts';
import { widecolumnCounter } from './widecolumn-counter.ts';
import { FQN } from './leyyo/namespace.ts';

const log = logger.named(FQN.of('WidecolumnBase'));

/** One of the error classes of the package; a driver maps the errors of its library to them. */
export type WidecolumnErrorClass =
  | typeof WidecolumnUnavailableError
  | typeof WidecolumnAuthenticationError
  | typeof WidecolumnTimeoutError
  | typeof WidecolumnQuotaError
  | typeof WidecolumnQueryError
  | typeof WidecolumnDatabaseError;

/** A value written to a cell: a text (stored as UTF-8) or bytes. */
export type WidecolumnValue = string | Uint8Array;

/** The cells of one row to write: family, qualifier, value (`{ profile: { name: 'Ada' } }`). */
export type WidecolumnCells = Readonly<Record<string, Readonly<Record<string, WidecolumnValue>>>>;

/** A row that was read: its key and its cells by family and qualifier. */
export interface WidecolumnRow<V extends WidecolumnValue = string> {
  /** The row key. */
  readonly key: string;
  /** The cells by family and qualifier; only the families that have a cell are present. */
  readonly cells: Record<string, Record<string, V>>;
}

/** How the values of the cells come back: decoded as UTF-8 text (the default) or as bytes. */
export type WidecolumnDecode = 'text' | 'bytes';

/** The options of `find`. */
export interface WidecolumnReadOptions {
  /**
   * The cells to read, each a family (`profile`) or a column (`profile:name`); every cell when
   * missing.
   */
  readonly columns?: readonly string[];
  /** How the values come back; `text` by default. */
  readonly as?: WidecolumnDecode;
}

/** The options of `scan`: the rows of a prefix or of a range of keys, in key order. */
export interface WidecolumnScanOptions extends WidecolumnReadOptions {
  /** The rows whose key starts with it; not together with `start` or `end`. */
  readonly prefix?: string;
  /** The first key, inclusive; from the first row when missing. */
  readonly start?: string;
  /** The last key, exclusive; to the last row when missing. */
  readonly end?: string;
  /**
   * The rows after this key, exclusive: the key of the last row of the page before, to read
   * page by page; with `prefix` or `end`, not with `start`.
   */
  readonly after?: string;
  /** How many rows at most; 100 by default. For `stream`, the rows of one page. */
  readonly limit?: number;
}

/**
 * A column family of `createTable` with what it keeps: `{ name: 'events', maxVersions: 3,
 * ttlSeconds: 86_400 }`. A plain name keeps one version and has no time to live.
 */
export interface WidecolumnFamily {
  /** The name of the family; no `:`. */
  readonly name: string;
  /**
   * How many versions of a cell the family keeps, the newest ones; 1 when missing. More than 1
   * only where `hasVersions` is `true`, else `leyyo.widecolumn.no-versions`.
   */
  readonly maxVersions?: number | undefined;
  /**
   * The time to live of the family's cells in whole seconds, counted from the timestamp of each
   * cell; no limit when missing, never `0`. Only where `hasFamilyTtl` is `true`, else
   * `leyyo.widecolumn.no-family-ttl`.
   */
  readonly ttlSeconds?: number | undefined;
}

/** A family of `createTable` as a driver gets it: checked, with the defaults filled in. */
export interface WidecolumnRawFamily {
  readonly name: string;
  /** How many versions the family keeps; at least 1. */
  readonly maxVersions: number;
  /** The time to live of its cells in seconds; missing for none. */
  readonly ttlSeconds?: number;
}

/** The options of `put` and `putMany`: when the cells were written and how long they live. */
export interface WidecolumnWriteOptions {
  /**
   * The timestamp of the cells written, in milliseconds since the epoch (a whole number from 1);
   * the time of the write when missing. The newest timestamp is the value a read gives, so a
   * write with an older one than the cell holds never becomes its value. Only where
   * `hasTimestamps` is `true`, else `leyyo.widecolumn.no-timestamps`.
   */
  readonly timestampMs?: number | undefined;
  /**
   * The time to live of the cells written, in whole seconds from the moment of the write; never
   * `0`. Only where `hasCellTtl` is `true`, else `leyyo.widecolumn.no-cell-ttl`.
   */
  readonly ttlSeconds?: number | undefined;
}

/** The options of a write as a driver gets them: checked; a field is missing when not given. */
export interface WidecolumnRawWrite {
  readonly timestampMs?: number;
  readonly ttlSeconds?: number;
}

/** One version of a cell: its value and the timestamp it was written with. */
export interface WidecolumnCellVersion<V extends WidecolumnValue = string> {
  readonly value: V;
  /** Milliseconds since the epoch. */
  readonly timestampMs: number;
}

/** A row read with `findVersions`: the versions of each cell, the newest first. */
export interface WidecolumnVersionedRow<V extends WidecolumnValue = string> {
  /** The row key. */
  readonly key: string;
  /** The versions by family and qualifier; only the cells that have one are present. */
  readonly cells: Record<string, Record<string, WidecolumnCellVersion<V>[]>>;
}

/** A versioned row as drivers give it: the values as bytes. */
export type WidecolumnRawVersionedRow = WidecolumnVersionedRow<Uint8Array>;

/** The options of `findVersions`. */
export interface WidecolumnVersionsOptions extends WidecolumnReadOptions {
  /**
   * How many versions of each cell at most, the newest ones; every version the family keeps when
   * missing.
   */
  readonly maxVersions?: number | undefined;
}

/** The longest time to live of a family or a cell: 20 years, the most Cassandra takes. */
export const MAX_TTL_SECONDS = 630_720_000;

/** The latest timestamp of a write: its microseconds are still a safe integer. */
export const MAX_TIMESTAMP_MS = Math.floor(Number.MAX_SAFE_INTEGER / 1000);

/** A family, or one column of it, that a read or a delete is limited to. */
export interface WidecolumnColumn {
  /** The column family. */
  readonly family: string;
  /** The qualifier; the whole family when missing. */
  readonly qualifier?: string;
}

/** The range of a scan as a driver gets it: checked, with the defaults filled in. */
export interface WidecolumnRange {
  /** The prefix of the keys, when the scan has one; then `start` and `end` are missing. */
  readonly prefix?: string;
  /** The first key, inclusive. */
  readonly start?: string;
  /** The last key, exclusive. */
  readonly end?: string;
  /** The rows after this key, exclusive; never together with `start`, may be with `prefix`. */
  readonly after?: string;
  /** How many rows at most. */
  readonly limit: number;
  /** The cells to read; every cell when empty. */
  readonly columns: readonly WidecolumnColumn[];
}

/**
 * A condition on one cell of a row, for `putIf` and `deleteIf`: the value the cell holds now, or
 * `undefined` when it must be missing.
 */
export interface WidecolumnCheck {
  /** The cell: `family:qualifier`. */
  readonly column: string;
  /** The value the cell must hold; `undefined` when the cell must be missing. */
  readonly value: WidecolumnValue | undefined;
}

/** A condition of `putIf` and `deleteIf` as a driver gets it. */
export interface WidecolumnRawCheck {
  readonly family: string;
  readonly qualifier: string;
  /** The bytes the cell must hold; `undefined` when it must be missing. */
  readonly value: Uint8Array | undefined;
}

/** A row as drivers give it: the values as bytes. */
export type WidecolumnRawRow = WidecolumnRow<Uint8Array>;

/** The cells of one row as drivers get them: the values as bytes. */
export type WidecolumnRawCells = ReadonlyMap<string, ReadonlyMap<string, Uint8Array>>;

/** The name of a wide-column connection created without one. */
export const WIDECOLUMN_DEFAULT_NAME = 'main';

/**
 * The default limits of a wide-column connection. They are ceilings that only stop a caller from
 * waiting forever or reading without end; they are far above what normal work takes. Each one is
 * a field of the driver's options and config (`timeoutMs`, `maxScanRows`), and `0` turns it off.
 */
export const WIDECOLUMN_LIMIT_DEFAULTS: Readonly<{
  /** How long one operation may take (`timeoutMs`): 5 minutes. */
  timeoutMs: number;
  /** The most rows one scan reads (`maxScanRows`): 100 000; a larger `limit` is lowered to it. */
  maxScanRows: number;
}> = {
  timeoutMs: 300_000,
  maxScanRows: 100_000,
};

/** The options every driver shares; a driver's options extend them. */
export interface WidecolumnOptions {
  /**
   * How long one operation may take; the driver stops waiting after that.
   * `WIDECOLUMN_LIMIT_DEFAULTS.timeoutMs` (5 minutes) when missing, no limit with `0`.
   */
  readonly timeoutMs?: number | undefined;
  /**
   * The most rows one scan reads; a larger `limit` is lowered to it, with a warning logged once per
   * connection. `WIDECOLUMN_LIMIT_DEFAULTS.maxScanRows` (100 000) when missing, no limit with `0`.
   */
  readonly maxScanRows?: number | undefined;
  /**
   * Whether the connection opens at start. Off by default (on for the memory database): the
   * connection opens on its first call, so the driver loads its library and connects only then,
   * and a wrong secret shows there. Its config is still read and checked at start.
   * `WIDECOLUMN_EAGER` wins over it.
   */
  readonly eager?: boolean | undefined;
  /**
   * How long the client of the connection lives: `process` (default), one client for the process;
   * `request`, one client per request, only on a driver that runs per request
   * (`connectionScopes`), else a developer error (`leyyo.widecolumn.unsupported-scope`). Given in
   * code only: no driver config reads it, as it follows the runtime, not the deployment.
   * It never opens at start: with `eager: true` or `WIDECOLUMN_EAGER=true` the request scope is a
   * developer error (`leyyo.widecolumn.eager-request`).
   */
  readonly connectionScope?: WidecolumnConnectionScope | undefined;
}

/**
 * Where a connection takes its settings from, given by its setup: the options themselves, or the
 * config section to read them from at bootstrap (`SourceSettings` of `@leyyo/core`).
 */
export type WidecolumnSettings<O extends object, C extends object> = SourceSettings<O, C>;

/**
 * What only the packages of leyyo use of a connection (`nam.1.6`).
 * @internal
 */
export interface WidecolumnBaseLeyyo<O> {
  /** The options of the connection, read from its config on the first call (after the load). */
  options(): O;
  /** What `.native(...)` gave the driver; `undefined` without it. */
  readonly library: unknown;
  /**
   * Whether the connection opens at start: `WIDECOLUMN_EAGER`, else its own `eager`, else the
   * `defaultEager` of its class. Reads its options (after the config load).
   */
  isEager(): boolean;
}

/** The longest time `setTimeout` waits (about 24.8 days); a longer one fires at once. */
const MAX_TIMER_MS = 2_147_483_647;

/** The rows of a scan when no limit is given. */
const DEFAULT_LIMIT = 100;

const NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/** The scopes of a driver that opens one client for the process. */
const PROCESS_SCOPE: readonly WidecolumnConnectionScope[] = Object.freeze(['process']);

/** The error classes of the package; an error of them is never mapped again. */
const OWN_ERRORS: readonly WidecolumnErrorClass[] = [
  WidecolumnUnavailableError,
  WidecolumnAuthenticationError,
  WidecolumnTimeoutError,
  WidecolumnQuotaError,
  WidecolumnQueryError,
  WidecolumnDatabaseError,
];

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * A named connection to a wide-column database: tables of rows sorted by key, each row with cells
 * in column families. Drivers extend it; the lifecycle opens it at bootstrap and closes it at
 * shutdown.
 */
/** A row of `putMany`: its key and the cells to write. */
export interface WidecolumnPutRow {
  readonly key: string;
  readonly cells: WidecolumnCells;
}

/** The most rows one `putMany` writes. */
export const MAX_PUT_MANY_ROWS = 1000;

/** The most keys one `findMany` reads. */
export const MAX_FIND_MANY_KEYS = 1000;

/** How often `increment` reads and writes a counter again while other writers win. */
export const MAX_INCREMENT_ATTEMPTS = 50;

/**
 *
 */
export abstract class WidecolumnBase<
  N = unknown,
  O extends WidecolumnOptions = WidecolumnOptions,
  C extends object = O,
> {
  /**
   * The setup of the connection `main`, configured: `{Driver}.configure({ ... })`. The steps after
   * it (`.native(...)`, `.hook(...)`) chain; `.attach()` is optional: it builds the connection there
   * and returns it, else the connection is built when the application starts.
   */
  static configure<S extends { configure(value: never): S }>(
    this: { create(name?: string): S },
    value: Parameters<S['configure']>[0],
  ): S {
    return this.create().configure(value);
  }

  /** The setup of a connection with a name, configured next: `{Driver}.named('reports').configure({ ... })`. */
  static named<S extends { configure(value: never): S }>(
    this: { create(name?: string): S },
    name: string,
  ): Pick<S, 'configure'> {
    const setup = this.create(name);
    return { configure: (value) => setup.configure(value) };
  }

  /**
   * What the driver does with its server: `outbound` for every wide-column driver (it only makes
   * calls; nothing listens on it). Read by `WidecolumnHost` to decide when the connection opens
   * (`connections.start` of `@leyyo/core`); a driver that listens overrides it.
   */
  static direction: ConnectionDirection = 'outbound';

  /**
   * Whether a connection of the driver opens at start when neither its own `eager` (option or
   * key) nor `WIDECOLUMN_EAGER` says: off, so it opens on its first call. The memory database says
   * `true`: it loads no library and opens nothing real, so its `native` reads right after the
   * start; `eager: false` still makes it open on its first call.
   */
  static defaultEager = false;

  /** The name of the connection, unique among the wide-column connections of the process. */
  readonly name: string;
  /** The driver, e.g. `cassandra`. */
  readonly tech: string;
  private readonly _widecolumnSettings: WidecolumnSettings<O, C>;
  private readonly _widecolumnLibrary: unknown;
  private readonly _widecolumnHooks: HookSet<WidecolumnHook> | undefined;
  private _widecolumnResolved: O | undefined;
  private _widecolumnLeyyo: WidecolumnBaseLeyyo<O> | undefined;
  private _native: N | undefined;
  private _connecting: Promise<void> | undefined;
  private _widecolumnOpenedAt = 0;

  /**
   * Takes the driver, the name, where the settings come from, what `.native(...)` gave and the
   * connection's own hooks (`.hook(...)` of its setup).
   * Options given in code are checked here; a config when it is read.
   * @throws {DeveloperError} `leyyo.widecolumn.invalid-name`, `leyyo.widecolumn.unsupported-scope`,
   * `leyyo.widecolumn.eager-request`.
   */
  protected constructor(
    tech: string,
    name: string | undefined,
    settings: WidecolumnSettings<O, C>,
    library?: unknown,
    hooks?: HookSet<WidecolumnHook>,
  ) {
    const given = name ?? WIDECOLUMN_DEFAULT_NAME;
    if (!NAME.test(given)) {
      throw new DeveloperError(
        'leyyo.widecolumn.invalid-name',
        'A wide-column connection name is kebab-case',
        {
          name: given,
          hint: 'Connection names are lookup keys, config prefixes (WIDECOLUMN_{DRIVER}_{NAME}_*), health check names and metric labels; kebab-case keeps one form.',
          fix: `Give the setup a kebab-case name: ${new.target.name}.named('user-profiles').configure(...), or ${new.target.name}.configure(...) for main.`,
        },
      );
    }
    this.tech = tech;
    this.name = given;
    this._widecolumnSettings = settings;
    this._widecolumnLibrary = library;
    this._widecolumnHooks = hooks;
    if ('options' in settings) {
      this._checkScope(settings.options);
    }
  }

  /**
   * The view of the connection for the packages of leyyo.
   * @internal
   */
  get $leyyo(): WidecolumnBaseLeyyo<O> {
    this._widecolumnLeyyo ??= {
      options: () => this.resolved(),
      library: this._widecolumnLibrary,
      isEager: () =>
        !this._isPerRequest(this._areaSettings()?.eager) &&
        (this._areaSettings()?.eager ??
          (this.resolved().eager ??
            (this.constructor as { defaultEager?: boolean }).defaultEager) === true),
    };
    return this._widecolumnLeyyo;
  }

  /** What the driver does with its server: the `static direction` of its class. */
  get direction(): ConnectionDirection {
    return (this.constructor as { direction?: ConnectionDirection }).direction ?? 'outbound';
  }

  /** `WIDECOLUMN_EAGER`, once the config is loaded. */
  private _areaSettings(): WidecolumnConfig | undefined {
    return config.isLoaded ? config.get(WidecolumnConfig) : undefined;
  }

  /**
   * The options, resolved once: those given in code, or the values of the config, read after the
   * config is loaded. Drivers read them when they open, never in their constructor.
   * @throws {ConfigLoadError}, {DeveloperError} `leyyo.core.config.wrong-config`,
   * `leyyo.widecolumn.invalid-option`, `leyyo.widecolumn.unsupported-scope`,
   * `leyyo.widecolumn.eager-request`.
   */
  protected resolved(): O {
    if (this._widecolumnResolved === undefined) {
      const read = sourceSettings.read(this._widecolumnSettings, {
        area: 'widecolumn',
        name: this.name,
      });
      const options = 'options' in read ? read.options : this.toOptions(read.config);
      this.checkLimitOption('timeoutMs', options.timeoutMs, MAX_TIMER_MS);
      this.checkLimitOption('maxScanRows', options.maxScanRows);
      if (!('options' in read)) {
        // Options in code were checked at attach; a driver may turn the config's values.
        this._checkScope(options);
      }
      this._widecolumnResolved = options;
    }
    return this._widecolumnResolved;
  }

  /**
   * Refuses a `connectionScope` the driver does not run, and `eager: true` with the request scope.
   * @throws {DeveloperError} `leyyo.widecolumn.unsupported-scope`, `leyyo.widecolumn.eager-request`.
   */
  private _checkScope(options: O): void {
    const scope = this._scopeOf(options);
    if (this.connectionScopes.includes(scope)) {
      if (scope === 'request' && options.eager === true) {
        this._refuseEagerRequest('eager: true');
      }
      return;
    }
    const driver = this.constructor.name;
    throw new DeveloperError(
      'leyyo.widecolumn.unsupported-scope',
      `${driver} (${this.name}) does not run with the connection scope ${scope}`,
      {
        connection: this.name,
        driver: this.tech,
        scope,
        scopes: [...this.connectionScopes],
        hint: 'A client per request is for runtimes that forbid reusing a socket across requests (Cloudflare Workers); the drivers of Node.js open one client for the process.',
        fix: `Leave connectionScope out of the options of ${driver} (process), or use a driver that runs per request.`,
      },
    );
  }

  /** The `connectionScope` of the options; `process` without it. */
  private _scopeOf(options: O): WidecolumnConnectionScope {
    return options.connectionScope ?? 'process';
  }

  /**
   * Whether the connection has the request scope, so nothing opens it at start: its client opens
   * per request.
   * @throws {DeveloperError} `leyyo.widecolumn.eager-request` when `WIDECOLUMN_EAGER` (`area`)
   * turns it on.
   */
  private _isPerRequest(area: boolean | undefined): boolean {
    if (this._scopeOf(this.resolved()) !== 'request') {
      return false;
    }
    if (area === true) {
      this._refuseEagerRequest('WIDECOLUMN_EAGER=true');
    }
    return true;
  }

  /**
   * Refuses to open a connection with the request scope at start.
   * @throws {DeveloperError} `leyyo.widecolumn.eager-request`.
   */
  private _refuseEagerRequest(given: string): never {
    const driver = this.constructor.name;
    throw new DeveloperError(
      'leyyo.widecolumn.eager-request',
      `${driver} (${this.name}) opens a client per request and cannot open at start (${given})`,
      {
        connection: this.name,
        driver: this.tech,
        given,
        hint: 'With connectionScope request the client opens for each request and closes after it; at start there is no request, so the connection cannot be eager.',
        fix: `Leave eager out of the options of the "${this.name}" connection (or set it false) and unset WIDECOLUMN_EAGER and WIDECOLUMN_<DRIVER>_EAGER, or use connectionScope process.`,
      },
    );
  }

  /**
   * Checks a limit of the options: missing, or a whole number from `0` (no limit) to `max`
   * (`Number.MAX_SAFE_INTEGER` by default; a time is at most 2147483647 ms, the longest timer of
   * Node, since a longer one fires at once). A driver checks its own limits with it when it opens.
   * @throws {DeveloperError} `leyyo.widecolumn.invalid-option`.
   */
  protected checkLimitOption(
    field: string,
    value: number | undefined,
    max: number = Number.MAX_SAFE_INTEGER,
  ): void {
    if (value === undefined || (Number.isSafeInteger(value) && value >= 0 && value <= max)) {
      return;
    }
    throw new DeveloperError(
      'leyyo.widecolumn.invalid-option',
      'A limit of a wide-column connection is a whole number from 0 to its maximum',
      {
        connection: this.name,
        driver: this.tech,
        field,
        value,
        max,
        hint: 'A limit is a whole number; 0 turns it off. A negative, a fraction, NaN or Infinity cannot be honoured, and a time above 2147483647 ms would fire at once in Node.',
        fix: `Give ${field} a whole number from 0 to ${String(max)} in the options or the config, or leave it out for the default.`,
      },
    );
  }

  /**
   * The options of a config: the config itself by default, since the config class implements the
   * options interface (`C` = `O`). A driver whose config differs (`dsr.3.5`) turns it here.
   */
  protected toOptions(values: C): O {
    return values as unknown as O;
  }

  /**
   * Warns once for each of `keys` that `.native(...)` sets too: the options win over it
   * (`dsr.4.3`).
   */
  protected warnOverridden(library: object, keys: readonly string[]): void {
    for (const key of keys) {
      if ((library as Record<string, unknown>)[key] !== undefined) {
        log.warn(`${key} of .native(...) is overridden by the options`, {
          database: this.name,
          driver: this.tech,
        });
      }
    }
  }

  /**
   * How long one operation may take, from the options: `WIDECOLUMN_LIMIT_DEFAULTS.timeoutMs`
   * when missing, `undefined` (no limit) when `0`.
   */
  protected get timeoutMs(): number | undefined {
    const given = this.resolved().timeoutMs ?? WIDECOLUMN_LIMIT_DEFAULTS.timeoutMs;
    return given > 0 ? given : undefined;
  }

  /** Whether the lowering of a scan limit to `maxScanRows` was logged; it is logged once. */
  private _scanCapWarned = false;

  /** The highest `limit` of a scan, from the options; `undefined` (no limit) when `0`. */
  private get _maxScanRows(): number | undefined {
    const given = this.resolved().maxScanRows ?? WIDECOLUMN_LIMIT_DEFAULTS.maxScanRows;
    return given > 0 ? given : undefined;
  }

  /**
   * Whether `scan` reads rows in key order; a driver whose database spreads rows by a hash of
   * the key (Cassandra) sets `false`, and the base refuses `scan`.
   */
  readonly hasScan: boolean = true;

  /**
   * Whether a write takes a timestamp (`timestampMs` of `put`) and `findVersions` reads it back.
   * `false` by default; the base refuses both then (`leyyo.widecolumn.no-timestamps`).
   */
  readonly hasTimestamps: boolean = false;

  /**
   * Whether a family keeps more than one version of a cell (`maxVersions` of `createTable`).
   * `false` by default; the base refuses a family of more versions then
   * (`leyyo.widecolumn.no-versions`).
   */
  readonly hasVersions: boolean = false;

  /**
   * Whether a write gives its cells a time to live (`ttlSeconds` of `put`). `false` by default;
   * the base refuses it then (`leyyo.widecolumn.no-cell-ttl`).
   */
  readonly hasCellTtl: boolean = false;

  /**
   * Whether a family gives its cells a time to live (`ttlSeconds` of `createTable`). `false` by
   * default; the base refuses it then (`leyyo.widecolumn.no-family-ttl`).
   */
  readonly hasFamilyTtl: boolean = false;

  /**
   * The client of the driver's library, for what Leyyo does not offer. With `connectionScope`
   * `process` it is one object for the process; with `request` it may be the client of the
   * current request only: read it where it is used, never keep it in a field or across requests
   * (Workers refuse a socket of another request).
   * @throws {DeveloperError} `leyyo.widecolumn.not-open` while the connection is not open: before
   * its first call (or the start, for an eager one) and after its close.
   */
  get native(): N {
    if (this._native === undefined) {
      throw new DeveloperError(
        'leyyo.widecolumn.not-open',
        'The native client exists once the connection is open',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'A connection opens at bootstrap when it is eager (the memory database by default), else on its first call (find, put, scan, ...); it closes at shutdown. Before it opens and after it closes, there is no native client.',
          fix: `Read native after a call of the connection, or await connection.connect() first: widecolumns.get(${this.constructor.name}, '${this.name}').native.\nOr open it at bootstrap: .configure({ ..., eager: true }), WIDECOLUMN_{DRIVER}_EAGER=true or WIDECOLUMN_EAGER=true.`,
        },
      );
    }
    return this._native;
  }

  /**
   * How long the client of the connection lives: `process` (default), one client opened once and
   * shared by every call until shutdown, so `native` is the same object for every call; `request`,
   * one client per request (an edge driver), so `native` belongs to the request that reads it and
   * is never kept beyond it. Read from the options, so after the config is loaded for a config
   * source.
   */
  get connectionScope(): WidecolumnConnectionScope {
    return this._scopeOf(this.resolved());
  }

  /**
   * The connection scopes the driver runs: `process` only; a driver that opens a client per
   * request adds `request`. Asked while the connection is built, so a getter, never a field.
   */
  protected get connectionScopes(): readonly WidecolumnConnectionScope[] {
    return PROCESS_SCOPE;
  }

  /** Whether the connection is open. */
  get isConnected(): boolean {
    return this._native !== undefined;
  }

  /**
   * Opens the connection: `WidecolumnHost` calls it at bootstrap for an eager connection, else its
   * first call does (`connections` of `@leyyo/core`), after the config is loaded. Does
   * nothing when it is open. Once open, the hooks are told (`opened`): the connection's own
   * (`.hook(...)` of its setup) when it has any, else those of the pool's `hook(...)` and of
   * `sourceHooks`; a hook attached with `override` takes it in any case.
   * A second call while one is in flight waits for that one, so only one client is ever opened.
   * @throws {WidecolumnUnavailableError} and the other error classes, mapped from the library's error.
   * @param signal aborts the open (the deadline of a shared first open, `CONNECTIONS_OPEN_TIMEOUT_MS`
   * of `@leyyo/core`): it fails at once, so the next call opens again, and a client that opens
   * anyway is closed.
   */
  async connect(signal?: AbortSignal): Promise<void> {
    if (this._native !== undefined) {
      return;
    }
    if (this._connecting !== undefined) {
      return this._connecting;
    }
    // A missing or wrong config is the config's error, never one of the database.
    this.resolved();
    const connecting = this._open(signal);
    this._connecting = connecting;
    try {
      await connecting;
    } finally {
      if (this._connecting === connecting) {
        this._connecting = undefined;
      }
    }
  }

  /**
   * Opens the client, or fails as soon as `signal` aborts; a client that still opens after that is
   * closed when it arrives.
   */
  private async _openWithin(signal: AbortSignal | undefined): Promise<N> {
    if (signal === undefined) {
      return this.open();
    }
    const params = { connection: this.name, driver: this.tech, op: 'connect', reason: 'aborted' };
    if (signal.aborted) {
      throw new WidecolumnUnavailableError(params);
    }
    const aborted = Promise.withResolvers<never>();
    const state = { isAborted: false };
    const onAbort = (): void => {
      state.isAborted = true;
      aborted.reject(new WidecolumnUnavailableError(params));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    const opening = (async () => this.open())();
    try {
      return await Promise.race([opening, aborted.promise]);
    } catch (e) {
      if (state.isAborted) {
        // An open that fails late opened nothing; a client that fails to close is logged.
        void opening.then(
          (late) =>
            Promise.resolve()
              .then(() => this.shut(late))
              .catch((f: unknown) => {
                log.warn('a client that opened after its open was aborted failed to close', f, {
                  connection: this.name,
                  driver: this.tech,
                });
              }),
          () => undefined,
        );
      }
      throw e;
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  /** Opens the client, then tells the hooks; `connect` keeps it in flight. */
  private async _open(signal: AbortSignal | undefined): Promise<void> {
    await this.measure('connect', async () => {
      try {
        this._native = await this._openWithin(signal);
      } catch (e) {
        throw this.mapError(e, 'connect');
      }
    });
    this._widecolumnOpenedAt = Date.now();
    sourceHookTool.opened(widecolumnHooks, {
      area: 'widecolumn',
      tech: this.tech,
      name: this.name,
      driver: this,
      settings: this._widecolumnSettings,
      options: this.resolved(),
      library: this._widecolumnLibrary,
      own: this._widecolumnHooks,
    });
  }

  /**
   * Closes the connection; the lifecycle calls it at shutdown. Does nothing when it is closed. The
   * hooks are told (`closed`), also when the library fails to close it. An open still in flight is
   * waited for and its client closed, so none is left behind.
   * @throws {WidecolumnDatabaseError} and the other error classes, mapped from the library's error.
   */
  async close(): Promise<void> {
    if (this._connecting !== undefined) {
      // Its failure belongs to the caller of `connect`; there is nothing to close then.
      await this._connecting.catch(() => undefined);
    }
    const native = this._native;
    if (native === undefined) {
      return;
    }
    this._native = undefined;
    try {
      await this.shut(native);
    } catch (e) {
      throw this.mapError(e, 'close');
    } finally {
      sourceHookTool.closed(widecolumnHooks, {
        area: 'widecolumn',
        tech: this.tech,
        name: this.name,
        openedAt: this._widecolumnOpenedAt,
        own: this._widecolumnHooks,
      });
    }
  }

  /**
   * Creates a table with its column families, each a name or a `WidecolumnFamily` with the
   * versions it keeps and the time to live of its cells; a table that exists stays as it is, with
   * the families, versions and time to live it has.
   * @throws {DeveloperError} `leyyo.widecolumn.invalid-table`, `leyyo.widecolumn.invalid-family`,
   * `leyyo.widecolumn.invalid-versions`, `leyyo.widecolumn.invalid-ttl`,
   * `leyyo.widecolumn.no-versions`, `leyyo.widecolumn.no-family-ttl`.
   * @throws {WidecolumnUnavailableError} when the connection is not open, and the other error
   * classes, mapped from the library's error.
   */
  createTable(table: string, families: readonly (string | WidecolumnFamily)[]): Promise<void> {
    return this.measure('create-table', () => this._makeTable(table, families));
  }

  /**
   * Drops a table with all its rows; nothing for a table that does not exist.
   * @throws {WidecolumnUnavailableError} when the connection is not open, and the other error
   * classes, mapped from the library's error.
   */
  dropTable(table: string): Promise<void> {
    return this.measure('drop-table', () => this._removeTable(table));
  }

  /** Creates a table: the work of `createTable`. */
  private async _makeTable(
    table: string,
    families: readonly (string | WidecolumnFamily)[],
  ): Promise<void> {
    this._checkTable(table);
    if (families.length === 0) {
      throw new DeveloperError(
        'leyyo.widecolumn.invalid-family',
        'A wide-column table needs at least one column family',
        {
          connection: this.name,
          driver: this.tech,
          table,
          hint: 'Every cell lives in a column family (family:qualifier); a table without families could hold no cell.',
          fix: `Name the families the table's cells use: createTable('${table}', ['profile', 'settings']).`,
        },
      );
    }
    const raw = this._rawFamiliesOf(families);
    const native = this.getOpenNative('createTable');
    try {
      await this.makeTable(native, table, raw);
    } catch (e) {
      throw this.mapError(e, 'createTable');
    }
  }

  /** Drops a table: the work of `dropTable`. */
  private async _removeTable(table: string): Promise<void> {
    this._checkTable(table);
    const native = this.getOpenNative('dropTable');
    try {
      await this.removeTable(native, table);
    } catch (e) {
      throw this.mapError(e, 'dropTable');
    }
  }

  /**
   * The families of `createTable`, checked, each name once.
   * @throws {DeveloperError} `leyyo.widecolumn.invalid-family`,
   * `leyyo.widecolumn.invalid-versions`, `leyyo.widecolumn.invalid-ttl`,
   * `leyyo.widecolumn.no-versions`, `leyyo.widecolumn.no-family-ttl`.
   */
  private _rawFamiliesOf(families: readonly (string | WidecolumnFamily)[]): WidecolumnRawFamily[] {
    const raw = new Map<string, WidecolumnRawFamily>();
    for (const given of families) {
      const family = typeof given === 'string' ? { name: given } : given;
      this._checkFamily(family.name);
      const maxVersions = family.maxVersions ?? 1;
      this._checkVersions(maxVersions);
      const { ttlSeconds } = family;
      this._checkTtl(ttlSeconds);
      if (maxVersions > 1 && !this.hasVersions) {
        throw this._unsupported(
          'no-versions',
          'keeps one version of a cell',
          `Leave maxVersions out of the family "${family.name}" (one version), or keep the table on a driver with versions (Bigtable, HBase).`,
        );
      }
      if (ttlSeconds !== undefined && !this.hasFamilyTtl) {
        throw this._unsupported(
          'no-family-ttl',
          'has no time to live per family',
          this.hasCellTtl
            ? `Leave ttlSeconds out of the family "${family.name}" and give it to each write: put(table, key, cells, { ttlSeconds: ${String(ttlSeconds)} }).`
            : `Leave ttlSeconds out of the family "${family.name}" and delete the old rows yourself, or keep the table on a driver with a time to live (Bigtable, HBase, Cassandra).`,
        );
      }
      const next: WidecolumnRawFamily =
        ttlSeconds === undefined
          ? { name: family.name, maxVersions }
          : { name: family.name, maxVersions, ttlSeconds };
      const before = raw.get(next.name);
      if (
        before !== undefined &&
        (before.maxVersions !== next.maxVersions || before.ttlSeconds !== next.ttlSeconds)
      ) {
        throw new DeveloperError(
          'leyyo.widecolumn.invalid-family',
          `The family ${next.name} is given twice with different settings`,
          {
            connection: this.name,
            driver: this.tech,
            family: next.name,
            hint: 'A family has one number of versions and one time to live; two entries of one name that differ have no defined winner.',
            fix: `Name the family "${next.name}" once in createTable(...).`,
          },
        );
      }
      raw.set(next.name, next);
    }
    return [...raw.values()];
  }

  /**
   * The options of a write, checked.
   * @throws {DeveloperError} `leyyo.widecolumn.invalid-timestamp`, `leyyo.widecolumn.invalid-ttl`,
   * `leyyo.widecolumn.no-timestamps`, `leyyo.widecolumn.no-cell-ttl`.
   */
  private _writeOf(options: WidecolumnWriteOptions | undefined): WidecolumnRawWrite {
    const { timestampMs, ttlSeconds } = options ?? {};
    if (
      timestampMs !== undefined &&
      (!Number.isSafeInteger(timestampMs) || timestampMs < 1 || timestampMs > MAX_TIMESTAMP_MS)
    ) {
      throw new DeveloperError(
        'leyyo.widecolumn.invalid-timestamp',
        'The timestamp of a write is a whole number of milliseconds since the epoch, from 1',
        {
          connection: this.name,
          driver: this.tech,
          timestampMs,
          max: MAX_TIMESTAMP_MS,
          hint: 'The databases keep a timestamp in micro or milliseconds since the epoch; a fraction, a negative, 0 (which Bigtable reads as "now") or a Date cannot be sent as one.',
          fix: 'Pass milliseconds: put(table, key, cells, { timestampMs: Date.now() }) or { timestampMs: date.getTime() }; leave it out for the time of the write.',
        },
      );
    }
    this._checkTtl(ttlSeconds);
    if (timestampMs !== undefined && !this.hasTimestamps) {
      throw this._unsupported(
        'no-timestamps',
        'sets the time of a write itself and keeps no timestamp a caller can give or read',
        'Leave timestampMs out of the write and keep the time in a cell of its own, or keep the table on a driver with timestamps (Cassandra, Bigtable, HBase).',
      );
    }
    if (ttlSeconds !== undefined && !this.hasCellTtl) {
      throw this._unsupported(
        'no-cell-ttl',
        'has no time to live per write',
        this.hasFamilyTtl
          ? `Leave ttlSeconds out of the write and give it to the family: createTable(table, [{ name, ttlSeconds: ${String(ttlSeconds)} }]).`
          : 'Leave ttlSeconds out of the write and delete the old rows yourself, or keep the table on a driver with a time to live (Cassandra, Bigtable, HBase).',
      );
    }
    return {
      ...(timestampMs === undefined ? {} : { timestampMs }),
      ...(ttlSeconds === undefined ? {} : { ttlSeconds }),
    };
  }

  /** @throws {DeveloperError} `leyyo.widecolumn.invalid-versions` unless a whole number from 1. */
  private _checkVersions(maxVersions: number): void {
    if (!Number.isSafeInteger(maxVersions) || maxVersions < 1) {
      throw new DeveloperError(
        'leyyo.widecolumn.invalid-versions',
        'A number of versions is a whole number from 1',
        {
          connection: this.name,
          driver: this.tech,
          maxVersions,
          hint: 'A family keeps at least the latest version of a cell, and a read asks for at least one.',
          fix: 'Pass a whole number from 1: { name, maxVersions: 3 }, findVersions(table, key, { maxVersions: 3 }); leave it out for the default.',
        },
      );
    }
  }

  /**
   * @throws {DeveloperError} `leyyo.widecolumn.invalid-ttl` unless missing or a whole number of
   * seconds from 1 to `MAX_TTL_SECONDS`.
   */
  private _checkTtl(ttlSeconds: number | undefined): void {
    if (
      ttlSeconds === undefined ||
      (Number.isSafeInteger(ttlSeconds) && ttlSeconds >= 1 && ttlSeconds <= MAX_TTL_SECONDS)
    ) {
      return;
    }
    throw new DeveloperError(
      'leyyo.widecolumn.invalid-ttl',
      'A time to live is a whole number of seconds from 1',
      {
        connection: this.name,
        driver: this.tech,
        ttlSeconds,
        max: MAX_TTL_SECONDS,
        hint: 'The databases count a time to live in whole seconds, and read 0 differently: "no limit" on Cassandra, "expired at once" elsewhere. 20 years is the most Cassandra takes.',
        fix: 'Pass whole seconds from 1: { ttlSeconds: 86_400 } for a day; leave ttlSeconds out for no limit.',
      },
    );
  }

  /** The developer error of a feature the database lacks (`prd.5.5`), as `no-scan`. */
  private _unsupported(code: string, why: string, fix: string): DeveloperError {
    const driver = this.constructor.name;
    // eslint-disable-next-line leyyo/developer-error-key -- the callers pass the rest of the key as a literal
    return new DeveloperError(`leyyo.widecolumn.${code}`, `${driver} (${this.name}) ${why}`, {
      connection: this.name,
      driver: this.tech,
      hint: 'The connection says what its database has: hasTimestamps, hasVersions, hasCellTtl, hasFamilyTtl. What it lacks is refused, never left out silently.',
      fix,
    });
  }

  /** The versions of the cells of a row with their values as text, the newest first. */
  findVersions(
    table: string,
    key: string,
    options?: WidecolumnVersionsOptions & { readonly as?: 'text' },
  ): Promise<WidecolumnVersionedRow | undefined>;
  /** The versions of the cells of a row with their values as bytes, the newest first. */
  findVersions(
    table: string,
    key: string,
    options: WidecolumnVersionsOptions & { readonly as: 'bytes' },
  ): Promise<WidecolumnVersionedRow<Uint8Array> | undefined>;
  /**
   * The versions of the cells of a row, each with its timestamp, the newest first, at most
   * `maxVersions` of a cell; `undefined` when the row has no cells (of the columns asked for). A
   * database that keeps one version gives that one with its timestamp. Versions past the number
   * the family keeps, and cells whose time to live is over, are never given.
   * @throws {DeveloperError} `leyyo.widecolumn.no-timestamps` when the database keeps no timestamp,
   * `leyyo.widecolumn.invalid-table`, `leyyo.widecolumn.invalid-key`,
   * `leyyo.widecolumn.invalid-column`, `leyyo.widecolumn.invalid-versions`.
   * @throws {WidecolumnUnavailableError} when the connection is not open, and the other error
   * classes, mapped from the library's error.
   */
  findVersions(
    table: string,
    key: string,
    options: WidecolumnVersionsOptions = {},
  ): Promise<WidecolumnVersionedRow<WidecolumnValue> | undefined> {
    return this.measure(
      'find-versions',
      () => this._findVersions(table, key, options),
      (row) => row === undefined,
    );
  }

  /** Reads the versions of a row: the work of `findVersions`. */
  private async _findVersions(
    table: string,
    key: string,
    options: WidecolumnVersionsOptions,
  ): Promise<WidecolumnVersionedRow<WidecolumnValue> | undefined> {
    if (!this.hasTimestamps) {
      throw this._unsupported(
        'no-timestamps',
        'sets the time of a write itself and keeps no timestamp a caller can give or read',
        'Read the latest value with find(table, key), or keep the table on a driver with timestamps (Cassandra, Bigtable, HBase).',
      );
    }
    this._checkTable(table);
    this._checkKey(key);
    const columns = this._columnsOf(options.columns);
    if (options.maxVersions !== undefined) {
      this._checkVersions(options.maxVersions);
    }
    const native = this.getOpenNative('findVersions');
    let row: WidecolumnRawVersionedRow | undefined;
    try {
      row = await this.readVersions(native, table, key, columns, options.maxVersions);
    } catch (e) {
      throw this.mapError(e, 'findVersions');
    }
    if (row === undefined) {
      return undefined;
    }
    const max = options.maxVersions ?? Infinity;
    const cells: Record<string, Record<string, WidecolumnCellVersion<WidecolumnValue>[]>> = {};
    let count = 0;
    for (const [family, qualifiers] of Object.entries(row.cells)) {
      for (const [qualifier, versions] of Object.entries(qualifiers)) {
        if (versions.length === 0 || !this.matches(columns, family, qualifier)) {
          continue;
        }
        cells[family] ??= {};
        // The newest first, whatever order the driver gave.
        cells[family][qualifier] = [...versions]
          .sort((a, b) => b.timestampMs - a.timestampMs)
          .slice(0, max)
          .map((v) => ({
            value: options.as === 'bytes' ? v.value : decoder.decode(v.value),
            timestampMs: v.timestampMs,
          }));
        count++;
      }
    }
    return count === 0 ? undefined : { key: row.key, cells };
  }

  /** The row of a key with its values as text, or `undefined` when it has no cells. */
  find(
    table: string,
    key: string,
    options?: WidecolumnReadOptions & { readonly as?: 'text' },
  ): Promise<WidecolumnRow | undefined>;
  /** The row of a key with its values as bytes, or `undefined` when it has no cells. */
  find(
    table: string,
    key: string,
    options: WidecolumnReadOptions & { readonly as: 'bytes' },
  ): Promise<WidecolumnRow<Uint8Array> | undefined>;
  /**
   * The row of a key, or `undefined` when it has no cells (of the columns asked for).
   * @throws {DeveloperError} `leyyo.widecolumn.invalid-table`, `leyyo.widecolumn.invalid-key`,
   * `leyyo.widecolumn.invalid-column`.
   * @throws {WidecolumnUnavailableError} when the connection is not open, and the other error
   * classes, mapped from the library's error.
   */
  find(
    table: string,
    key: string,
    options: WidecolumnReadOptions = {},
  ): Promise<WidecolumnRow<WidecolumnValue> | undefined> {
    return this.measure(
      'find',
      () => this._findRow(table, key, options),
      (row) => row === undefined,
    );
  }

  /** Reads a row: the work of `find`. */
  private async _findRow(
    table: string,
    key: string,
    options: WidecolumnReadOptions,
  ): Promise<WidecolumnRow<WidecolumnValue> | undefined> {
    this._checkTable(table);
    this._checkKey(key);
    const columns = this._columnsOf(options.columns);
    const native = this.getOpenNative('find');
    let row: WidecolumnRawRow | undefined;
    try {
      row = await this.readRow(native, table, key, columns);
    } catch (e) {
      throw this.mapError(e, 'find');
    }
    return row === undefined ? undefined : this._finish(row, columns, options.as);
  }

  /** The rows of many keys with their values as text, by key; a key without cells is left out. */
  findMany(
    table: string,
    keys: readonly string[],
    options?: WidecolumnReadOptions & { readonly as?: 'text' },
  ): Promise<Map<string, WidecolumnRow>>;
  /** The rows of many keys with their values as bytes, by key. */
  findMany(
    table: string,
    keys: readonly string[],
    options: WidecolumnReadOptions & { readonly as: 'bytes' },
  ): Promise<Map<string, WidecolumnRow<Uint8Array>>>;
  /**
   * The rows of many keys, by key, in one call where the database has one (Bigtable `readRows`
   * with keys, Cassandra `IN`), else one read per key at once; a key without cells (of the
   * columns asked for) is left out, a key given twice is read once. At most
   * `MAX_FIND_MANY_KEYS` (1000) keys.
   * @throws {DeveloperError} `leyyo.widecolumn.invalid-table`, `leyyo.widecolumn.invalid-key`,
   * `leyyo.widecolumn.invalid-column`, `leyyo.widecolumn.too-many-keys`.
   * @throws {WidecolumnUnavailableError} when the connection is not open, and the other error
   * classes, mapped from the library's error.
   */
  findMany(
    table: string,
    keys: readonly string[],
    options: WidecolumnReadOptions = {},
  ): Promise<Map<string, WidecolumnRow<WidecolumnValue>>> {
    return this.measure('find-many', () => this._findRows(table, keys, options));
  }

  /** Reads many rows: the work of `findMany`. */
  private async _findRows(
    table: string,
    keys: readonly string[],
    options: WidecolumnReadOptions,
  ): Promise<Map<string, WidecolumnRow<WidecolumnValue>>> {
    this._checkTable(table);
    const unique = [...new Set(keys)];
    unique.forEach((k) => {
      this._checkKey(k);
    });
    if (unique.length > MAX_FIND_MANY_KEYS) {
      throw new DeveloperError(
        'leyyo.widecolumn.too-many-keys',
        `findMany reads at most ${String(MAX_FIND_MANY_KEYS)} keys, not ${String(unique.length)}`,
        {
          connection: this.name,
          driver: this.tech,
          count: unique.length,
          max: MAX_FIND_MANY_KEYS,
          hint: 'One call answers every row at once in memory; a longer list belongs to a scan by key range or to several calls.',
          fix: `Split the keys into lists of at most ${String(MAX_FIND_MANY_KEYS)}, or scan the key range.`,
        },
      );
    }
    const columns = this._columnsOf(options.columns);
    const found = new Map<string, WidecolumnRow<WidecolumnValue>>();
    if (unique.length === 0) {
      return found;
    }
    const native = this.getOpenNative('findMany');
    let rows: readonly WidecolumnRawRow[];
    try {
      rows = await this.readRows(native, table, unique, columns);
    } catch (e) {
      throw this.mapError(e, 'findMany');
    }
    const asked = new Set(unique);
    for (const raw of rows) {
      const row = asked.has(raw.key) ? this._finish(raw, columns, options.as) : undefined;
      if (row !== undefined) {
        found.set(raw.key, row);
      }
    }
    return found;
  }

  /**
   * Writes cells into a row, creating it when it is missing; other cells of the row stay. The
   * cells of one call are written together, atomically where the database writes a row so.
   * Nothing for no cells. `options` give the cells a timestamp (`timestampMs`) and a time to live
   * (`ttlSeconds`), where the database has them (`hasTimestamps`, `hasCellTtl`).
   * @throws {DeveloperError} `leyyo.widecolumn.invalid-table`, `leyyo.widecolumn.invalid-key`,
   * `leyyo.widecolumn.invalid-family`, `leyyo.widecolumn.invalid-qualifier`,
   * `leyyo.widecolumn.invalid-timestamp`, `leyyo.widecolumn.invalid-ttl`,
   * `leyyo.widecolumn.no-timestamps`, `leyyo.widecolumn.no-cell-ttl`.
   * @throws {WidecolumnUnavailableError} when the connection is not open, and the other error
   * classes, mapped from the library's error.
   */
  put(
    table: string,
    key: string,
    cells: WidecolumnCells,
    options?: WidecolumnWriteOptions,
  ): Promise<void> {
    return this.measure('put', () => this._putRow(table, key, cells, options));
  }

  /** Writes the cells of a row: the work of `put`. */
  private async _putRow(
    table: string,
    key: string,
    cells: WidecolumnCells,
    options: WidecolumnWriteOptions | undefined,
  ): Promise<void> {
    this._checkTable(table);
    this._checkKey(key);
    const raw = this._rawCellsOf(cells);
    const write = this._writeOf(options);
    const native = this.getOpenNative('put');
    if (raw.size === 0) {
      return;
    }
    try {
      await this.writeRow(native, table, key, raw, write);
    } catch (e) {
      throw this.mapError(e, 'put');
    }
  }

  /**
   * Writes the cells of many rows in one call where the database has one (Bigtable `MutateRows`,
   * HBase a cell set of many rows), else one `put` per row at once. Each row is written as `put`
   * writes it, atomically on its own; the rows are not one transaction, so a failure may leave
   * some of them written. Rows without cells are skipped. At most `MAX_PUT_MANY_ROWS` (1000) rows,
   * each key once. `options` are those of `put`, for the cells of every row.
   * @throws {DeveloperError} `leyyo.widecolumn.invalid-table`, `leyyo.widecolumn.invalid-key`,
   * `leyyo.widecolumn.invalid-family`, `leyyo.widecolumn.invalid-qualifier`,
   * `leyyo.widecolumn.too-many-keys`, `leyyo.widecolumn.duplicate-key`,
   * `leyyo.widecolumn.invalid-timestamp`, `leyyo.widecolumn.invalid-ttl`,
   * `leyyo.widecolumn.no-timestamps`, `leyyo.widecolumn.no-cell-ttl`.
   * @throws {WidecolumnUnavailableError} when the connection is not open, and the other error
   * classes, mapped from the library's error.
   */
  putMany(
    table: string,
    rows: readonly WidecolumnPutRow[],
    options?: WidecolumnWriteOptions,
  ): Promise<void> {
    return this.measure('put-many', () => this._putRows(table, rows, options));
  }

  /** Writes many rows: the work of `putMany`. */
  private async _putRows(
    table: string,
    rows: readonly WidecolumnPutRow[],
    options: WidecolumnWriteOptions | undefined,
  ): Promise<void> {
    this._checkTable(table);
    const write = this._writeOf(options);
    if (rows.length > MAX_PUT_MANY_ROWS) {
      throw new DeveloperError(
        'leyyo.widecolumn.too-many-keys',
        `putMany writes at most ${String(MAX_PUT_MANY_ROWS)} rows, not ${String(rows.length)}`,
        {
          connection: this.name,
          driver: this.tech,
          count: rows.length,
          max: MAX_PUT_MANY_ROWS,
          hint: 'One call sends every row at once; the databases cap the mutations of one request.',
          fix: `Split the rows into lists of at most ${String(MAX_PUT_MANY_ROWS)}.`,
        },
      );
    }
    const raw = new Map<string, WidecolumnRawCells>();
    for (const row of rows) {
      this._checkKey(row.key);
      if (raw.has(row.key)) {
        throw new DeveloperError(
          'leyyo.widecolumn.duplicate-key',
          `putMany got the key ${row.key} twice`,
          {
            connection: this.name,
            driver: this.tech,
            key: row.key,
            hint: 'The rows of one putMany may be written in any order, so two writes of one key have no defined winner.',
            fix: 'Merge the cells of the key into one row before the call.',
          },
        );
      }
      raw.set(row.key, this._rawCellsOf(row.cells));
    }
    const native = this.getOpenNative('putMany');
    const written = [...raw].filter(([, cells]) => cells.size > 0);
    if (written.length === 0) {
      return;
    }
    try {
      await this.writeRows(
        native,
        table,
        written.map(([key, cells]) => ({ key, cells })),
        write,
      );
    } catch (e) {
      throw this.mapError(e, 'putMany');
    }
  }

  /**
   * The cells of `put` and `putIf` as bytes; families without cells are left out.
   * @throws {DeveloperError} `leyyo.widecolumn.invalid-family`, `leyyo.widecolumn.invalid-qualifier`.
   */
  private _rawCellsOf(cells: WidecolumnCells): Map<string, Map<string, Uint8Array>> {
    const raw = new Map<string, Map<string, Uint8Array>>();
    for (const [family, qualifiers] of Object.entries(cells)) {
      this._checkFamily(family);
      const values = new Map<string, Uint8Array>();
      for (const [qualifier, value] of Object.entries(qualifiers)) {
        this._checkQualifier(qualifier);
        values.set(qualifier, typeof value === 'string' ? encoder.encode(value) : value);
      }
      if (values.size > 0) {
        raw.set(family, values);
      }
    }
    return raw;
  }

  /**
   * Writes cells into a row only while one cell holds a value (or is missing), atomically: two
   * callers that read the same value never both write. For locks, leases and counters across
   * processes (`@leyyo/widecolumn-migrate`): Cassandra's lightweight transactions, HBase's
   * check-and-put, Bigtable's `checkAndMutateRow`, an `If-Match` ETag on Azure Tables. A check of
   * a missing cell writes that cell (it is among `cells`): taking a lease, a slot, a first value.
   * @returns Whether the cells were written; `false` when the cell held something else.
   * @throws {DeveloperError} `leyyo.widecolumn.invalid-table`, `leyyo.widecolumn.invalid-key`,
   * `leyyo.widecolumn.invalid-family`, `leyyo.widecolumn.invalid-qualifier`,
   * `leyyo.widecolumn.invalid-check`.
   * @throws {WidecolumnUnavailableError} when the connection is not open, and the other error
   * classes, mapped from the library's error.
   */
  putIf(
    table: string,
    key: string,
    check: WidecolumnCheck,
    cells: WidecolumnCells,
  ): Promise<boolean> {
    return this.measure('put-if', async () => {
      this._checkTable(table);
      this._checkKey(key);
      const condition = this._checkOf(check);
      const raw = this._rawCellsOf(cells);
      const native = this.getOpenNative('put-if');
      if (raw.size === 0) {
        throw this._invalidCheck('putIf needs cells to write', check.column);
      }
      // A missing cell is checked atomically by writing it (HBase and Azure Tables have no other
      // way): the cell of such a check is among the cells written.
      if (
        condition.value === undefined &&
        raw.get(condition.family)?.has(condition.qualifier) !== true
      ) {
        throw this._invalidCheck('putIf on a missing cell writes that cell', check.column);
      }
      try {
        return await this.writeRowIf(native, table, key, condition, raw);
      } catch (e) {
        throw this.mapError(e, 'put-if');
      }
    });
  }

  /**
   * Deletes a row, or the families and columns given, only while one cell holds a value,
   * atomically, as `putIf` writes.
   * @returns Whether it was deleted; `false` when the cell held something else.
   * @throws {DeveloperError} `leyyo.widecolumn.invalid-table`, `leyyo.widecolumn.invalid-key`,
   * `leyyo.widecolumn.invalid-column`, `leyyo.widecolumn.invalid-check`.
   * @throws {WidecolumnUnavailableError} when the connection is not open, and the other error
   * classes, mapped from the library's error.
   */
  deleteIf(
    table: string,
    key: string,
    check: WidecolumnCheck,
    columns?: readonly string[],
  ): Promise<boolean> {
    return this.measure('delete-if', async () => {
      this._checkTable(table);
      this._checkKey(key);
      const { family, qualifier, value } = this._checkOf(check);
      if (value === undefined) {
        throw this._invalidCheck('deleteIf checks a cell that holds a value', check.column);
      }
      const condition = { family, qualifier, value };
      const parsed = this._columnsOf(columns);
      const native = this.getOpenNative('delete-if');
      if (columns !== undefined && parsed.length === 0) {
        return false;
      }
      try {
        return await this.removeRowIf(native, table, key, condition, parsed);
      } catch (e) {
        throw this.mapError(e, 'delete-if');
      }
    });
  }

  /**
   * Adds `by` to a counter cell atomically and gives the new value: a missing cell counts from 0.
   * The cell holds a signed 64-bit big-endian integer (`widecolumnCounter`), the form of
   * Bigtable's `ReadModifyWriteRow` and of HBase's longs; read it with `as: 'bytes'` and
   * `widecolumnCounter.decode`. Bigtable increments in the database; the other drivers read the
   * cell and write it back with `putIf` on the value read, again while another writer was faster
   * (at most `MAX_INCREMENT_ATTEMPTS` times).
   * @throws {DeveloperError} `leyyo.widecolumn.invalid-table`, `leyyo.widecolumn.invalid-key`,
   * `leyyo.widecolumn.invalid-check` (a column that is not `family:qualifier`),
   * `leyyo.widecolumn.invalid-increment` (`by` not a safe integer).
   * @throws {WidecolumnQueryError} when the cell holds something else than 8 bytes, or the sum
   * leaves the 64-bit range.
   * @throws {WidecolumnTimeoutError} when other writers won every attempt.
   * @throws {WidecolumnUnavailableError} when the connection is not open, and the other error
   * classes, mapped from the library's error.
   */
  increment(table: string, key: string, column: string, by = 1): Promise<bigint> {
    return this.measure('increment', async () => {
      this._checkTable(table);
      this._checkKey(key);
      const { family, qualifier } = this._checkOf({ column, value: undefined });
      if (!Number.isSafeInteger(by)) {
        throw new DeveloperError('leyyo.widecolumn.invalid-increment', 'by is not an integer', {
          connection: this.name,
          driver: this.tech,
          column,
          hint: 'A counter holds a signed 64-bit integer; increment adds a safe integer to it (negative to count down).',
          fix: "increment(table, key, 'stats:visits', 1)",
        });
      }
      const native = this.getOpenNative('increment');
      try {
        return await this.incrementCell(native, table, key, { family, qualifier }, BigInt(by));
      } catch (e) {
        throw this.mapError(e, 'increment');
      }
    });
  }

  /**
   * Adds `by` to a counter cell and gives the new value. The base reads the cell and writes the
   * sum with `writeRowIf` on the value read; a driver whose database increments natively
   * (Bigtable) overrides it.
   */
  protected async incrementCell(
    native: N,
    table: string,
    key: string,
    cell: { readonly family: string; readonly qualifier: string },
    by: bigint,
  ): Promise<bigint> {
    const { family, qualifier } = cell;
    for (let attempt = 0; attempt < MAX_INCREMENT_ATTEMPTS; attempt++) {
      const row = await this.readRow(native, table, key, [{ family, qualifier }]);
      const current = row?.cells[family]?.[qualifier];
      const next = this.counterOf(current, family, qualifier) + by;
      const bytes = widecolumnCounter.encode(next);
      if (bytes === undefined) {
        throw new WidecolumnQueryError(this._counterMessage('leaves the 64-bit range'), {
          connection: this.name,
          driver: this.tech,
          op: 'increment',
          column: `${family}:${qualifier}`,
        });
      }
      const written = await this.writeRowIf(
        native,
        table,
        key,
        { family, qualifier, value: current },
        new Map([[family, new Map([[qualifier, bytes]])]]),
      );
      if (written) {
        return next;
      }
    }
    throw new WidecolumnTimeoutError(
      'Wide-column database {{connection}} could not increment: other writers won every attempt',
      {
        connection: this.name,
        driver: this.tech,
        op: 'increment',
        attempts: MAX_INCREMENT_ATTEMPTS,
      },
    );
  }

  /**
   * The value of a counter cell, 0 when it is missing.
   * @throws {WidecolumnQueryError} when the cell does not hold 8 bytes.
   */
  protected counterOf(value: Uint8Array | undefined, family: string, qualifier: string): bigint {
    if (value === undefined) {
      return 0n;
    }
    const counter = widecolumnCounter.decode(value);
    if (counter === undefined) {
      throw new WidecolumnQueryError(this._counterMessage('does not hold a counter'), {
        connection: this.name,
        driver: this.tech,
        op: 'increment',
        column: `${family}:${qualifier}`,
      });
    }
    return counter;
  }

  /** The message of a counter cell that cannot be incremented. */
  private _counterMessage(why: string): string {
    return `Wide-column database {{connection}} could not increment the cell: it ${why}`;
  }

  /**
   * The condition of `putIf` and `deleteIf` as bytes.
   * @throws {DeveloperError} `leyyo.widecolumn.invalid-check`.
   */
  private _checkOf(check: WidecolumnCheck): WidecolumnRawCheck {
    const [column] = this._columnsOf([check.column]);
    if (column?.qualifier === undefined) {
      throw this._invalidCheck('A check names one cell: family:qualifier', check.column);
    }
    this._checkFamily(column.family);
    this._checkQualifier(column.qualifier);
    const { value } = check;
    return {
      family: column.family,
      qualifier: column.qualifier,
      value:
        value === undefined ? undefined : typeof value === 'string' ? encoder.encode(value) : value,
    };
  }

  /** The developer error of a wrong check. */
  private _invalidCheck(message: string, column: string): DeveloperError {
    return new DeveloperError('leyyo.widecolumn.invalid-check', message, {
      connection: this.name,
      driver: this.tech,
      column,
      hint: 'A conditional write names one cell (family:qualifier) and the value it must hold, or undefined when it must be missing; putIf writes cells (the cell of a missing check among them), deleteIf checks a cell that holds a value.',
      fix: "putIf(table, key, { column: 'lease:state', value: undefined }, { lease: { state: 'pod-1' } }) takes a missing lease; deleteIf(table, key, { column: 'lease:state', value: 'pod-1' }) gives it up.",
    });
  }

  /**
   * Deletes a row, or only the families and columns given (`['profile', 'stats:visits']`).
   * Nothing for a row or a cell that does not exist.
   * @throws {DeveloperError} `leyyo.widecolumn.invalid-table`, `leyyo.widecolumn.invalid-key`,
   * `leyyo.widecolumn.invalid-column`.
   * @throws {WidecolumnUnavailableError} when the connection is not open, and the other error
   * classes, mapped from the library's error.
   */
  delete(table: string, key: string, columns?: readonly string[]): Promise<void> {
    return this.measure('delete', () => this._deleteRow(table, key, columns));
  }

  /** Deletes a row or its cells: the work of `delete`. */
  private async _deleteRow(
    table: string,
    key: string,
    columns: readonly string[] | undefined,
  ): Promise<void> {
    this._checkTable(table);
    this._checkKey(key);
    const parsed = this._columnsOf(columns);
    const native = this.getOpenNative('delete');
    if (columns !== undefined && parsed.length === 0) {
      return;
    }
    try {
      await this.removeRow(native, table, key, parsed);
    } catch (e) {
      throw this.mapError(e, 'delete');
    }
  }

  /** The rows of a prefix or a range in key order, their values as text. */
  scan(
    table: string,
    options?: WidecolumnScanOptions & { readonly as?: 'text' },
  ): Promise<WidecolumnRow[]>;
  /** The rows of a prefix or a range in key order, their values as bytes. */
  scan(
    table: string,
    options: WidecolumnScanOptions & { readonly as: 'bytes' },
  ): Promise<WidecolumnRow<Uint8Array>[]>;
  /**
   * The rows of a prefix or a range of keys in key order, at most `limit`; a row without cells
   * of the columns asked for is left out.
   * @throws {DeveloperError} `leyyo.widecolumn.no-scan` when the database has no key order,
   * `leyyo.widecolumn.invalid-table`, `leyyo.widecolumn.invalid-range`,
   * `leyyo.widecolumn.invalid-limit` (a limit above `maxScanRows` is lowered to it), `leyyo.widecolumn.invalid-column`.
   * @throws {WidecolumnUnavailableError} when the connection is not open, and the other error
   * classes, mapped from the library's error.
   */
  scan(
    table: string,
    options: WidecolumnScanOptions = {},
  ): Promise<WidecolumnRow<WidecolumnValue>[]> {
    return this.measure('scan', async () => (await this._scanPage(table, options)).rows);
  }

  /** Every row of a prefix or a range in key order, page by page, their values as text. */
  stream(
    table: string,
    options?: WidecolumnScanOptions & { readonly as?: 'text' },
  ): AsyncIterable<WidecolumnRow>;
  /** Every row of a prefix or a range in key order, page by page, their values as bytes. */
  stream(
    table: string,
    options: WidecolumnScanOptions & { readonly as: 'bytes' },
  ): AsyncIterable<WidecolumnRow<Uint8Array>>;
  /**
   * Every row of a prefix or a range in key order, read page by page (`limit` rows a page, each
   * page one `scan` after the last key of the page before), so a large range never sits in
   * memory at once. Breaking out of the loop reads no further page. The rows are not a
   * snapshot: a row written during the loop may or may not be read.
   * @yields {WidecolumnRow} each row of the range, in key order.
   * @throws {DeveloperError} as `scan`, when the first page is read.
   * @throws {WidecolumnUnavailableError} and the other error classes, from the page that fails.
   */
  async *stream(
    table: string,
    options: WidecolumnScanOptions = {},
  ): AsyncIterable<WidecolumnRow<WidecolumnValue>> {
    let page: WidecolumnScanOptions = options;
    for (;;) {
      const current = page;
      const read = await this.measure('scan', () => this._scanPage(table, current));
      yield* read.rows;
      // The database cuts a page at the limit, so a shorter one is the last.
      if (read.lastKey === undefined || read.count < read.limit) {
        return;
      }
      // The next pages start after the last key, so `start` is left out of them.
      page = { ...this._withoutStart(options), after: read.lastKey };
    }
  }

  /**
   * Reads one page of a range: the work of `scan`, with what `stream` needs for the next page
   * (the key of the last row the database gave, how many rows it gave, the limit).
   */
  private async _scanPage(
    table: string,
    options: WidecolumnScanOptions,
  ): Promise<{
    rows: WidecolumnRow<WidecolumnValue>[];
    lastKey: string | undefined;
    count: number;
    limit: number;
  }> {
    if (!this.hasScan) {
      throw new DeveloperError(
        'leyyo.widecolumn.no-scan',
        'This wide-column database keeps no key order; read rows by key or through native',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'scan(...) reads rows in key order; this database spreads its rows by a hash of the key (hasScan is false), so a prefix or a key range cannot be read in order.',
          fix: `Read the rows you know by key: find(table, key).\nOr query the library's client after bootstrap: widecolumns.get(${this.constructor.name}, '${this.name}').native; or keep the table on a driver with key order (Bigtable, HBase).`,
        },
      );
    }
    this._checkTable(table);
    const range = this._rangeOf(options);
    const native = this.getOpenNative('scan');
    let rows: WidecolumnRawRow[];
    try {
      rows = await this.scanRows(native, table, range);
    } catch (e) {
      throw this.mapError(e, 'scan');
    }

    const result: WidecolumnRow<WidecolumnValue>[] = [];
    for (const row of rows) {
      const finished = this._finish(row, range.columns, options.as);
      if (finished !== undefined && result.length < range.limit) {
        result.push(finished);
      }
    }
    return { rows: result, lastKey: rows.at(-1)?.key, count: rows.length, limit: range.limit };
  }

  /**
   * The health check of the database: a cheap call that reaches the server.
   * @throws {WidecolumnUnavailableError} when the connection is not open, and the other error
   * classes, mapped from the library's error.
   */
  ping(): Promise<void> {
    return this.measure('ping', async () => {
      const native = this.getOpenNative('ping');
      try {
        await this.check(native);
      } catch (e) {
        throw this.mapError(e, 'ping');
      }
    });
  }

  /**
   * Turns an error of the library into an error class of the package, the original as its cause;
   * for errors of the native client. An error of the package and an error of the platform that the
   * driver does not map (a `DeveloperError`) come back as they are; the driver maps those of the
   * platform's own clients (the HTTP errors of `@leyyo/http`).
   */
  mapError(e: unknown, op = 'native'): BaseError {
    if (OWN_ERRORS.some((c) => e instanceof c)) {
      return e as BaseError;
    }
    const cls = this.errorClassOf(e);
    if (cls !== undefined) {
      return cls.from(e, { connection: this.name, driver: this.tech, op });
    }
    return e instanceof BaseError
      ? e
      : WidecolumnDatabaseError.from(e, { connection: this.name, driver: this.tech, op });
  }

  /**
   * Creates the client of the library and checks that the database answers. A driver loads its
   * library here (`await import(...)`, types with `import type`), so an application whose
   * connection never opens never loads it.
   */
  protected abstract open(): Promise<N>;
  /** Closes the client of the library. */
  protected abstract shut(native: N): Promise<void>;
  /** A cheap call that reaches the server, for `ping`. */
  protected abstract check(native: N): Promise<void>;
  /**
   * Creates a table with its families when it is missing: each name once, `maxVersions` above 1
   * only where `hasVersions`, `ttlSeconds` only where `hasFamilyTtl`.
   */
  protected abstract makeTable(
    native: N,
    table: string,
    families: readonly WidecolumnRawFamily[],
  ): Promise<void>;
  /** Drops a table when it exists. */
  protected abstract removeTable(native: N, table: string): Promise<void>;
  /**
   * Reads the latest value of the cells of a row, limited to `columns` when it is not empty;
   * `undefined` when the row has none. The base filters the cells by `columns` again. A cell whose
   * time to live is over is never given, also while the database still holds it.
   */
  protected abstract readRow(
    native: N,
    table: string,
    key: string,
    columns: readonly WidecolumnColumn[],
  ): Promise<WidecolumnRawRow | undefined>;
  /**
   * Reads the versions of the cells of a row with their timestamps, limited to `columns` when it
   * is not empty and to `maxVersions` of a cell when given; `undefined` when the row has none.
   * Never called when `hasTimestamps` is `false`. Versions past the number the family keeps and
   * cells whose time to live is over are never given. The base sorts the versions, cuts them at
   * `maxVersions` and filters the cells again.
   */
  protected abstract readVersions(
    native: N,
    table: string,
    key: string,
    columns: readonly WidecolumnColumn[],
    maxVersions: number | undefined,
  ): Promise<WidecolumnRawVersionedRow | undefined>;

  /**
   * Reads the rows of `keys` (unique, not empty), each as `readRow` does; rows without cells are
   * left out. By default one `readRow` per key at once; a driver whose database reads many keys
   * in one call overrides it.
   */
  protected async readRows(
    native: N,
    table: string,
    keys: readonly string[],
    columns: readonly WidecolumnColumn[],
  ): Promise<readonly WidecolumnRawRow[]> {
    const rows = await Promise.all(keys.map((k) => this.readRow(native, table, k, columns)));
    return rows.filter((r) => r !== undefined);
  }

  /**
   * Writes many rows (unique keys, none without cells), each as `writeRow` does. By default one
   * `writeRow` per row at once; a driver whose database writes many rows in one call overrides it.
   */
  protected async writeRows(
    native: N,
    table: string,
    rows: readonly { readonly key: string; readonly cells: WidecolumnRawCells }[],
    write: WidecolumnRawWrite = {},
  ): Promise<void> {
    await Promise.all(rows.map((r) => this.writeRow(native, table, r.key, r.cells, write)));
  }

  /**
   * Writes the cells of a row together; never called with no cells. `write` holds a timestamp only
   * where `hasTimestamps`, a time to live only where `hasCellTtl`; a driver that sets a flag
   * honours the field.
   */
  protected abstract writeRow(
    native: N,
    table: string,
    key: string,
    cells: WidecolumnRawCells,
    write?: WidecolumnRawWrite,
  ): Promise<void>;
  /**
   * Writes the cells of a row together only while the cell of `check` holds its value (or is
   * missing when the value is `undefined`), atomically; never called with no cells.
   * @returns Whether it wrote.
   */
  protected abstract writeRowIf(
    native: N,
    table: string,
    key: string,
    check: WidecolumnRawCheck,
    cells: WidecolumnRawCells,
  ): Promise<boolean>;
  /**
   * Deletes a row, or the given families and columns of it, only while the cell of `check` holds
   * its value, atomically.
   * @returns Whether it deleted.
   */
  protected abstract removeRowIf(
    native: N,
    table: string,
    key: string,
    check: WidecolumnRawCheck & { readonly value: Uint8Array },
    columns: readonly WidecolumnColumn[],
  ): Promise<boolean>;
  /** Deletes a row, or the given families and columns of it when `columns` is not empty. */
  protected abstract removeRow(
    native: N,
    table: string,
    key: string,
    columns: readonly WidecolumnColumn[],
  ): Promise<void>;
  /**
   * Reads the rows of a range in key order, at most `range.limit` of those with cells of
   * `range.columns`; never called when `hasScan` is `false`. The base filters the cells again.
   */
  protected abstract scanRows(
    native: N,
    table: string,
    range: WidecolumnRange,
  ): Promise<WidecolumnRawRow[]>;
  /** The error class of a library error; `undefined` for `WidecolumnDatabaseError`. */
  protected abstract errorClassOf(e: unknown): WidecolumnErrorClass | undefined;

  /** Whether a family and qualifier are among `columns`; every cell matches no columns. */
  protected matches(
    columns: readonly WidecolumnColumn[],
    family: string,
    qualifier: string,
  ): boolean {
    return (
      columns.length === 0 ||
      columns.some(
        (c) => c.family === family && (c.qualifier === undefined || c.qualifier === qualifier),
      )
    );
  }

  /**
   * The native client of an open connection, for the driver's own methods.
   * @throws {WidecolumnUnavailableError} when it is not open.
   */
  protected getOpenNative(op: string): N {
    if (this._native === undefined) {
      throw new WidecolumnUnavailableError({ connection: this.name, driver: this.tech, op });
    }
    return this._native;
  }

  /**
   * Runs an operation and measures it for `widecolumnMetrics`: its count by result and its
   * duration. The labels are the connection and the operation, never a table, a key or a value.
   * While an optional connection is known to be down it fails at once, and it tells the
   * connection the result. A connection left for its first use opens here (concurrent first calls
   * share one open). The row methods use it; a driver's own operation (`execute` of Cassandra)
   * runs through it too.
   * `isMissing` tells a `not-found` result apart from `ok`.
   */
  protected async measure<T>(
    op: WidecolumnOperation,
    work: () => Promise<T>,
    isMissing?: (value: T) => boolean,
  ): Promise<T> {
    // The state of an optional connection: down, its operations fail at once (not the ping, which
    // tells whether it is back, nor the open of the host).
    const connection = op === 'connect' ? undefined : connections.find('widecolumn', this.name);
    if (op !== 'ping') {
      connection?.assertUp();
    }
    const startedAt = performance.now();
    try {
      // A connection left for its first use opens here; concurrent first calls share one open.
      if (connection !== undefined && !this.isConnected) {
        await connection.ensureOpen();
      }
      const value = await work();
      const result = isMissing?.(value) === true ? 'not-found' : 'ok';
      widecolumnMetrics.measured(this.name, op, result, (performance.now() - startedAt) / 1000);
      connection?.report();
      return value;
    } catch (e) {
      connection?.report(e);
      widecolumnMetrics.measured(this.name, op, 'error', (performance.now() - startedAt) / 1000);
      throw e;
    }
  }

  /** A row filtered by `columns` and decoded; `undefined` when no cell is left. */
  private _finish(
    row: WidecolumnRawRow,
    columns: readonly WidecolumnColumn[],
    as: WidecolumnDecode = 'text',
  ): WidecolumnRow<WidecolumnValue> | undefined {
    const cells: Record<string, Record<string, WidecolumnValue>> = {};
    let count = 0;
    for (const [family, qualifiers] of Object.entries(row.cells)) {
      for (const [qualifier, value] of Object.entries(qualifiers)) {
        if (!this.matches(columns, family, qualifier)) {
          continue;
        }
        cells[family] ??= {};
        cells[family][qualifier] = as === 'bytes' ? value : decoder.decode(value);
        count++;
      }
    }
    return count === 0 ? undefined : { key: row.key, cells };
  }

  /**
   * The columns of `find`, `delete` and `scan`: `family` or `family:qualifier`.
   * @throws {DeveloperError} `leyyo.widecolumn.invalid-column`.
   */
  private _columnsOf(columns: readonly string[] | undefined): WidecolumnColumn[] {
    return (columns ?? []).map((column) => {
      const at = column.indexOf(':');
      const family = at < 0 ? column : column.slice(0, at);
      const qualifier = at < 0 ? undefined : column.slice(at + 1);
      if (family === '' || qualifier === '') {
        throw new DeveloperError(
          'leyyo.widecolumn.invalid-column',
          'A column is a family (`profile`) or a family and a qualifier (`profile:name`)',
          {
            connection: this.name,
            driver: this.tech,
            column,
            hint: 'A column names a whole family, or one cell of it after a colon; neither part may be empty.',
            fix: "Write the columns as family or family:qualifier: { columns: ['profile', 'settings:theme'] }; never ':name' or 'profile:'.",
          },
        );
      }
      return qualifier === undefined ? { family } : { family, qualifier };
    });
  }

  /**
   * The range of `scan`, with the default limit.
   * @throws {DeveloperError} `leyyo.widecolumn.invalid-range`, `leyyo.widecolumn.invalid-limit`.
   */
  private _rangeOf(options: WidecolumnScanOptions): WidecolumnRange {
    const { prefix, start, end, after, limit = DEFAULT_LIMIT } = options;
    if (after !== undefined && start !== undefined) {
      throw new DeveloperError(
        'leyyo.widecolumn.invalid-range',
        'A scan takes after or start, not both',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'after is where the next page starts (the last key of the page before, excluded); start is the first key of the whole range.',
          fix: 'Read the first page with start, the next ones with after: scan(table, { after: last.key, end, limit }).',
        },
      );
    }
    if (prefix !== undefined && (start !== undefined || end !== undefined)) {
      throw new DeveloperError(
        'leyyo.widecolumn.invalid-range',
        'A scan takes a prefix or a range of keys, not both',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'A prefix already is a range of keys; with start or end too, the scan would have two ranges.',
          fix: 'Pass one of them: scan(table, { prefix }) for the keys that start with it, or scan(table, { start, end }) for start <= key < end.',
        },
      );
    }
    if (start !== undefined && end !== undefined && start >= end) {
      throw new DeveloperError(
        'leyyo.widecolumn.invalid-range',
        'The start of a scan comes before its end',
        {
          connection: this.name,
          driver: this.tech,
          start,
          end,
          hint: 'A scan reads the keys from start (included) to end (excluded) in key order; a start at or after the end reads nothing.',
          fix: 'Pass start lower than end in byte order: scan(table, { start, end }); leave end out to read to the last key.',
        },
      );
    }
    if (!Number.isInteger(limit) || limit < 1) {
      throw new DeveloperError(
        'leyyo.widecolumn.invalid-limit',
        'The limit of a scan is a positive integer',
        {
          connection: this.name,
          driver: this.tech,
          limit,
          hint: 'The limit is the most rows one scan returns; it needs a whole number of at least 1 (100 when missing).',
          fix: 'Pass a positive integer: scan(table, { prefix, limit: 100 }), or leave limit out for the default.',
        },
      );
    }
    const max = this._maxScanRows;
    const capped = max !== undefined && limit > max ? max : limit;
    if (capped !== limit && !this._scanCapWarned) {
      this._scanCapWarned = true;
      log.warn('A scan limit above maxScanRows was lowered to it', {
        database: this.name,
        driver: this.tech,
        limit,
        max,
      });
    }
    return {
      ...(prefix === undefined || prefix === '' ? {} : { prefix }),
      ...(start === undefined ? {} : { start }),
      ...(end === undefined ? {} : { end }),
      ...(after === undefined ? {} : { after }),
      limit: capped,
      columns: this._columnsOf(options.columns),
    };
  }

  /** The options of a scan without their `start`. */
  private _withoutStart(options: WidecolumnScanOptions): WidecolumnScanOptions {
    const copy: { -readonly [K in keyof WidecolumnScanOptions]: WidecolumnScanOptions[K] } = {
      ...options,
    };
    delete copy.start;
    return copy;
  }

  /** @throws {DeveloperError} `leyyo.widecolumn.invalid-table` for an empty name. */
  private _checkTable(table: string): void {
    if (table === '') {
      throw new DeveloperError('leyyo.widecolumn.invalid-table', 'A table needs a name', {
        connection: this.name,
        driver: this.tech,
        hint: 'Every row method works on one table, named in its first argument.',
        fix: "Pass the table's name: put('users', key, cells), find('users', key); create it once with createTable('users', ['profile']).",
      });
    }
  }

  /** @throws {DeveloperError} `leyyo.widecolumn.invalid-key` for an empty key. */
  private _checkKey(key: string): void {
    if (key === '') {
      throw new DeveloperError('leyyo.widecolumn.invalid-key', 'A row key is not empty', {
        connection: this.name,
        driver: this.tech,
        hint: 'A row is found by its key; the databases refuse an empty one, or keep it as a row no one can address.',
        fix: 'Check the key before the call and pass a non-empty one, e.g. the id of the record: put(table, userId, cells).',
      });
    }
  }

  /** @throws {DeveloperError} `leyyo.widecolumn.invalid-family` for an empty name or one with `:`. */
  private _checkFamily(family: string): void {
    if (family === '' || family.includes(':')) {
      throw new DeveloperError(
        'leyyo.widecolumn.invalid-family',
        'A column family has a name without `:`',
        {
          connection: this.name,
          driver: this.tech,
          family,
          hint: 'A column is written family:qualifier, so a family name with a colon, or an empty one, could not be told apart from a column.',
          fix: "Name families with plain words: createTable(table, ['profile']), put(table, key, { profile: { name } }); the qualifier goes into the inner object.",
        },
      );
    }
  }

  /** @throws {DeveloperError} `leyyo.widecolumn.invalid-qualifier` for an empty qualifier. */
  private _checkQualifier(qualifier: string): void {
    if (qualifier === '') {
      throw new DeveloperError('leyyo.widecolumn.invalid-qualifier', 'A qualifier is not empty', {
        connection: this.name,
        driver: this.tech,
        hint: 'A cell is addressed by its family and its qualifier; an empty qualifier names no cell.',
        fix: 'Give every cell a qualifier as the key of the inner object: put(table, key, { profile: { name: value } }).',
      });
    }
  }
}
