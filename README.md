# pi-tiny

A compact transcript view for [Pi](https://pi.dev/) (Pi 1.11.0 or newer). It changes display only: tool execution, model context, and saved results are untouched.

```text
▸ read · src/index.ts:1–40 · 40 lines
▸ grep · router in src · 7 matches
▸ edit · src/index.ts · +12 −3
▸ bash · npm test
  │ … +15 lines
  │ 12 passed
  └ 0 failed
× bash · npm run build
  └ Cannot find module 'vite' · exit 1
```

- Running tools use Pi’s native renderer when available, including live output and shell elapsed time. Finished cards and summaries use the original tool names. Reads, searches, and listings show their target and result count. Edits show added/removed lines.
- Shell previews keep the end of the output. Codemode shows nested call counts by type and a short output preview. Preview rows never wrap.
- In fullscreen, each consecutive batch of tool cards (including `todo`) becomes its own `▸ Tools` card once the turn finishes. User text and assistant commentary stay in order between batches. Neutral summaries show per-tool counts and any failures or cancellations; individual cards use their own status colors. Image cards stay in place.
- Click `Tools` to show indented tool cards one blank line below the summary card. The summary card stays visible, and each tool keeps its native custom display or compact preview. Click an individual card for its full output. **Ctrl+O** toggles full output for all tools; its state survives `/reload`. Resumed sessions reconstruct the folds from completed turns on the active branch.

## Install globally

```sh
pi install git:github.com/dudong2/pi-tiny@v0.3.7
```

Run `/reload` in an open Pi session, or start a new one. To uninstall:

```sh
pi remove git:github.com/dudong2/pi-tiny@v0.3.7
```

For a conversation-first transcript, set `"hideThinkingBlock": true` in `~/.pi/agent/settings.json`. Pi Tiny omits even the placeholder for hidden thinking; **Ctrl+T** still toggles thinking without changing model reasoning. The separate `"treeFilterMode": "no-tools"` setting opens `/tree` without tool results.

## Development

```sh
npm test
pi -e ./src/extension.ts
```
