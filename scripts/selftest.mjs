/**
 * Self-test for the Session trash operations against a temporary directory and
 * a fake Host context. Never touches real Sessions.
 *
 * Run: node scripts/selftest.mjs
 */

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TrashOps } from '../index.js'

const root = await mkdtemp(join(tmpdir(), 'session-trash-test-'))
const sessions = join(root, 'sessions', '--ws--')
const trash = join(root, 'trash')

/** One fake Session directory with a log file. */
async function makeSession(id, text) {
  const dir = join(sessions, id)
  await mkdir(dir, { recursive: true })
  const path = join(dir, 'session.v4.jsonl.zstd')
  await writeFile(path, text)
  return { dir, path }
}

const parent = await makeSession('session-parent', 'parent-log')
const child = await makeSession('session-child', 'child-log')
await mkdir(trash, { recursive: true })

const records = [
  { header: { id: 'session-parent', createdAt: 1000, cwd: '/ws' }, live: false, persisted: true },
  { header: { id: 'session-child', createdAt: 1001, cwd: '/ws', parentSession: 'session-parent' }, live: false, persisted: true },
]

const snapshots = {
  'session-parent': { location: { kind: 'jsonl', path: parent.path }, sizeBytes: 10, header: { id: 'session-parent', createdAt: 1000, cwd: '/ws' } },
  'session-child': { location: { kind: 'jsonl', path: child.path }, sizeBytes: 9, header: { id: 'session-child', createdAt: 1001, cwd: '/ws' } },
}

const archived = new Set()
const ctx = {
  sessionQuery: { listSessions: async () => records },
  sessionPersistence: { stat: async id => snapshots[id] },
  agents: { get: () => undefined },
  workspaceRegistry: {
    archiveSession: async id => { archived.add(id) },
    unarchiveSession: async id => { archived.delete(id) },
  },
}

const ops = new TrashOps(ctx, trash)
let passed = 0
async function check(name, fn) {
  try {
    await fn()
    passed += 1
    console.log(`ok ${passed} - ${name}`)
  } catch (error) {
    console.error(`not ok - ${name}`)
    throw error
  }
}

await check('list starts empty', async () => assert.deepEqual(await ops.list(), []))

// Move a parent and its persisted subagent child.
const entry = await ops.trash('session-parent', 'Parent title')
await check('trash created one entry', async () => {
  assert.equal(entry.rootSessionId, 'session-parent')
  assert.equal(entry.title, 'Parent title')
  assert.equal(entry.sessions.length, 2)
})
await check('both session directories moved', async () => {
  await assert.rejects(readFile(parent.path), { code: 'ENOENT' })
  await assert.rejects(readFile(child.path), { code: 'ENOENT' })
})
await check('root session archived', async () => assert.equal(archived.has('session-parent'), true))

const listed = await ops.list()
await check('list reports the entry', async () => {
  assert.equal(listed.length, 1)
  assert.equal(listed[0].title, 'Parent title')
  assert.equal(listed[0].sizeBytes, 19)
  assert.equal(listed[0].count, 2)
})

// Restore returns the exact bytes and unarchives.
const restored = await ops.restore(entry.id)
await check('restore returns both ids', async () => assert.deepEqual(restored, ['session-parent', 'session-child']))
await check('parent log restored byte for byte', async () => assert.equal(await readFile(parent.path, 'utf8'), 'parent-log'))
await check('child log restored byte for byte', async () => assert.equal(await readFile(child.path, 'utf8'), 'child-log'))
await check('root session unarchived', async () => assert.equal(archived.has('session-parent'), false))
await check('trash is empty again', async () => assert.deepEqual(await ops.list(), []))

// A live Session is refused and nothing moves.
records[0].live = true
await check('live session refused', async () => {
  await assert.rejects(ops.trash('session-parent', 'again'), error => error.code === 'session-active')
  assert.equal(await readFile(parent.path, 'utf8'), 'parent-log')
})
records[0].live = false

// An unknown Session is refused.
await check('unknown session refused', async () => {
  await assert.rejects(ops.trash('session-missing', 'x'), error => error.code === 'unknown-session')
})

// Purge removes the entry and its files for good.
const second = await ops.trash('session-parent', 'Delete me')
await ops.purge(second.id)
await check('purge removed the metadata', async () => {
  await assert.rejects(readFile(join(trash, second.id, 'meta.json')), { code: 'ENOENT' })
})
await check('purge removed the moved log', async () => {
  await assert.rejects(readFile(parent.path), { code: 'ENOENT' })
})

await rm(root, { recursive: true, force: true })
console.log(`\n${passed} checks passed`)
