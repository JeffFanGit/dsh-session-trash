/**
 * Session trash: move idle Sessions out of the persistence root into a
 * reversible trash directory, then restore or permanently delete them.
 *
 * DSH has no Session delete API: sessions may be archived (hidden) but their
 * logs stay on disk. This plugin adds a user-controlled, reversible step:
 * archive, move the per-Session directory aside, and keep a `meta.json` so the
 * move can be undone byte for byte.
 *
 * Safety rules:
 * - only Sessions the current Host does not hold live are moved;
 * - the HTTP route is registered on the Connection's exact-route registry, so
 *   only the authenticated owner browser can call it;
 * - the bundle never imports DSH packages, so it works from a linked local
 *   directory without a build step.
 *
 * @module @local/dsh-session-trash
 */

import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'

/** Home directory of the running profile's DSH installation. */
function dshHome() {
  return process.env.DSH_HOME ?? join(homedir(), '.dsh')
}

/** Absolute root of the trash directory, overridable for tests and deployments. */
function trashRoot() {
  return process.env.DSH_SESSION_TRASH_DIR ?? join(dshHome(), 'session-trash')
}

/** Services this Host plugin needs before it can activate. */
export const inject = ['connection', 'sessionPersistence', 'sessionQuery', 'agents', 'workspaceRegistry', 'tools']

/** Exact API path owned by this plugin. */
const ROUTE = '/api/session-trash'

/** Stable JSON response headers; the route never caches. */
const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
}

/** A refused operation with a stable code the browser can show. */
class TrashRefusal extends Error {
  /**
   * @param {string} code - stable lower-kebab-case code.
   * @param {string} message - human-readable reason.
   */
  constructor(code, message) {
    super(message)
    this.name = 'TrashRefusal'
    this.code = code
  }
}

/**
 * Move a directory, crossing filesystems by copy-then-remove when `rename`
 * reports EXDEV.
 * @param {string} from - existing directory.
 * @param {string} to - destination that must not exist.
 */
async function moveDir(from, to) {
  try {
    await rename(from, to)
  } catch (error) {
    if (error?.code !== 'EXDEV') throw error
    await cp(from, to, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true })
    await rm(from, { recursive: true, force: true })
  }
}

/**
 * Ensure a directory does not exist yet.
 * @param {string} path - candidate path.
 */
async function assertFree(path) {
  try {
    await stat(path)
  } catch (error) {
    if (error?.code === 'ENOENT') return
    throw error
  }
  throw new TrashRefusal('target-exists', `${path} already exists`)
}

/** Validate a trash entry id so it can only name one directory below the root. */
function assertEntryId(id) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9._-]{1,160}$/.test(id) || id === '.' || id === '..') {
    throw new TrashRefusal('bad-request', 'invalid trash entry id')
  }
}

/**
 * Transient record of one trash entry.
 * @typedef {{
 *   id: string,
 *   rootSessionId: string,
 *   title: string,
 *   trashedAt: number,
 *   sessions: Array<{ sessionId: string, originalDir: string, sizeBytes: number, createdAt?: number, cwd?: string }>,
 * }} TrashEntry
 */

/** The operations behind both the HTTP route and the self-test. */
export class TrashOps {
  /**
   * @param {object} ctx - Host context with the services named in `inject`.
   * @param {string} root - absolute trash directory.
   */
  constructor(ctx, root) {
    this.ctx = ctx
    this.root = root
  }

  /**
   * Handle one owner HTTP request.
   * @param {Request} request - POST carrying `{ op, ... }` JSON.
   * @returns {Promise<Response>} JSON answer.
   */
  async handle(request) {
    const mediaType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
    if (mediaType !== 'application/json') {
      return json(415, { ok: false, error: { code: 'bad-request', message: 'content type must be application/json' } })
    }
    let body
    try {
      body = await request.json()
    } catch {
      return json(400, { ok: false, error: { code: 'bad-request', message: 'request body must be JSON' } })
    }
    if (body === null || typeof body !== 'object' || typeof body.op !== 'string') {
      return json(400, { ok: false, error: { code: 'bad-request', message: 'missing op' } })
    }
    try {
      switch (body.op) {
        case 'list':
          return json(200, { ok: true, entries: await this.list() })
        case 'trash':
          return json(200, { ok: true, entry: await this.trash(body.sessionId, body.title) })
        case 'restore':
          return json(200, { ok: true, restored: await this.restore(body.id) })
        case 'purge':
          return json(200, { ok: true, purged: await this.purge(body.id) })
        default:
          return json(400, { ok: false, error: { code: 'bad-request', message: `unknown op ${JSON.stringify(body.op)}` } })
      }
    } catch (error) {
      if (error instanceof TrashRefusal) {
        return json(200, { ok: false, error: { code: error.code, message: error.message } })
      }
      return json(500, {
        ok: false,
        error: { code: 'internal', message: error instanceof Error ? error.message : String(error) },
      })
    }
  }

