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
  // The shared suite expects an open at bootstrap: the fake driver opens on its first call otherwise.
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
  reset: () => {
    connections.$testReset();
    // Forgets the metrics; they are created again at their first use.
    widecolumnMetrics.$testReset();
  },
});
