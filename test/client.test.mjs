import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('client module registers its three slots and initial page tree renders', async () => {
  let definition
  globalThis.window = { __ModuleLoader__: { load(value) { definition = value } } }
  const code = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  // Execute the plain browser factory body through the module loader contract.
  const run = new Function('window', code)
  run(globalThis.window)
  assert.equal(definition.id, '@local/dsh-fang')
  const React = {
    createElement(type, props, ...children) {
      return { type, props, children }
    },
    useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] },
    useEffect() {},
    useMemo(fn) { return fn() },
  }
  const module = definition.factory((name) => {
    if (name === 'react') return React
    throw new Error(`unexpected require: ${name}`)
  })
  const registrations = []
  module.apply({
    connection: { rpc: { call: async () => ({ ok: true, value: {} }) } },
    slots: {
      inject(name, callback) { callback() },
      register(options, component) {
        registrations.push({ options, component })
        return () => {}
      },
    },
  })
  assert.deepEqual(
    registrations.map((item) => `${item.options.name}:${item.options.key ?? item.options.id}`),
    ['sidebar.panellist:fang', 'main:fang', 'conversation.input.dock:fang-identity'],
  )

  const page = registrations.find((item) => item.options.name === 'main').component
  const tree = page({})
  assert.equal(tree.props.className, 'fang-page')
  assert.ok(JSON.stringify(tree.children).includes('Fang'))
  assert.ok(JSON.stringify(tree.children).includes('正在读取 Fang 状态'))
  const icon = registrations.find((item) => item.options.name === 'sidebar.panellist').component
  assert.equal(icon({ size: 18, active: false }).type, 'svg')
})
