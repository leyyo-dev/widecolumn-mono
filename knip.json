{
  "$schema": "https://unpkg.com/knip@6/schema.json",
  "ignore": [
    "commands/**",
    "workspaces/*/src/gen/**",
    "workspaces/*/test/fixture/**",
    "workspaces/*/test/fixtures/real-run/**"
  ],
  "ignoreFiles": ["workspaces/*/src/leyyo/namespace.ts"],
  "ignoreBinaries": ["ffprobe", "openssl"],
  "ignoreDependencies": [
    "@asyncapi/react-component",
    "@leyyo/doc",
    "@leyyo/graphql",
    "@types/mailparser",
    "@types/smtp-server",
    "esbuild",
    "manticoresearch",
    "pg-hstore",
    "sqlite3",
    "swagger-ui-dist",
    "tedious",
    "tslib",
    "vite",
    "vitest"
  ],
  "workspaces": {
    ".": {
      "entry": ["plugins/*/bin/*.mjs"]
    },
    "workspaces/*": {
      "entry": [
        "src/**/*-main.ts",
        "src/{cli,index,main}.ts",
        "src/local/explain-hook.ts",
        "test/fixtures/*.ts",
        "test/{edge,worker}/worker.ts"
      ]
    }
  }
}
