import { connections } from '@leyyo/core';
import '@leyyo/app-infra';
import { health, metrics, MetricsService } from '@leyyo/app-infra';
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
  setup: (name) => FakeDatabase.create(name).configure({}),
  bare: (name) => FakeDatabase.create(name),
  host: () => new WidecolumnHost(),
  operate: (db) => db.find('profiles', 'k1'),
  unavailable: WidecolumnUnavailableError,
  failOpen: (db, isFailing) => {
    (db as FakeDatabase).failOpen = isFailing
      ? fakeLibraryError('unavailable', 'refused')
      : undefined;
  },
  health,
  inject: (name) => InjectWidecolumn(name),
  metrics: {
    service: () => new MetricsService(),
    attach: (service) => {
      widecolumnMetrics.attach(service);
    },
    render: (service) => service.render(),
  },
  reset: () => {
    connections.$testReset();
    health.$testReset();
    // The host attaches the metrics to the service of the process; forget them on both sides.
    metrics.registry.clear();
    widecolumnMetrics.$testReset();
  },
});
