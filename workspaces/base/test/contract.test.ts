import { connections } from '@leyyo/core';
import {
  InjectWidecolumn,
  WidecolumnHost,
  widecolumnMetrics,
  widecolumns,
  WidecolumnUnavailableError,
} from '@leyyo/widecolumn';
import { dataSourceContractSuite } from '@leyyo/test/vitest';
import { FakeDatabase, fakeLibraryError } from './fake.ts';

// The contract of a data source area (the leyyo `dsr` rule), through the fake driver.
dataSourceContractSuite(9, {
  area: 'widecolumn',
  tech: 'fake',
  pool: widecolumns,
  // The contract opens every connection at bootstrap: eager; `lazy` tests the open on the first
  // call (dsr.3.8), widecolumn-t134 and widecolumn-t135 what is the area's own.
  setup: (name) => FakeDatabase.create(name).configure({ eager: true }),
  bare: (name) => FakeDatabase.create(name),
  host: () => new WidecolumnHost(),
  operate: (db) => db.find('profiles', 'k1'),
  unavailable: WidecolumnUnavailableError,
  failOpen: (db, isFailing) => {
    (db as FakeDatabase).failOpen = isFailing
      ? fakeLibraryError('unavailable', 'refused')
      : undefined;
  },
  drop: (db, isDropped) => {
    (db as FakeDatabase).isDropped = isDropped;
  },
  inject: (name) => InjectWidecolumn(name),
  infra: true,
  lazy: {
    setup: (name) => FakeDatabase.create(name).configure({}),
    native: (db) => db.native,
    hold: (db) => {
      let release = (): void => undefined;
      (db as FakeDatabase).openGate = new Promise((resolve) => {
        release = resolve;
      });
      return () => {
        release();
      };
    },
  },
  reset: () => {
    connections.$testReset();
    // Forgets the metrics; they are created again at their first use.
    widecolumnMetrics.$testReset();
  },
});
