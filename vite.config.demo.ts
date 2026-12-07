import { createRequire } from 'node:module'
import path from 'node:path'
import { defineConfig } from 'vite'
import pkg from './package.json' with { type: 'json' }

const require = createRequire(import.meta.url)
const materialIconsDir = path.join(
  path.dirname(require.resolve('material-icon-theme/package.json')),
  'icons'
)

// SWC-free Vite 8 config (uses Vite 8's native Oxc TSX/JSX transform) so demo launches
// reliably on Windows machines where @swc/core rejects inherited user-folder ACLs.
export default defineConfig({
  root: './',
  base: '/',
  oxc: {
    jsx: {
      runtime: 'automatic'
    }
  },
  resolve: {
    alias: {
      '@/': `${path.resolve(__dirname, 'src/renderer')}/`,
      '@renderer/': `${path.resolve(__dirname, 'src/renderer')}/`,
      '@shared/': `${path.resolve(__dirname, 'src/shared')}/`,
      '@material-icons/': `${materialIconsDir}/`
    }
  },
  define: {
    'import.meta.env.PACKAGE_VERSION': JSON.stringify(pkg.version)
  },
  server: {
    port: 5180,
    strictPort: true,
    watch: {
      ignored: ['**/src-tauri/**']
    }
  }
})
