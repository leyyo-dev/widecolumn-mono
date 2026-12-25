import { closing, logger, transportPolicy } from '@leyyo/core';
import type { HookSet } from '@leyyo/core';
import {
  WidecolumnAuthenticationError,
  WidecolumnBase,
  WidecolumnQueryError,
  WidecolumnQuotaError,
  WidecolumnSetup,
  WidecolumnTimeoutError,
  WidecolumnUnavailableError,
  type WidecolumnColumn,
  type WidecolumnErrorClass,
  type WidecolumnRange,
  type WidecolumnRawCells,
  type WidecolumnRawCheck,
  type WidecolumnRawFamily,
  type WidecolumnRawRow,
  type WidecolumnRawVersionedRow,
  type WidecolumnRawWrite,
  type WidecolumnHook,
  type WidecolumnSettings,
} from '@leyyo/widecolumn';
// Types only: the library is loaded when the connection opens (`open`).
import type { BigtableOptions, CreateRulesResponse, Instance, Row } from '@google-cloud/bigtable';
import { gcpCredentials } from '@leyyo/cloud-gcp';
import {
  WidecolumnBigtableConfig,
  type WidecolumnBigtableOptions,
} from './config/bigtable.config.ts';

/**
 * The library's own options of `.native(...)`: the client options of `@google-cloud/bigtable`
 * (`authClient`, `credentials`, `keyFilename`, gRPC settings); a login given here wins over the
 * credentials of the options. The project, the app profile and the endpoint are the options'.
 */
export type WidecolumnBigtableNative = Omit<
  BigtableOptions,
  'projectId' | 'appProfileId' | 'apiEndpoint'
>;

/**
 * The setup of `WidecolumnBigtable`: `.configure(...)`, `.native(...)` with the client options of
 * `@google-cloud/bigtable`, `.attach()`.
 */
export class WidecolumnBigtableSetup extends WidecolumnSetup<
  WidecolumnBigtable,
  WidecolumnBigtableOptions,
  WidecolumnBigtableOptions,
  WidecolumnBigtableNative
> {}

/** The keys of the client's options that the options of the connection set. */
const OWN_KEYS = ['projectId', 'appProfileId', 'apiEndpoint'] as const;

/** The keys of the client's options that log in; one of them wins over the credential options. */
const LOGIN_KEYS = ['authClient', 'credentials', 'keyFilename'] as const;

/** A filter of `@google-cloud/bigtable`, in its object form. */
type Filter = Record<string, unknown> | Filter[];

/**
 * The cells of a row as `@google-cloud/bigtable` gives them with `decode: false`: the versions of
 * each, the newest first, with their timestamp in microseconds (an int64: a text, a number or a
 * `Long`).
 */
type RowData = Record<
  string,
  Record<string, { value: Uint8Array | string | number; timestamp?: unknown }[]>
>;

/** What a family keeps, read from its garbage collection rule; a field is missing for no limit. */
interface Kept {
  readonly maxVersions?: number;
  readonly ttlSeconds?: number;
}

/** What the families of a table keep, by name. */
type KeptByFamily = ReadonlyMap<string, Kept>;

/** A garbage collection rule as the admin API gives it. */
interface GcRule {
  readonly maxNumVersions?: number | null;
  readonly maxAge?: { readonly seconds?: unknown } | null;
  readonly union?: { readonly rules?: readonly GcRule[] | null } | null;
  readonly intersection?: unknown;
}

const log = logger.named('leyyo.widecolumn.WidecolumnBigtable');

/** The gRPC status codes of Google's APIs. */
const CODES: Readonly<Record<number, WidecolumnErrorClass>> = {
  1: WidecolumnUnavailableError, // cancelled
  3: WidecolumnQueryError, // invalid argument: an unknown family, a value too large
  4: WidecolumnTimeoutError, // deadline exceeded
  5: WidecolumnQueryError, // not found: an unknown table
  6: WidecolumnQueryError, // already exists
  7: WidecolumnAuthenticationError, // permission denied
  8: WidecolumnQuotaError, // resource exhausted
  9: WidecolumnQueryError, // failed precondition
  10: WidecolumnTimeoutError, // aborted: the server gave this operation up
  11: WidecolumnQueryError, // out of range
  14: WidecolumnUnavailableError, // unavailable
  16: WidecolumnAuthenticationError, // unauthenticated
};

