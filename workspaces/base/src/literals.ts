// The literals of the package get their FQNs here (the literal files hold only their
// lists): their texts are under these FQNs, and they are `literal` stereotypes.
import { defineLiteral } from '@leyyo/core';
import { WidecolumnConnectionScopeItems } from './widecolumn-connection-scope.ts';
import { FQN } from './leyyo/namespace.ts';

defineLiteral(WidecolumnConnectionScopeItems, FQN.of('WidecolumnConnectionScope'));