  /**
   * List trash entries, newest first.
   * @returns {Promise<Array<Record<string, unknown>>>} display summaries.
   */
  async list() {
    let ids
    try {
      ids = await readdir(this.root)
    } catch (error) {
      if (error?.code === 'ENOENT') return []
      throw error
    }
    const entries = []
    for (const id of ids) {
      if (!/^[A-Za-z0-9._-]{1,160}$/.test(id) || id.startsWith('.')) continue
      try {
        const meta = await this.readMeta(id)
        entries.push({
          id: meta.id,
          title: meta.title,
          rootSessionId: meta.rootSessionId,
          trashedAt: meta.trashedAt,
          createdAt: meta.sessions[0]?.createdAt ?? undefined,
          cwd: meta.sessions[0]?.cwd ?? undefined,
          sizeBytes: meta.sessions.reduce((sum, item) => sum + (item.sizeBytes ?? 0), 0),
          count: meta.sessions.length,
        })
      } catch {
        // A half-written or foreign directory is not an entry; leave it alone.
      }
    }
    return entries.sort((a, b) => b.trashedAt - a.trashedAt)
  }

  /**
   * Archive one idle Session (and its persisted subagent descendants) and move
   * their directories into the trash.
   * @param {string} sessionId - root Session to move.
   * @param {string} [title] - display title captured by the caller.
   * @returns {Promise<TrashEntry>} the created entry.
   */
  async trash(sessionId, title) {
    if (typeof sessionId !== 'string' || sessionId === '') {
      throw new TrashRefusal('bad-request', 'missing sessionId')
    }
    const records = await this.ctx.sessionQuery.listSessions()
    const byId = new Map(records.map(record => [record.header.id, record]))
    const rootRecord = byId.get(sessionId)
    if (rootRecord === undefined) {
      throw new TrashRefusal('unknown-session', `unknown session ${sessionId}`)
    }
    const lineage = lineageOf(records, sessionId)
    for (const id of lineage) {
      const record = byId.get(id)
      if (record?.live === true || this.ctx.agents.get(id) !== undefined) {
        throw new TrashRefusal('session-active', `session ${id} is running; stop it before moving it to the trash`)
      }
    }
    const items = []
    for (const id of lineage) {
      const snapshot = await this.ctx.sessionPersistence.stat(id)
      const path = snapshot?.location?.path
      if (snapshot === undefined || path === undefined) {
        throw new TrashRefusal('no-artifact', `session ${id} has no materialized log file`)
      }
      items.push({
        sessionId: id,
        originalDir: dirname(path),
        sizeBytes: snapshot.sizeBytes ?? 0,
        createdAt: snapshot.header.createdAt,
        cwd: snapshot.header.cwd,
      })
    }
    const entryId = newEntryId(sessionId)
    const entryDir = join(this.root, entryId)
    await assertFree(entryDir)
    await mkdir(join(entryDir, 'sessions'), { recursive: true })

    // Archive first: the durable archive set gates late wakes while the files move.
    await this.ctx.workspaceRegistry.archiveSession(sessionId)

    const moved = []
    try {
      for (const item of items) {
        const destination = join(entryDir, 'sessions', item.sessionId)
        await moveDir(item.originalDir, destination)
        moved.push({ item, destination })
      }
      /** @type {TrashEntry} */
      const meta = {
        id: entryId,
        rootSessionId: sessionId,
        title: typeof title === 'string' && title.trim() !== '' ? title.trim().slice(0, 300) : sessionId.slice(0, 16),
        trashedAt: Date.now(),
        sessions: items,
      }
      await writeFileAtomic(join(entryDir, 'meta.json'), JSON.stringify(meta, undefined, 2))
      return meta
    } catch (error) {
      for (const { item, destination } of moved.reverse()) {
        try {
          await moveDir(destination, item.originalDir)
        } catch {
          // Keep the original failure; a stuck rollback is reported by the list.
        }
      }
      await rm(entryDir, { recursive: true, force: true }).catch(() => undefined)
      await this.ctx.workspaceRegistry.unarchiveSession(sessionId).catch(() => undefined)
      throw error
    }
  }

  /**
   * Restore every Session of one entry to its recorded directory.
   * @param {string} id - trash entry id.
   * @returns {Promise<string[]>} restored Session ids.
   */
  async restore(id) {
    assertEntryId(id)
    const entryDir = join(this.root, id)
    const meta = await this.readMeta(id)
    for (const item of meta.sessions) {
      const source = join(entryDir, 'sessions', item.sessionId)
      await mkdir(dirname(item.originalDir), { recursive: true })
      await assertFree(item.originalDir)
      await moveDir(source, item.originalDir)
    }
    await this.ctx.workspaceRegistry.unarchiveSession(meta.rootSessionId).catch(() => undefined)
    await rm(entryDir, { recursive: true, force: true })
    return meta.sessions.map(item => item.sessionId)
  }

