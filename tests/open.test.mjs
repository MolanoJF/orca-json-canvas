import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import activate, { cliPath } from '../worker/main.js'

test('CLI resolves from the main macOS bundle for both helper and app processes', () => {
  const contents = '/Users/Test User/Applications/Orca.app/Contents'
  for (const executable of ['Frameworks/Orca Helper.app/Contents/MacOS/Orca Helper', 'MacOS/Orca']) {
    const runtime = { platform: 'darwin', execPath: contents + '/' + executable, env: {} }
    assert.equal(cliPath(runtime), contents + '/Resources/bin/orca')
    runtime.env.ORCA_CLI = '/custom/orca'
    assert.equal(cliPath(runtime), '/custom/orca')
  }
})

test('CLI keeps Windows and Linux install paths', () => {
  assert.equal(cliPath({ platform: 'win32', execPath: 'C:\\Orca\\Orca.exe', env: {} }),
    'C:\\Orca\\resources\\bin\\orca.exe')
  assert.equal(cliPath({ platform: 'linux', execPath: '/opt/Orca/orca', env: {} }),
    '/opt/Orca/resources/bin/orca')
})

test('canvas.open uses the editor for files and the CLI for line positions and fallback', async (t) => {
  const manifest = JSON.parse(await fs.readFile(new URL('../orca-plugin.json', import.meta.url), 'utf8'))
  assert.ok(manifest.capabilities.some(({ kind }) => kind === 'workspace:write'))
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'canvas open-')))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const note = path.join(root, 'My note.md')
  await fs.writeFile(note, 'Intro\n## Some heading\nText ^ref\n')
  const calls = []
  t.mock.method(childProcess, 'execFile', (bin, args, options, callback) => {
    calls.push(args)
    callback(null, '', '')
  })
  const handlers = new Map()
  let editor = 'available'
  activate({
    log() {},
    settings: { get: async () => '' },
    panels: { handle: (name, fn) => handlers.set(name, fn) },
    host: {
      has: (name) => name === 'workspace.list' || (name === 'editor.open' && editor !== 'missing'),
      async call(name, params) {
        if (name === 'workspace.list') return { workspaces: [{ id: 'ws', path: root }] }
        calls.push([name, params])
        if (editor === 'failed') throw new Error('Unable to open editor')
        return { opened: true }
      }
    }
  })
  const open = (subpath) => handlers.get('canvas.open')({ root, path: 'My note.md', subpath })
  const hostCall = ['editor.open', { workspaceId: 'ws', path: note }]
  const cliArgs = ['file', 'open', note, '--focus', '--json', '--worktree', 'path:' + root]
  await open()
  await open('#Missing')
  await open('#Some heading')
  await open('#^ref')
  editor = 'failed'
  await open()
  editor = 'missing'
  await open()
  assert.deepEqual(calls, [
    hostCall, hostCall,
    [...cliArgs, '--line', '2'],
    [...cliArgs, '--line', '3'],
    hostCall, cliArgs,
    cliArgs
  ])
})
