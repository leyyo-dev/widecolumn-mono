import { guardSuite } from '@leyyo/test/vitest';

guardSuite(1, '@leyyo/widecolumn-cassandra', () => import('@leyyo/widecolumn-cassandra'));