/** The characters RE2 reads as syntax. */
const RE2_SYNTAX = /[\\^$.|?*+()[\]{}]/g;

/**
 * Google Cloud Bigtable on `@google-cloud/bigtable`:
 * `WidecolumnBigtable.create().configure(WIDECOLUMN_BIGTABLE_CONFIG).attach()` reads
 * `WIDECOLUMN_BIGTABLE_*`, `.configure({ projectId, instanceId })` takes the options. `native` is
 * the instance. A `put` is one atomic mutation of the row, with the timestamp given
 * (`timestampMs`, sent in microseconds) or the client's clock. A family keeps the versions and
 * the time to live of `createTable` as its garbage collection rule (`versions`, `age`, their
 * union); Bigtable has no time to live per write (`hasCellTtl` is `false`).
 *
 * Bigtable collects garbage when it compacts, up to a week later, so it may still give a version
 * past the number its family keeps or a cell whose time to live is over. The driver reads the
 * rules of a table once per connection (the admin API's `GetTable`) and leaves such cells out of
 * every read (`find`, `findMany`, `scan`, `findVersions`) and of the check of `putIf` and
 * `deleteIf`, by its own clock; `increment` adds in the database and may still count from a cell
 * whose time is over. A rule the driver did not write (an intersection, a nested rule) is left to
 * the database.
 */
export class WidecolumnBigtable extends WidecolumnBase<Instance, WidecolumnBigtableOptions> {
  override readonly hasTimestamps = true;
  override readonly hasVersions = true;
  override readonly hasFamilyTtl = true;
  private readonly _library: WidecolumnBigtableNative;
  /** What the families of each table keep, read once per table. */
  private readonly _kept = new Map<string, Promise<KeptByFamily>>();

  /** The setup of a Bigtable connection. */
  static create(name?: string): WidecolumnBigtableSetup {
    return new WidecolumnBigtableSetup(
      name,
      (settings, n, library, hooks) => new WidecolumnBigtable(n, settings, library, hooks),
      WidecolumnBigtableConfig,
    );
  }

  protected constructor(
    name: string,
    settings: WidecolumnSettings<WidecolumnBigtableOptions, WidecolumnBigtableOptions>,
    library: WidecolumnBigtableNative | undefined,
    hooks?: HookSet<WidecolumnHook>,
  ) {
    super('bigtable', name, settings, library, hooks);
    this._library = library ?? {};
    // Options given in code are checked at attach; a config section when it is read.
    if ('options' in settings) {
      this._checkTransport(settings.options);
    }
  }

  /**
   * The options of the config, checked by the transport policy when they are read (at start).
   * @throws {DeveloperError} `leyyo.core.transport.refused`, `leyyo.core.transport.no-reason`.
   */
  protected override toOptions(values: WidecolumnBigtableOptions): WidecolumnBigtableOptions {
    this._checkTransport(values);
    return values;
  }

  /**
   * Reports another endpoint to the transport policy of `@leyyo/core` (common-1660): the library
   * opens an `apiEndpoint`, or the `BIGTABLE_EMULATOR_HOST` it reads itself, without TLS, so it goes
   * only on loopback (the emulator) or with an exception (`insecure`). Google's own endpoint, the
   * default, has TLS and is not reported.
   * @throws {DeveloperError} `leyyo.core.transport.refused`, `leyyo.core.transport.no-reason`.
   */
  private _checkTransport(options: WidecolumnBigtableOptions): void {
    const endpoint = options.apiEndpoint ?? process.env['BIGTABLE_EMULATOR_HOST'];
    if (endpoint === undefined || endpoint === '') {
      return;
    }
    transportPolicy.check({
      kind: 'bigtable',
      name: this.name,
      address: endpoint,
      tls: 'none',
      // The library sends no login over an endpoint without TLS; the rows still travel.
      hasCredentials: false,
      insecure: options.insecure,
      setting:
        'WIDECOLUMN_BIGTABLE_API_ENDPOINT or BIGTABLE_EMULATOR_HOST (loopback only), or WIDECOLUMN_BIGTABLE_INSECURE_REASON',
    });
  }

  /** The call options of every request: the timeout of the options. */
  private get _gax(): { timeout: number } | undefined {
    const timeoutMs = this.timeoutMs;
    return timeoutMs === undefined ? undefined : { timeout: timeoutMs };
  }

