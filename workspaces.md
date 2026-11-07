# Workspaces

Written:

- @leyyo/widecolumn (base, with the memory database)
- @leyyo/widecolumn-cassandra (also ScyllaDB, Amazon Keyspaces, Azure Cosmos DB for Apache
  Cassandra, DataStax Astra)
- @leyyo/widecolumn-bigtable (Google Cloud Bigtable)
- @leyyo/widecolumn-hbase (Apache HBase, over its REST server)
- @leyyo/widecolumn-azure (Azure Table Storage, also Azure Cosmos DB for Table)

Later, when a project needs them:

- @leyyo/widecolumn-aliyun (Alibaba Cloud Tablestore, on `tablestore`)
- a native ScyllaDB driver (`scylladb-javascript-driver`), once it is stable; `-cassandra` covers
  ScyllaDB until then

Not here: DynamoDB is a document store (leyyo/document-mono), Accumulo and Hypertable have no
Node.js client.