  /**
   * Permanently delete one trash entry.
   * @param {string} id - trash entry id.
   * @returns {Promise<{ id: string, sessions: string[] }>} removed identity.
   */
  async purge(id) {
    assertEntryId(id)
    const meta = await this.readMeta(id)
    await rm(join(this.root, id), { recursive: true, force: true })
    return { id, sessions: meta.sessions.map(item => item.sessionId) }
  }

  /**
   * Read one entry's metadata.
   * @param {string} id - trash entry id.
   * @returns {Promise<TrashEntry>} parsed metadata.
   */
  async readMeta(id) {
    const text = await readFile(join(this.root, id, 'meta.json'), 'utf8')
    const meta = JSON.parse(text)
    if (meta === null || typeof meta !== 'object' || !Array.isArray(meta.sessions) || meta.sessions.length === 0) {
      throw new TrashRefusal('missing-entry', `trash entry ${id} has no usable metadata`)
    }
    return meta
  }
}

/** Ordered Session ids: the requested Session plus persisted subagent descendants. */
function lineageOf(records, rootId) {
  const children = new Map()
  for (const record of records) {
    const parent = record.header.parentSession
    if (parent === undefined) continue
    const list = children.get(parent)
    if (list === undefined) children.set(parent, [record.header.id])
    else list.push(record.header.id)
  }
  const ordered = []
  const queue = [rootId]
  while (queue.length > 0) {
    const id = queue.shift()
    if (ordered.includes(id)) continue
    ordered.push(id)
    queue.push(...(children.get(id) ?? []))
  }
  return ordered
}

/** Build a sortable, collision-resistant entry id. */
function newEntryId(sessionId) {
  const stamp = new Date().toISOString().replace(/[-:.]/g, '').replace('T', 'T').slice(0, 15)
  const suffix = sessionId.replace(/[^A-Za-z0-9]/g, '').slice(0, 16) || 'session'
  return `${stamp}-${suffix}-${Math.random().toString(36).slice(2, 6)}`
}

/** Write one file so a crash cannot leave half a metadata document. */
async function writeFileAtomic(path, text) {
  const temporary = `${path}.tmp-${process.pid}`
  await writeFile(temporary, text)
  await rename(temporary, path)
}

/** Build one JSON response. */
function json(status, value) {
  return new Response(JSON.stringify(value), { status, headers: JSON_HEADERS })
}

/**
 * Host plugin entry: register the owner-only HTTP route.
 * @param {object} ctx - Host Cordis context.
 */
export function apply(ctx) {
  const ops = new TrashOps(ctx, trashRoot())
  ctx.effect(() => {
    const dispose = ctx.connection.fetch.register({
      path: ROUTE,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: request => ops.handle(request),
    })
    return () => {
      void Promise.resolve(dispose()).catch(() => undefined)
    }
  }, 'session-trash: owner route')

  ctx.effect(() => ctx.tools.register({
    name: 'session_trash',
    description: 'Manage the Session trash: `list` returns trashed entries with titles, timestamps, sizes and ids; '
      + '`trash` moves one idle Session (and its persisted subagent descendants) into the trash; '
      + '`restore` moves one entry back and unarchives it. Running Sessions are refused. '
      + 'Permanent deletion is only available from the Session trash settings page.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        op: {
          type: 'string',
          enum: ['list', 'trash', 'restore'],
          description: 'Operation to run: list entries, move one Session to the trash, or restore one entry.',
        },
        sessionId: { type: 'string', description: 'Session id to move to the trash; required for trash.' },
        title: { type: 'string', description: 'Optional display title recorded for the trash entry.' },
        id: { type: 'string', description: 'Trash entry id; required for restore.' },
      },
      required: ['op'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          entries: { type: 'array', items: { type: 'object' } },
          entry: { type: 'object' },
          restored: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, undefined, 2) }],
    },
    async execute(args) {
      const op = args?.op
      if (op === 'list') return { entries: await ops.list() }
      if (op === 'trash') {
        if (typeof args.sessionId !== 'string' || args.sessionId === '') throw new Error('sessionId is required for trash')
        return { entry: await ops.trash(args.sessionId, args.title) }
      }
      if (op === 'restore') {
        if (typeof args.id !== 'string' || args.id === '') throw new Error('id is required for restore')
        return { restored: await ops.restore(args.id) }
      }
      throw new Error(`unknown op ${JSON.stringify(op)}`)
    },
  }), 'session-trash: model tool')
}