  /**
   * Loads `@google-cloud/bigtable`, makes the client and checks the instance. The login is the one of `.native(...)` (`authClient`,
   * `credentials`, `keyFilename`) when it gives one, else the credentials of `@leyyo/cloud-gcp`
   * when the options name a source, else Application Default Credentials; never one on the
   * emulator (`BIGTABLE_EMULATOR_HOST`).
   * @throws {DeveloperError} `leyyo.cloud.gcp.invalid-credentials` when `credentialsJson` is not a
   * JSON object.
   */
  protected async open(): Promise<Instance> {
    const options = this.resolved();
    const { projectId, instanceId, appProfileId, apiEndpoint } = options;
    this.warnOverridden(this._library, OWN_KEYS);
    // Read by name: the library marks `credentials` and `keyFilename` deprecated, yet they still log in.
    const hasOwnLogin = LOGIN_KEYS.some(
      (i) => (this._library as Record<string, unknown>)[i] !== undefined,
    );
    const isEmulator = process.env['BIGTABLE_EMULATOR_HOST'] !== undefined;
    const login =
      hasOwnLogin || isEmulator || !gcpCredentials.hasSource(options)
        ? {}
        : {
            // google-gax nests its own google-auth-library, so the class types differ; the client is duck typed.
            authClient: (await (
              await gcpCredentials.authOf(options)
            ).getClient()) as unknown as NonNullable<BigtableOptions['authClient']>,
          };
    const client: BigtableOptions = {
      ...this._library,
      ...login,
      ...(projectId === undefined ? {} : { projectId }),
      ...(appProfileId === undefined ? {} : { appProfileId }),
      ...(apiEndpoint === undefined ? {} : { apiEndpoint }),
    };
    const { Bigtable } = await import('@google-cloud/bigtable');
    const instance = new Bigtable(client).instance(instanceId);
    try {
      await this.check(instance);
    } catch (e) {
      await closing.quietly(() => instance.bigtable.close(), {
        area: 'widecolumn',
        tech: 'bigtable',
        what: 'bigtable',
      });
      throw e;
    }
    return instance;
  }

  protected async shut(native: Instance): Promise<void> {
    this._kept.clear();
    await native.bigtable.close();
  }

  protected async check(native: Instance): Promise<void> {
    await native.getTables({ view: 'name', pageSize: 1, ...this._gaxOption() });
  }

  protected async makeTable(
    native: Instance,
    table: string,
    families: readonly WidecolumnRawFamily[],
  ): Promise<void> {
    this._kept.delete(table);
    try {
      await native.createTable(table, {
        // A cell goes when it is past the versions or past the age: their union.
        families: families.map(({ name, maxVersions, ttlSeconds }) => ({
          name,
          rule:
            ttlSeconds === undefined
              ? { versions: maxVersions }
              : { versions: maxVersions, age: { seconds: ttlSeconds }, union: true },
        })),
        ...this._gaxOption(),
      });
    } catch (e) {
      if (this._codeOf(e) !== 6) {
        throw e;
      }
    }
  }

  protected async removeTable(native: Instance, table: string): Promise<void> {
    this._kept.delete(table);
    try {
      await native.table(table).delete(this._gax);
    } catch (e) {
      if (this._codeOf(e) !== 5) {
        throw e;
      }
    }
  }

  protected async readRow(
    native: Instance,
    table: string,
    key: string,
    columns: readonly WidecolumnColumn[],
  ): Promise<WidecolumnRawRow | undefined> {
    const kept = await this._keptOf(native, table);
    const [rows] = await native.table(table).getRows({
      keys: [key],
      filter: this._filterOf(columns, 1),
      decode: false,
      ...this._gaxOption(),
    });
    const row = rows[0];
    return row === undefined ? undefined : this._rowOf(row, kept);
  }

