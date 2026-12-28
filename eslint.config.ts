import { projectConfig } from '@leyyo/cli-eslint/project';

// The same file in every project; the rules are in @leyyo/cli-eslint.
export default projectConfig(import.meta.dirname);
