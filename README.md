# pi-tiny

A compact transcript view for [Pi](https://pi.dev/) (Pi 1.11.0 or newer). It changes display only: tool execution, model context, and saved results are untouched.

```text
▸ Read · src/index.ts:1–40 · 40 lines
▸ Search · router in src · 7 matches
▸ Edit · src/index.ts · +12 −3
▸ Run · npm test
  │ … +15 lines
  │ 12 passed
  └ 0 failed
× Run · npm run build
  └ Cannot find module 'vite' · exit 1
```

- Reads, searches, and listings show their target and result count. Edits show added/removed lines.
- Shell previews keep the end of the output. Codemode shows nested call counts by type and a short output preview. Preview rows never wrap.
- Compact previews stay inside Pi's standard tool cards. Click a finished tool in fullscreen mode to toggle its details, or press **Ctrl+O** to toggle all tools. The expanded view uses Pi's original tool renderers when available. Custom tools with their own renderers are left alone.

## Install globally

```sh
pi install git:github.com/dudong2/pi-tiny@v0.1.1
```

Run `/reload` in an open Pi session, or start a new one. To uninstall:

```sh
pi remove git:github.com/dudong2/pi-tiny@v0.1.1
```

The `/tree` filter is a separate Pi setting. Set `"treeFilterMode": "no-tools"` in `~/.pi/agent/settings.json` if you want the tree to start without tool results.

## Development

```sh
npm test
pi -e ./src/extension.ts
```