  protected async readVersions(
    native: Instance,
    table: string,
    key: string,
    columns: readonly WidecolumnColumn[],
    maxVersions: number | undefined,
  ): Promise<WidecolumnRawVersionedRow | undefined> {
    const kept = await this._keptOf(native, table);
    const filter = this._filterOf(columns, maxVersions);
    const [rows] = await native.table(table).getRows({
      keys: [key],
      ...(filter === undefined ? {} : { filter }),
      decode: false,
      ...this._gaxOption(),
    });
    const row = rows[0];
    if (row === undefined) {
      return undefined;
    }
    const cells: WidecolumnRawVersionedRow['cells'] = {};
    for (const [family, qualifiers] of Object.entries(row.data as RowData)) {
      for (const [qualifier, versions] of Object.entries(qualifiers)) {
        const live = this._liveOf(versions, kept.get(family));
        if (live.length > 0) {
          cells[family] ??= {};
          cells[family][qualifier] = live.map((v) => ({
            value: this._bytesOf(v.value),
            timestampMs: this._msOf(v.timestamp),
          }));
        }
      }
    }
    return Object.keys(cells).length === 0 ? undefined : { key, cells };
  }

  protected override async readRows(
    native: Instance,
    table: string,
    keys: readonly string[],
    columns: readonly WidecolumnColumn[],
  ): Promise<readonly WidecolumnRawRow[]> {
    const kept = await this._keptOf(native, table);
    // One ReadRows call with the keys; a key without cells gives no row.
    const [rows] = await native.table(table).getRows({
      keys: [...keys],
      filter: this._filterOf(columns, 1),
      decode: false,
      ...this._gaxOption(),
    });
    return this._rowsOf(rows, kept);
  }

  protected async writeRow(
    native: Instance,
    table: string,
    key: string,
    cells: WidecolumnRawCells,
    write: WidecolumnRawWrite = {},
  ): Promise<void> {
    await native
      .table(table)
      .mutate({ key, data: this._dataOf(cells, write), method: 'insert' }, this._gaxOption());
  }

  protected override async writeRows(
    native: Instance,
    table: string,
    rows: readonly { readonly key: string; readonly cells: WidecolumnRawCells }[],
    write: WidecolumnRawWrite = {},
  ): Promise<void> {
    // One MutateRows call; each row's mutation is atomic, the rows are not.
    await native.table(table).mutate(
      rows.map((r) => ({ key: r.key, data: this._dataOf(r.cells, write), method: 'insert' })),
      this._gaxOption(),
    );
  }

  protected async writeRowIf(
    native: Instance,
    table: string,
    key: string,
    check: WidecolumnRawCheck,
    cells: WidecolumnRawCells,
  ): Promise<boolean> {
    // The library stamps a cell with the client's clock, and a read takes the newest one. Beside a
    // cell with a later time (a pod whose clock is ahead, a `put` with a `timestampMs` in the
    // future) the write would answer `true` and never be read, so the cells it writes over lose
    // every version from its own time on, in the same atomic mutation; the older ones stay.
    const nowMs = Date.now();
    const start = new Date(nowMs);
    const write = [
      {
        method: 'delete',
        data: [...cells].flatMap(([family, values]) =>
          [...values.keys()].map((qualifier) => ({
            column: `${family}:${qualifier}`,
            time: { start },
          })),
        ),
      },
      { method: 'insert', data: this._dataOf(cells, { timestampMs: nowMs }) },
    ];
    const filter = this._checkFilterOf(check, await this._keptOf(native, table));
    const row = native.table(table).row(key);
    if (check.value === undefined) {
      // The predicate matches when the cell exists; the cells go in only when it does not.
      const [matched] = await row.filter(filter, {
        onNoMatch: write,
        ...this._gaxOption(),
      });
      return matched !== true;
    }
    const [matched] = await row.filter(filter, {
      onMatch: write,
      ...this._gaxOption(),
    });
    return matched === true;
  }

  /** In the database: one `ReadModifyWriteRow` adds `by` to the 64-bit big-endian cell. */
  protected override async incrementCell(
    native: Instance,
    table: string,
    key: string,
    cell: { readonly family: string; readonly qualifier: string },
    by: bigint,
  ): Promise<bigint> {
    const { family, qualifier } = cell;
    if (by === 0n) {
      // A rule of 0 reaches the server as no rule at all, which it refuses: read the cell instead.
      const row = await this.readRow(native, table, key, [{ family, qualifier }]);
      return this.counterOf(row?.cells[family]?.[qualifier], family, qualifier);
    }
    let response: CreateRulesResponse[0];
    try {
      [response] = await native
        .table(table)
        .row(key)
        .createRules({ column: `${family}:${qualifier}`, increment: Number(by) }, this._gax);
    } catch (e) {
      // A cell of other than 8 bytes: Bigtable answers FAILED_PRECONDITION, mapped to
      // WidecolumnQueryError; its emulator UNKNOWN ("increment on non-64-bit value").
      if (this._codeOf(e) === 2 && e instanceof Error && e.message.includes('non-64-bit')) {
        throw WidecolumnQueryError.from(e, {
          connection: this.name,
          driver: this.tech,
          op: 'increment',
          column: `${family}:${qualifier}`,
        });
      }
      throw e;
    }
    const value = response.row?.families
      ?.find((f) => f.name === family)
      ?.columns?.find((c) => Buffer.from(c.qualifier ?? '').toString('utf8') === qualifier)
      ?.cells?.[0]?.value;
    return this.counterOf(
      value === undefined || value === null ? undefined : Uint8Array.from(Buffer.from(value)),
      family,
      qualifier,
    );
  }

