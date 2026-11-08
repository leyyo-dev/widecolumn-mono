import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DeveloperError,
  HookSet,
  sourceHooks,
  type HookTransport,
  type SourceClosed,
  type SourceOpened,
} from '@leyyo/core';
import { type WidecolumnHook, widecolumns } from '@leyyo/widecolumn';
import { WidecolumnMemory } from '@leyyo/widecolumn/testing';

/** Lets the hooks, which run after the work without being awaited, finish. */
const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** A transport that keeps what it was sent. */
function recordingTransport(sent: { channel: string; data: object }[]): HookTransport {
  return {
    send: (channel, data) => {
      sent.push({ channel, data });
      return Promise.resolve();
    },
    request: () => Promise.reject(new Error('not used')),
    consume: () => Promise.resolve(() => Promise.resolve()),
  };
}

afterEach(() => {
  widecolumns.$testReset();
  sourceHooks.$testReset();
  vi.restoreAllMocks();
});

describe('[8.1] hooks of the widecolumn connections', () => {
  it('[8.1.1] a hook object gets opened and closed with the fields of the connection', async () => {
    const opened: SourceOpened[] = [];
    const closed: SourceClosed[] = [];
    const hook: WidecolumnHook = {
      opened: (e) => {
        opened.push(e);
      },
      closed: (e) => {
        closed.push(e);
      },
    };
    widecolumns.hook(hook);
    const db = WidecolumnMemory.create('reports').configure({}).attach();
    await db.connect();
    await flush();
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({
      area: 'widecolumn',
      tech: 'memory',
      name: 'reports',
      given: 'options',
      hasNative: false,
    });
    expect(opened[0]?.driver).toMatch(/WidecolumnMemory$/);
    expect(opened[0]?.sharedWith).toBeUndefined();
    expect(Date.parse(opened[0]?.openedAt ?? '')).not.toBeNaN();
    expect(closed).toHaveLength(0);

    await db.close();
    await flush();
    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatchObject({ area: 'widecolumn', tech: 'memory', name: 'reports' });
    expect(closed[0]?.openMs).toBeGreaterThanOrEqual(0);
    expect(Date.parse(closed[0]?.closedAt ?? '')).not.toBeNaN();
  });

  it('[8.1.2] a transport gets the events on widecolumn.opened and widecolumn.closed', async () => {
    const sent: { channel: string; data: object }[] = [];
    widecolumns.hook(recordingTransport(sent));
    const db = WidecolumnMemory.create().configure({}).attach();
    await db.connect();
    await db.close();
    await flush();
    expect(sent.map((s) => s.channel)).toEqual(['widecolumn.opened', 'widecolumn.closed']);
    expect(sent[0]?.data).toMatchObject({ area: 'widecolumn', tech: 'memory', name: 'main' });
    expect(sent[1]?.data).toMatchObject({ area: 'widecolumn', tech: 'memory', name: 'main' });
  });

  it('[8.1.3] without a hook nothing is built', async () => {
    // Since @leyyo/core 4.1.92 the base asks the set whether a hook would take the event
    // (`isIdle`), so the view is read; what must not happen is an event being emitted.
    const emit = vi.spyOn(HookSet.prototype as unknown as { _emit: () => void }, '_emit');
    const db = WidecolumnMemory.create().configure({}).attach();
    await db.connect();
    await db.close();
    await flush();
    expect(emit).not.toHaveBeenCalled();
  });

  it('[8.1.4] a failing hook or transport fails neither connect nor close', async () => {
    widecolumns.hook({
      opened: () => {
        throw new Error('hook down');
      },
      closed: () => Promise.reject(new Error('hook down')),
    });
    widecolumns.hook({
      send: () => Promise.reject(new Error('transport down')),
      request: () => Promise.reject(new Error('not used')),
      consume: () => Promise.resolve(() => Promise.resolve()),
    });
    const db = WidecolumnMemory.create().configure({}).attach();
    await expect(db.connect()).resolves.toBeUndefined();
    expect(db.isConnected).toBe(true);
    await expect(db.close()).resolves.toBeUndefined();
    await flush();
  });

  it('[8.1.5] $testReset forgets the hooks', async () => {
    const opened: SourceOpened[] = [];
    widecolumns.hook({ opened: (e) => void opened.push(e) });
    widecolumns.$testReset();
    const db = WidecolumnMemory.create().configure({}).attach();
    await db.connect();
    await flush();
    expect(opened).toHaveLength(0);
  });
});

describe('[8.2] hooks of one connection', () => {
  /** A hook that keeps the names of the connections it was told about, by event. */
  const recorder = (): { events: string[]; hook: WidecolumnHook } => {
    const events: string[] = [];
    return {
      events,
      hook: {
        opened: (e) => void events.push(`opened:${e.name}`),
        closed: (e) => void events.push(`closed:${e.name}`),
      },
    };
  };

  it('[8.2.1] a connection with a hook of its own sends to it, not to the pool hook', async () => {
    const area = recorder();
    const own = recorder();
    widecolumns.hook(area.hook);
    const db = WidecolumnMemory.create('reports').configure({}).hook(own.hook).attach();
    await db.connect();
    await db.close();
    await flush();
    expect(own.events).toEqual(['opened:reports', 'closed:reports']);
    expect(area.events).toEqual([]);
  });

  it('[8.2.2] another connection without hooks of its own still sends to the pool hook', async () => {
    const area = recorder();
    const own = recorder();
    widecolumns.hook(area.hook);
    const reports = WidecolumnMemory.create('reports').configure({}).hook(own.hook).attach();
    const main = WidecolumnMemory.create().configure({}).attach();
    await reports.connect();
    await main.connect();
    await flush();
    expect(own.events).toEqual(['opened:reports']);
    expect(area.events).toEqual(['opened:main']);
  });

  it('[8.2.3] a pool hook with override takes the events and the own hook is skipped', async () => {
    const area = recorder();
    const own = recorder();
    widecolumns.hook(area.hook, { override: true });
    const db = WidecolumnMemory.create('reports').configure({}).hook(own.hook).attach();
    await db.connect();
    await db.close();
    await flush();
    expect(area.events).toEqual(['opened:reports', 'closed:reports']);
    expect(own.events).toEqual([]);
  });

  it('[8.2.4] a hook of every data source reaches a widecolumn connection', async () => {
    const every = recorder();
    sourceHooks.hook(every.hook);
    const db = WidecolumnMemory.create().configure({}).attach();
    await db.connect();
    await db.close();
    await flush();
    expect(every.events).toEqual(['opened:main', 'closed:main']);
  });

  it('[8.2.5] .hook(...) may be called several times; each hook gets the events', async () => {
    const first = recorder();
    const second = recorder();
    const db = WidecolumnMemory.create().configure({}).hook(first.hook).hook(second.hook).attach();
    await db.connect();
    await flush();
    expect(first.events).toEqual(['opened:main']);
    expect(second.events).toEqual(['opened:main']);
  });

  it('[8.2.6] .hook(...) after attach is refused', () => {
    const setup = WidecolumnMemory.create().configure({});
    setup.attach();
    let code: string | undefined;
    try {
      setup.hook(recorder().hook);
    } catch (e) {
      code = e instanceof DeveloperError ? e.code : undefined;
    }
    expect(code).toBe('leyyo.widecolumn.attached');
  });
});
