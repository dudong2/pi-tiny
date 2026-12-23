import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { isKnownTool, summarizeResult, toolLabel, toolTarget } from "./summary.ts";

type AssistantContent = Extract<Extract<SessionEntry, { type: "message" }>["message"], { role: "assistant" }>["content"];
type ToolCall = Extract<AssistantContent[number], { type: "toolCall" }>;
type ToolResult = Extract<Extract<SessionEntry, { type: "message" }>["message"], { role: "toolResult" }>;

export interface TurnFold {
  id: string;
  callIds: string[];
  label: string;
}

function canFoldResult(result: ToolResult): boolean {
  if (result.isError || result.content.some((block) => block.type === "image")) return false;
  const details = result.toolName === "codemode" ? result.details : undefined;
  const calls = details && typeof details === "object" && "calls" in details ? details.calls : undefined;
  return !Array.isArray(calls) || !calls.some((call) => call?.status === "error" || call?.status === "cancelled");
}

/** Project completed user turns without changing the underlying session entries. */
export function collectTurnFolds(entries: readonly SessionEntry[], cwd: string, skipLast = false): TurnFold[] {
  const groups: TurnFold[] = [];
  let turn: { id: string; calls: ToolCall[]; results: Map<string, ToolResult>; complete: boolean } | undefined;

  function finish() {
    if (!turn?.complete) return;
    const { id, calls, results } = turn;
    const members = calls.flatMap((call) => {
      const result = results.get(call.id);
      return result?.toolName === call.name && canFoldResult(result) ? [{ call, result }] : [];
    });
    if (!members.length) return;

    if (members.length === 1) {
      const [{ call, result }] = members;
      const preview = summarizeResult(call.name, call.arguments, result, { isError: false, isPartial: false });
      // A single read/search is already one row. A single shell or script can still shrink.
      if (!preview.lines.length) return;
      const detail = toolTarget(call.name, call.arguments, cwd) || preview.stat;
      groups.push({ id, callIds: [call.id], label: [toolLabel(call.name), detail].filter(Boolean).join(" · ") });
      return;
    }

    const byKind = new Map<string, number>();
    for (const { call } of members) {
      const kind = toolLabel(call.name).toLowerCase();
      byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
    }
    const counts = [...byKind].map(([kind, count]) => `${count} ${kind}`).join(", ");
    groups.push({ id, callIds: members.map(({ call }) => call.id), label: `${members.length} calls · ${counts}` });
  }

  for (const entry of entries) {
    if (entry.type !== "message") continue;
    const message = entry.message;
    if (message.role === "user") {
      finish();
      turn = { id: entry.id, calls: [], results: new Map(), complete: false };
    } else if (turn && message.role === "assistant") {
      const calls = message.content.filter((block): block is ToolCall => block.type === "toolCall");
      if (message.stopReason !== "aborted" && message.stopReason !== "error") {
        turn.calls.push(...calls.filter((call) => isKnownTool(call.name)));
      }
      turn.complete = message.stopReason === "stop" && calls.length === 0;
    } else if (turn && message.role === "toolResult") {
      turn.results.set(message.toolCallId, message);
    }
  }
  if (!skipLast) finish();
  return groups;
}