  protected async removeRowIf(
    native: Instance,
    table: string,
    key: string,
    check: WidecolumnRawCheck & { readonly value: Uint8Array },
    columns: readonly WidecolumnColumn[],
  ): Promise<boolean> {
    const remove =
      columns.length === 0
        ? { method: 'delete' }
        : {
            method: 'delete',
            data: columns.map((c) =>
              c.qualifier === undefined ? c.family : `${c.family}:${c.qualifier}`,
            ),
          };
    const filter = this._checkFilterOf(check, await this._keptOf(native, table));
    const [matched] = await native
      .table(table)
      .row(key)
      .filter(filter, { onMatch: [remove], ...this._gaxOption() });
    return matched === true;
  }

  protected async removeRow(
    native: Instance,
    table: string,
    key: string,
    columns: readonly WidecolumnColumn[],
  ): Promise<void> {
    const row = native.table(table).row(key);
    if (columns.length === 0) {
      await row.delete(this._gax);
      return;
    }
    await row.deleteCells(
      columns.map((c) => (c.qualifier === undefined ? c.family : `${c.family}:${c.qualifier}`)),
      this._gax,
    );
  }

  protected async scanRows(
    native: Instance,
    table: string,
    range: WidecolumnRange,
  ): Promise<WidecolumnRawRow[]> {
    const { prefix, start, end, after, limit, columns } = range;
    // A prefix and a range would be two ranges of the library (their union), so a prefix with
    // `after` becomes one range: after the key, before the first key past the prefix.
    const isRange = start !== undefined || end !== undefined || after !== undefined;
    const last = prefix === undefined ? end : this._after(prefix);
    const kept = await this._keptOf(native, table);
    const [rows] = await native.table(table).getRows({
      ...(prefix === undefined || after !== undefined ? {} : { prefix }),
      ...(!isRange
        ? {}
        : {
            ranges: [
              {
                ...(after !== undefined
                  ? { start: { value: after, inclusive: false } }
                  : start === undefined
                    ? {}
                    : { start: { value: start, inclusive: true } }),
                ...(last === undefined ? {} : { end: { value: last, inclusive: false } }),
              },
            ],
          }),
      limit,
      filter: this._filterOf(columns, 1),
      decode: false,
      ...this._gaxOption(),
    });
    return this._rowsOf(rows, kept);
  }

  protected errorClassOf(e: unknown): WidecolumnErrorClass | undefined {
    const code = this._codeOf(e);
    return code === undefined ? undefined : CODES[code];
  }

  /** `gaxOptions` with the timeout of the connection, when it has one. */
  private _gaxOption(): { gaxOptions?: { timeout: number } } {
    return this._gax === undefined ? {} : { gaxOptions: this._gax };
  }

  /**
   * What the families of a table keep, from their garbage collection rules: read once per table
   * and connection with the admin API (`GetTable`), forgotten when the connection creates or drops
   * the table or closes. A table changed from elsewhere keeps its old rules here until then.
   * Without the right to read them (`PERMISSION_DENIED`) nothing is known, so the reads give what
   * the database gives; a warning is logged once per table.
   */
  private _keptOf(native: Instance, table: string): Promise<KeptByFamily> {
    let kept = this._kept.get(table);
    if (kept === undefined) {
      kept = this._readKept(native, table);
      this._kept.set(table, kept);
      // A failure is not kept: the next read asks again.
      kept.catch(() => this._kept.delete(table));
    }
    return kept;
  }

