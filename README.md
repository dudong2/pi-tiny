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
- In fullscreen, completed tool cards (including custom tools such as `todo`) fold into one `▸ Tools` card per completed turn. The summary flags failures and cancellations. User text and assistant replies stay visible. Pi draws image results separately, so image cards stay in place.
- Click `Tools` to restore the original cards in place, with native custom renderers and the compact previews for built-in tools. Click an individual card for its full output. **Ctrl+O** toggles full output for all tools; its state survives `/reload`. Resumed sessions reconstruct the folds from completed turns on the active branch.

## Install globally

```sh
pi install git:github.com/dudong2/pi-tiny@v0.3.0
```

Run `/reload` in an open Pi session, or start a new one. To uninstall:

```sh
pi remove git:github.com/dudong2/pi-tiny@v0.3.0
```

The `/tree` filter is a separate Pi setting. Set `"treeFilterMode": "no-tools"` in `~/.pi/agent/settings.json` if you want the tree to start without tool results.

## Development

```sh
npm test
pi -e ./src/extension.ts
```
