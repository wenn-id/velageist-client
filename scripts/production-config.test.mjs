import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { resolveConfig } from 'vite'

// Reproduce a machine where the native SWC cache cannot be used.
for (const target of ['web', 'tauri']) {
  test(`${target} production config loads without SWC`, async () => {
    const hook = registerHooks({
      resolve(id, context, next) {
        if (id.includes('plugin-react-swc') || id.includes('@swc/core')) {
          throw new Error('Production attempted to load SWC')
        }
        return next(id, context)
      }
    })
    try {
      const config = await resolveConfig({ configFile: `vite.config.${target}.ts` }, 'build')
      assert.equal(config.oxc.jsx.runtime, 'automatic')
      assert.equal(config.build.outDir, `dist-${target}`)
    } finally {
      hook.deregister()
    }
  })
}