  /** Reads the garbage collection rules of a table: the work of `_keptOf`. */
  private async _readKept(native: Instance, table: string): Promise<KeptByFamily> {
    const kept = new Map<string, Kept>();
    try {
      const [families] = await native.table(table).getFamilies(this._gax);
      for (const family of families) {
        const rule = (family.metadata as { gcRule?: GcRule | null } | undefined)?.gcRule;
        kept.set(family.id, this._keptOfRule(rule));
      }
    } catch (e) {
      if (this._codeOf(e) !== 7) {
        throw e;
      }
      log.warn(
        'The garbage collection rules of a Bigtable table cannot be read; cells past them may be read until Bigtable compacts',
        { database: this.name, driver: this.tech, table },
      );
    }
    return kept;
  }

  /**
   * What a garbage collection rule keeps: a number of versions, an age, or the union of both (the
   * rules `createTable` writes). Any other rule (an intersection, a nested one) keeps a cell longer
   * than its parts say, so it gives no limit here and is left to the database.
   */
  private _keptOfRule(rule: GcRule | null | undefined): Kept {
    if (rule === null || rule === undefined) {
      return {};
    }
    if (typeof rule.maxNumVersions === 'number' && rule.maxNumVersions > 0) {
      return { maxVersions: rule.maxNumVersions };
    }
    if (rule.maxAge !== null && rule.maxAge !== undefined) {
      const seconds = this._int64Of(rule.maxAge.seconds);
      return Number.isFinite(seconds) && seconds > 0 ? { ttlSeconds: seconds } : {};
    }
    const parts = rule.union?.rules ?? [];
    if (parts.some((r) => r.union != null || r.intersection != null)) {
      return {};
    }
    const each = parts.map((r) => this._keptOfRule(r));
    const versions = each.flatMap((k) => (k.maxVersions === undefined ? [] : [k.maxVersions]));
    const ages = each.flatMap((k) => (k.ttlSeconds === undefined ? [] : [k.ttlSeconds]));
    return {
      ...(versions.length === 0 ? {} : { maxVersions: Math.min(...versions) }),
      ...(ages.length === 0 ? {} : { ttlSeconds: Math.min(...ages) }),
    };
  }

  /**
   * The versions of a cell (the newest first) that its family still keeps now: not past its time
   * to live by the clock of this process, and at most its number of versions.
   */
  private _liveOf<T extends { timestamp?: unknown }>(
    versions: readonly T[],
    kept: Kept | undefined,
  ): readonly T[] {
    if (kept === undefined) {
      return versions;
    }
    const { maxVersions, ttlSeconds } = kept;
    const since = ttlSeconds === undefined ? undefined : Date.now() - ttlSeconds * 1000;
    return versions
      .filter((v) => since === undefined || this._msOf(v.timestamp) > since)
      .slice(0, maxVersions);
  }

  /** A timestamp of the library (microseconds, an int64) in milliseconds. */
  private _msOf(timestamp: unknown): number {
    const micros = this._int64Of(timestamp);
    return Number.isFinite(micros) ? Math.floor(micros / 1000) : 0;
  }

  /** An int64 of the library as a number: it gives a text, a number or a `Long`; 0 when missing. */
  private _int64Of(value: unknown): number {
    if (typeof value === 'number' || typeof value === 'string') {
      return Number(value);
    }
    return typeof value === 'object' && value !== null
      ? Number((value as { toString(): string }).toString())
      : 0;
  }

  /**
   * The newest `limit` cells of every column (every cell without one), of the columns asked for
   * when there are any; `undefined` for every cell of every column.
   */
  private _filterOf(
    columns: readonly WidecolumnColumn[],
    limit: number | undefined,
  ): Filter | undefined {
    const latest: Filter[] = limit === undefined ? [] : [{ column: { cellLimit: limit } }];
    if (columns.length === 0) {
      return latest[0];
    }
    // A chain is an array; the columns are joined by interleave.
    const each = columns.map(({ family, qualifier }): Filter[] => {
      const byFamily = { family: `^${this._literal(family)}$` };
      return qualifier === undefined
        ? [byFamily]
        : [byFamily, { column: `^${this._literal(qualifier)}$` }];
    });
    const [first] = each;
    return each.length === 1 && first !== undefined
      ? [...first, ...latest]
      : [{ interleave: each }, ...latest];
  }

