// 中継サーバー（src/relay）を 1 つのファイルにまとめる。Vercel の関数 apps/web/api/server.js が読み込む
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const at = (path) => fileURLToPath(new URL(path, import.meta.url));

await build({
  entryPoints: [at('../src/relay/vercel.ts')],
  outfile: at('../../web/.server/index.js'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  // CommonJS のライブラリが使う require を用意する
  banner: { js: "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);" },
  logLevel: 'info',
});
