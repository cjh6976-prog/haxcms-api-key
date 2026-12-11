import { build } from 'esbuild'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'

await mkdir('public/assets', { recursive: true })
const review = process.env.HAX_PUBLIC_REVIEW !== 'false'
await build({
  entryPoints: [review ? 'lib/review-settings.js' : 'lib/local-settings.js', 'lib/editor-demo.js'],
  outdir: 'public/assets', bundle: true, splitting: true, format: 'esm',
  platform: 'browser', target: 'es2022', minify: true,
  mainFields: ['browser', 'module', 'main'],
  define: { 'process.env.NODE_ENV': '"production"', __HAX_REVIEW__: String(review) },
  loader: { '.svg': 'dataurl', '.png': 'dataurl', '.gif': 'dataurl', '.jpg': 'dataurl' },
})
// Iconsets resolve SVGs relative to their bundled module at runtime.
for (const packageName of ['simple-icon', 'hax-iconset']) {
  await cp(`node_modules/@haxtheweb/${packageName}/lib/svgs`, 'public/assets/svgs', { recursive: true })
}
for (const directory of ['icons', 'locales']) {
  await cp(`vendor/passkey-demo/${directory}`, `public/assets/${directory}`, { recursive: true })
}
for (const [file, entry] of [['index.html', 'local-settings'], ['editor.html', 'editor-demo']]) {
  const source = await readFile(file, 'utf8')
  await writeFile(`public/${file}`, source.replace(`./lib/${entry}.js`, `/assets/${entry === 'local-settings' && review ? 'review-settings' : entry}.js`))
}
console.log('Built public frontend assets. Server credentials are not part of these entrypoints.')
