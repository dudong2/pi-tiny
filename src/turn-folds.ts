import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { summarizeResult, toolLabel, toolTarget } from "./summary.ts";

type AssistantContent = Extract<Extract<SessionEntry, { type: "message" }>["message"], { role: "assistant" }>["content"];
type ToolCall = Extract<AssistantContent[number], { type: "toolCall" }>;
type ToolResult = Extract<Extract<SessionEntry, { type: "message" }>["message"], { role: "toolResult" }>;

export interface TurnFold {
  id: string;
  callIds: string[];
  label: string;
  warning?: string;
}

function outcome(result: ToolResult): "failed" | "cancelled" | "ok" {
  if (result.isError) return "failed";
  const details = result.details;
  if (!details || typeof details !== "object") return "ok";
  // Some custom tools (including todo) report a domain error in details.
  if ("error" in details && typeof details.error === "string" && details.error.trim()) return "failed";
  const calls = result.toolName === "codemode" && "calls" in details ? details.calls : undefined;
  if (Array.isArray(calls)) {
    if (calls.some((call) => call?.status === "error")) return "failed";
    if (calls.some((call) => call?.status === "cancelled")) return "cancelled";
  }
  return "ok";
}

/** Project completed user turns without changing the underlying session entries. */
export function collectTurnFolds(entries: readonly SessionEntry[], cwd: string, skipLast = false): TurnFold[] {
  const groups: TurnFold[] = [];
  let turn: { id: string; batches: ToolCall[][]; batch: ToolCall[]; results: Map<string, ToolResult>; complete: boolean } | undefined;

  function separate() {
    if (turn?.batch.length) {
      turn.batches.push(turn.batch);
      turn.batch = [];
    }
  }

  type Member = { call: ToolCall; result: ToolResult };
  function addGroup(turnId: string, members: Member[]) {
    if (!members.length) return;

    let failed = 0, cancelled = 0;
    const byKind = new Map<string, number>();
    for (const { call, result } of members) {
      const status = outcome(result);
      if (status === "failed") failed++;
      if (status === "cancelled") cancelled++;
      const kind = toolLabel(call.name).toLowerCase();
      byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
    }
    const warning = [failed ? `${failed} failed` : "", cancelled ? `${cancelled} cancelled` : ""].filter(Boolean).join(" · ");
    const group = {
      id: `${turnId}:${members[0].call.id}`,
      callIds: members.map(({ call }) => call.id),
      ...(warning ? { warning } : {}),
    };
    if (members.length === 1) {
      const [{ call, result }] = members;
      const preview = summarizeResult(call.name, call.arguments, result, { isError: result.isError, isPartial: false });
      const detail = toolTarget(call.name, call.arguments, cwd) || preview.stat;
      groups.push({ ...group, label: [toolLabel(call.name), detail].filter(Boolean).join(" · ") });
      return;
    }
    const counts = [...byKind].map(([kind, count]) => `${count} ${kind}`).join(", ");
    groups.push({ ...group, label: `${members.length} calls · ${counts}` });
  }

  function finish() {
    if (!turn?.complete) return;
    separate();
    for (const calls of turn.batches) {
      let members: Member[] = [];
      for (const call of calls) {
        const result = turn.results.get(call.id);
        // Image cards and tools without results remain at their position in the transcript.
        if (!result || result.content.some((block) => block.type === "image")) {
          addGroup(turn.id, members);
          members = [];
        } else members.push({ call, result });
      }
      addGroup(turn.id, members);
    }
  }

  for (const entry of entries) {
    if (entry.type === "compaction" || entry.type === "branch_summary" || (entry.type === "custom_message" && entry.display)) separate();
    if (entry.type !== "message") continue;
    const message = entry.message;
    if (message.role === "user") {
      finish();
      turn = { id: entry.id, batches: [], batch: [], results: new Map(), complete: false };
    } else if (turn && message.role === "assistant") {
      // Pi displays assistant prose before the tool cards from the same message.
      // Thinking blocks are not dialogue and must not create a new group.
      if (message.content.some((block) => block.type === "text" && block.text.trim())) separate();
      const calls = message.content.filter((block): block is ToolCall => block.type === "toolCall");
      if (message.stopReason !== "aborted" && message.stopReason !== "error") turn.batch.push(...calls);
      turn.complete = message.stopReason === "stop" && calls.length === 0;
    } else if (turn && message.role === "toolResult") {
      turn.results.set(message.toolCallId, message);
    } else if (message.role === "bashExecution" || (message.role === "custom" && message.display)) separate();
  }
  if (!skipLast) finish();
  return groups;
}
