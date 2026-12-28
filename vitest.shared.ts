import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';
import { defaultServerConditions, type Plugin } from 'vite';
import { defineConfig, type ViteUserConfig } from 'vitest/config';

// Vite 8's Oxc transformer only transforms legacy (experimentalDecorators) decorators; it leaves
// standard TC39 decorators as they are and Node cannot run them.
// So .ts files are transformed with esbuild, which supports TC39 decorators.
const tc39Decorators: Plugin = {
  name: 'leyyo:tc39-decorators',
  enforce: 'pre',
  async transform(code, id) {
    if (!id.endsWith('.ts') || id.includes('/node_modules/')) {
      return null;
    }
    const result = await transform(code, {
      loader: 'ts',
      format: 'esm',
      target: 'es2025',
      sourcemap: true,
      // Keep function and class names (FQNs and error messages rely on them).
      keepNames: true,
      sourcefile: id,
      tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } },
    });
    return { code: result.code, map: result.map };
  },
};

/** The parts of a package.json read here. */
interface PackageJson {
  readonly name?: string;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
}

/** The package.json of every folder in `folder`, relative to the root. */
function packagesIn(folder: string): PackageJson[] {
  const url = new URL(`${folder}/`, import.meta.url);
  if (!fs.existsSync(url)) {
    return [];
  }
  return fs
    .readdirSync(url, { withFileTypes: true })
    .map((d) => new URL(`${d.name}/package.json`, url))
    .filter((f) => fs.existsSync(f))
    .map((f) => JSON.parse(fs.readFileSync(f, 'utf8')) as PackageJson);
}

/**
 * The installed leyyo packages that import a package of this repository (`@leyyo/outbox` in the
 * repository of `@leyyo/queue`), directly or through another one. They run through Vite, so they
 * reach the same source module as the tests; loaded by Node, they would follow the source
 * condition into a .ts file whose decorators Node cannot run.
 */
function dependents(): string[] {
  const own = new Set(packagesIn('workspaces').map((p) => p.name));
  const installed = packagesIn('node_modules/@leyyo').filter((p) => !own.has(p.name));
  const found = new Set<string>();
  for (let size = -1; size !== found.size;) {
    size = found.size;
    for (const { name, dependencies, peerDependencies } of installed) {
      const needs = Object.keys({ ...dependencies, ...peerDependencies });
      if (name !== undefined && needs.some((n) => own.has(n) || found.has(n))) {
        found.add(name);
      }
    }
  }
  return [...found];
}

/** What a config tests: test files and the files counted in coverage, relative to its folder. */
interface LeyyoTestFiles {
  readonly include: readonly string[];
  readonly coverage: readonly string[];
}

/**
 * The Vitest config of the root and of every workspace: TC39 decorators through esbuild, and
 * packages from their source (`--mode dist`: from the built dist/ output).
 */
export function defineLeyyoConfig(files: LeyyoTestFiles): ReturnType<typeof defineConfig> {
  return defineConfig(({ mode }): ViteUserConfig => {
    // The conditions Node itself has, so a test loads the file an application loads: without the
    // bundler's `module` (the AWS SDK points it at files Node cannot load), with `module-sync`.
    const server = [...defaultServerConditions.filter((c) => c !== 'module'), 'module-sync'];
    const conditions = mode === 'dist' ? server : ['@leyyo/widecolumn-mono', ...server];
    return {
      oxc: false,
      plugins: [tc39Decorators],
      resolve: { conditions },
      ssr: { resolve: { conditions, externalConditions: conditions } },
      test: {
        include: [...files.include],
        exclude: ['**/node_modules/**', '**/dist/**', '**/src/assets/**'],
        // Console output only for failing tests; stdout is silenced in vitest.setup.ts.
        silent: 'passed-only',
        setupFiles: [fileURLToPath(new URL('vitest.setup.ts', import.meta.url))],
        server: { deps: { inline: dependents() } },
        reporters: ['tree'],
        environment: 'node',
        globals: false,
        restoreMocks: true,
        // Tests of internal modules read it: under `dist` the package is the built copy.
        env: { LEYYO_TEST_MODE: mode === 'dist' ? 'dist' : 'source' },
        // Some tests run a whole TypeScript program or a server; 5 s time out under load.
        testTimeout: 30_000,
        coverage: {
          provider: 'v8',
          include: [...files.coverage],
          // `main.ts` only starts an application; what it starts is tested through its own modules.
          exclude: ['**/src/assets/**', '**/src/main.ts'],
          reporter: ['text', 'html', 'lcov'],
          thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 },
        },
      },
    };
  });
}
