import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

await mkdir('public/assets', { recursive: true })
await build({
  entryPoints: ['lib/local-settings.js', 'lib/editor-demo.js'],
  outdir: 'public/assets', bundle: true, splitting: true, format: 'esm',
  platform: 'browser', target: 'es2022', minify: true,
  mainFields: ['browser', 'module', 'main'],
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.svg': 'dataurl', '.png': 'dataurl', '.gif': 'dataurl', '.jpg': 'dataurl' },
})
for (const [file, entry] of [['index.html', 'local-settings'], ['editor.html', 'editor-demo']]) {
  const source = await readFile(file, 'utf8')
  await writeFile(`public/${file}`, source.replace(`./lib/${entry}.js`, `/assets/${entry}.js`))
}
console.log('Built public frontend assets. Server credentials are not part of these entrypoints.')
