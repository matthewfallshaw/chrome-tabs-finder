import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { URL } from 'node:url'
import { runInNewContext } from 'node:vm'

const worker = readFileSync(
  new URL('../background_scripts/background.js', import.meta.url), 'utf8',
)

function send (msg, { profile, windows, tabs } = {}) {
  return new Promise((resolve) => {
    let receive
    const unused = { addListener () {} }
    const port = {
      onMessage: { addListener (listener) { receive = listener } },
      onDisconnect: unused,
      postMessage (text) { resolve(JSON.parse(text)) },
    }
    const chrome = {
      runtime: {
        connectNative: () => port,
        onInstalled: unused,
        onStartup: unused,
      },
      storage: { sync: { get: async () => ({ profile }) } },
      windows,
      tabs,
    }
    runInNewContext(worker, { chrome, console: { log () {} } })
    receive({ msg })
  })
}

test('focusProfile raises the last normal window without touching tabs', async () => {
  const calls = []
  const windows = {
    async getLastFocused (query) {
      calls.push([...query.windowTypes])
      return { id: 23 }
    },
    async update (id, options) {
      calls.push([id, { ...options }])
    },
  }
  const result = await send({ focusProfile: 'work' }, { profile: 'work', windows })
  assert.deepEqual(result, { reply: 'Focused window', profile: 'work' })
  assert.deepEqual(calls, [['normal'], [23, { focused: true }]])
})

test('other profiles and invalid names never look up a window', async () => {
  const result = await send({ focusProfile: 'work' }, { profile: 'home' })
  assert.equal(result.profile, 'home')
  assert.match(result.reply, /Wrong profile/)
  for (const value of ['', '  ', { profiile: 'work' }]) {
    const invalid = await send({ focusProfile: value })
    assert.match(invalid.reply, /profile name/)
  }
})

test('a profile with no normal window reports that nothing was focused', async () => {
  const windows = { getLastFocused: async () => undefined }
  const result = await send({ focusProfile: 'work' }, { profile: 'work', windows })
  assert.match(result.reply, /No normal window/)
})

test('the default profile reports a failed focus instead of success', async () => {
  const windows = {
    getLastFocused: async () => ({ id: 7 }),
    async update () { throw new Error('Window closed') },
  }
  const result = await send({ focusProfile: 'default' }, { windows })
  assert.equal(result.profile, 'default')
  assert.match(result.reply, /Window closed/)
})

test('tab searches pass the requested or default window type to Chrome', async () => {
  for (const search of [{ title: '*' }, { title: '*', windowType: 'popup' }]) {
    let query
    const tabs = {
      query (options, done) {
        query = { ...options }
        done([])
      },
    }
    await send({ focusWindowContaining: search }, { tabs })
    assert.deepEqual(query, { windowType: 'normal', ...search })
  }
})