  /**
   * The cells of a write in the form of the library's mutations; with a timestamp, each value
   * with it in microseconds (without one the library sends the client's clock).
   */
  private _dataOf(
    cells: WidecolumnRawCells,
    write: WidecolumnRawWrite = {},
  ): Record<string, Record<string, Buffer | { value: Buffer; timestamp: number }>> {
    const { timestampMs } = write;
    const data: Record<string, Record<string, Buffer | { value: Buffer; timestamp: number }>> = {};
    for (const [family, values] of cells) {
      data[family] = {};
      for (const [qualifier, value] of values) {
        data[family][qualifier] =
          timestampMs === undefined
            ? Buffer.from(value)
            : { value: Buffer.from(value), timestamp: timestampMs * 1000 };
      }
    }
    return data;
  }

  /**
   * The predicate of a conditional write: the latest cell of the checked column, and its value when
   * the check has one. The library escapes a `Buffer` value into an RE2 pattern of its bytes, and
   * Bigtable matches a value pattern against the whole value. In a family with a time to live only
   * a cell still inside it counts, so one not yet collected reads as missing.
   */
  private _checkFilterOf(check: WidecolumnRawCheck, kept: KeptByFamily): Filter {
    const ttlSeconds = kept.get(check.family)?.ttlSeconds;
    const cell: Filter[] = [
      { family: `^${this._literal(check.family)}$` },
      { column: `^${this._literal(check.qualifier)}$` },
      ...(ttlSeconds === undefined
        ? []
        : [{ time: { start: new Date(Date.now() - ttlSeconds * 1000 + 1) } }]),
      { column: { cellLimit: 1 } },
    ];
    return check.value === undefined
      ? cell
      : [...cell, { value: { value: Buffer.from(check.value) } }];
  }

  /** A name as an RE2 pattern that matches only itself. */
  private _literal(name: string): string {
    return name.replace(RE2_SYNTAX, '\\$&');
  }

  /** The first key after every key that starts with `prefix`, as the library builds it. */
  private _after(prefix: string): string {
    const last = prefix.charCodeAt(prefix.length - 1);
    return `${prefix.slice(0, -1)}${String.fromCharCode(last + 1)}`;
  }

  /** The rows of the library as rows of the base. */
  private _rowsOf(rows: readonly Row[], kept: KeptByFamily): WidecolumnRawRow[] {
    return rows.map((r) => this._rowOf(r, kept));
  }

  /**
   * A row of the library as a row of the base: the latest live value of each cell. A row whose
   * cells are all past their time keeps its key and no cells, so a page of a scan still counts
   * the rows the database gave; the base leaves a row without cells out.
   */
  private _rowOf(row: Row, kept: KeptByFamily): WidecolumnRawRow {
    const cells: Record<string, Record<string, Uint8Array>> = {};
    for (const [family, qualifiers] of Object.entries(row.data as RowData)) {
      for (const [qualifier, versions] of Object.entries(qualifiers)) {
        const value = this._liveOf(versions, kept.get(family))[0]?.value;
        if (value === undefined) {
          continue;
        }
        cells[family] ??= {};
        cells[family][qualifier] = this._bytesOf(value);
      }
    }
    const id: unknown = row.id;
    const key = typeof id === 'string' ? id : new TextDecoder().decode(id as Uint8Array);
    return { key, cells };
  }

  /**
   * The bytes of a cell as the library gives them. With `decode: false` it still turns every cell
   * of 8 bytes into a number when the bytes hold a safe integer (`Mutation.convertFromBytes`,
   * `isPossibleNumber`), the signed big-endian 64-bit integer of a counter; those 8 bytes are
   * written back as they were.
   */
  private _bytesOf(value: string | number | Uint8Array): Uint8Array {
    if (typeof value === 'string') {
      return new TextEncoder().encode(value);
    }
    if (typeof value === 'number') {
      const bytes = new Uint8Array(8);
      new DataView(bytes.buffer).setBigInt64(0, BigInt(value), false);
      return bytes;
    }
    return new Uint8Array(value);
  }

  /**
   * The gRPC status code of an error of the library; for a failed mutation (`PartialFailureError`)
   * that of its first entry.
   */
  private _codeOf(e: unknown): number | undefined {
    if (typeof e !== 'object' || e === null) {
      return undefined;
    }
    if ('code' in e && typeof e.code === 'number') {
      return e.code;
    }
    if ('errors' in e && Array.isArray(e.errors)) {
      return this._codeOf((e.errors as unknown[])[0]);
    }
    return undefined;
  }
}
