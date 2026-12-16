import { fileURLToPath } from 'node:url';

export default {
  output: 'export',
  experimental: { useTypeScriptCli: false },
  turbopack: { root: fileURLToPath(new URL('../..', import.meta.url)) }
};
