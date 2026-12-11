# dsh-session-trash

A reversible **Session trash** for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).
Harness can archive a Session but never deletes its log; this bundle adds a
user-controlled step: archive, move the Session's log directory into a trash
directory, and keep enough metadata to put it back **byte for byte**.

Not an official DeepSeek plugin. Tested against DSH `0.2.2-rc.5`.

## Features

- **Move to trash** from a Session row's **More** (…) menu. The Session is
  archived first, then its log directory — and any persisted subagent
  descendants — moves into the trash. Running Sessions are refused.
- **Session trash** page under Settings: title, creation time, trash time, log
  size and working directory per entry, with **Restore** and **Delete
  permanently** (confirmed).
- **`session_trash` tool** for the agent: `list`, `trash`, `restore`.
  Permanent deletion stays in the settings page, behind a confirmation.
- No network access, no telemetry, no install scripts.

## Install

### From GitHub (recommended)

In **Plugins → Add plugin**, paste a pinned commit or tag:

```
github:JeffFanGit/dsh-session-trash#v0.1.0
```

or from the CLI:

```sh
dsh plugin add github:JeffFanGit/dsh-session-trash#v0.1.0
```

Tags can be moved; for a fixed install use the commit SHA that `v0.1.0` points
at (shown on the tag's page on GitHub) instead of the tag name.

The bundle needs no build step and declares no install scripts, so pnpm runs
nothing at install time.

### From a release tarball

Download `dsh-session-trash-0.1.0.tgz` from the repository's Releases page,
then use **Plugins → Add plugin** and pick the tarball (or
`dsh plugin add ./dsh-session-trash-0.1.0.tgz`).

### Discover index

The repository ships an [`index.json`](index.json) for the experimental
**custom plugin index** bundle. After enabling GitHub Pages for `main` (root),
add `https://jefffangit.github.io/dsh-session-trash/index.json` as an index source,
then install from the **Discover** tab. The index pins the exact commit of
`v0.1.0`.

### Uninstall

**Plugins** → the bundle's card → remove, or
`dsh plugin remove dsh-session-trash`. Removing the plugin does not delete the
trash directory; entries stay readable on disk.

## Use

1. **Move to trash**: Session row → **More** (…) → **Move to trash** → confirm.
   The Session disappears from the sidebar after the page reloads.
2. **Manage**: Settings → **Session trash**. **Restore** puts the files back and
   unarchives the Session; **Delete permanently** removes the entry after a
   second confirmation.
3. **Ask the agent**: `session_trash({ op: "list" })`,
   `session_trash({ op: "trash", sessionId })`,
   `session_trash({ op: "restore", id })`.

## Storage

```
~/.dsh/session-trash/<entry-id>/
  meta.json                     title, timestamps, original directories, sizes
  sessions/<session-id>/        the moved per-Session directory
```

`meta.json` is the restore contract. Deleting it by hand makes the entry
invisible to the page and leaves the moved logs behind. The trash location can
be overridden with `DSH_SESSION_TRASH_DIR`.

## Limits

- Only Sessions the current Host does not hold live can be moved. A Session open
  in **another** DSH process is not detected (single-user Desktop assumption).
- Permanent deletion bypasses the system Trash and is not recoverable.
- The Host route is owner-only and only exists in the Web/Desktop composition.
- Moving or restoring reloads the page so the sidebar stays in sync; settings
  changes are otherwise reactive.
- The plugin relies on the public services `connection.fetch`,
  `sessionPersistence.stat`, `sessionQuery.listSessions`,
  `workspaceRegistry.archiveSession`, and `tools.register`. A future DSH release
  that changes them may require an update; `engines.dsh` records the tested
  range.

## Development

```sh
node scripts/selftest.mjs
```

The self-test exercises move/restore/purge against a temporary directory and a
fake Host context; it never touches real Sessions.

## License

MIT. See [LICENSE](LICENSE).
