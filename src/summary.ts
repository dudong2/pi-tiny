import { stripVTControlCharacters } from "node:util";

export interface ContentBlock {
  type: string;
  text?: string;
}

interface Result {
  content: readonly ContentBlock[];
  details?: unknown;
}

export interface PreviewLine {
  text: string;
  tone?: "error" | "muted";
}

export interface ResultSummary {
  stat?: string;
  lines: PreviewLine[];
}

type Fields = Record<string, unknown>;

const labels = new Map([
  ["read", "Read"],
  ["edit", "Edit"],
  ["write", "Write"],
  ["bash", "Run"],
  ["powershell", "Run"],
  ["grep", "Search"],
  ["find", "Find"],
  ["ls", "List"],
  ["codemode", "Code"],
  ["session_query", "History"],
]);

const scriptHeader = /^Script (completed|failed)\r?\nWall time [\d.]+ seconds\r?\nOutput:\r?\n$/;
const readFooter = /\n\n\[(?:\d+ more lines in file|Showing lines \d+-\d+ of \d+(?: \([^\n]*? limit\))?)\. Use offset=\d+ to continue\.\]$/;
const listFooter = /\n\n\[(?:\d+ (?:results|entries) limit reached|[^\n]*?B limit reached)[^\n]*\]$/;

function fields(value: unknown): Fields {
  return value !== null && typeof value === "object" ? value as Fields : {};
}

function string(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export type ToolOutcome = "ok" | "failed" | "cancelled";

/** Use the same outcome for the fold count and the original tool card. */
export function toolOutcome(name: string, details: unknown, isError: boolean): ToolOutcome {
  const data = fields(details);
  // Some custom tools (including todo) report a domain error in details.
  if (isError || string(data.error).trim()) return "failed";
  const calls = name === "codemode" && Array.isArray(data.calls) ? data.calls : [];
  if (calls.some((call) => fields(call).status === "error")) return "failed";
  if (calls.some((call) => fields(call).status === "cancelled")) return "cancelled";
  return "ok";
}

function integer(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function normalize(text: string): string {
  return stripVTControlCharacters(text).replace(/\r\n/g, "\n").replace(/\t/g, "   ")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, " ");
}

function oneLine(text: string): string {
  return normalize(text).replace(/\s+/g, " ").trim();
}

function plural(count: number, singular: string, pluralForm = `${singular}s`, more = false): string {
  return `${count}${more ? "+" : ""} ${count === 1 && !more ? singular : pluralForm}`;
}

function logicalLines(text: string): string[] {
  return text ? text.replace(/\n$/, "").split("\n") : [];
}

function pathLabel(path: string, cwd: string): string {
  const prefix = cwd.endsWith("/") || cwd.endsWith("\\") ? cwd : cwd + (cwd.includes("\\") ? "\\" : "/");
  return oneLine(cwd && path.startsWith(prefix) ? path.slice(prefix.length) : path);
}

export function isKnownTool(name: string): boolean {
  return labels.has(name);
}

export function toolLabel(name: string): string {
  return labels.get(name) ?? oneLine(name);
}

export function toolTarget(name: string, rawArgs: unknown, cwd: string): string {
  const args = fields(rawArgs);
  const path = pathLabel(string(args.path), cwd);
  switch (name) {
    case "codemode": return "";
    case "bash":
    case "powershell": {
      const command = normalize(string(args.command)).trim();
      const first = command.indexOf("\n");
      return first < 0 ? command : `${command.slice(0, first).trimEnd()} …`;
    }
    case "read": {
      const offset = integer(args.offset) || 1;
      const limit = integer(args.limit);
      if (!path) return "";
      if (limit) return `${path}:${offset}${limit > 1 ? `–${offset + limit - 1}` : ""}`;
      return offset > 1 ? `${path}:${offset}+` : path;
    }
    case "grep":
    case "find": {
      const pattern = oneLine(string(args.pattern));
      return [pattern, path && pattern ? `in ${path}` : path].filter(Boolean).join(" ");
    }
    case "ls": return path || ".";
    case "session_query": return oneLine(string(args.text) || string(args.mode));
    default: return path || oneLine(string(args.query) || string(args.url) || string(args.command));
  }
}

export function resultText(content: readonly ContentBlock[]): string {
  return normalize(content.flatMap((block) => block.type === "text" ? [block.text ?? ""] : []).join("\n"));
}

function outputRows(text: string, keep: "head" | "tail", maxRows = 3): PreviewLine[] {
  const lines = text.split("\n").map((line) => line.trimEnd());
  while (lines.length && !lines.at(-1)) lines.pop();
  const start = lines.findIndex((line) => line !== "");
  if (start < 0) return [];
  const available = lines.length - start;
  if (available <= maxRows) return lines.slice(start).map((line) => ({ text: line }));
  const keepRows = maxRows - 1;
  const hidden: PreviewLine = { text: `… +${available - keepRows} lines`, tone: "muted" };
  if (!keepRows) return [hidden];
  return keep === "head"
    ? [...lines.slice(start, start + keepRows).map((line) => ({ text: line })), hidden]
    : [hidden, ...lines.slice(-keepRows).map((line) => ({ text: line }))];
}

function editStat(details: Fields): string | undefined {
  const patch = string(details.patch);
  const usePatch = /^@@ /m.test(patch);
  let added = 0, removed = 0, inHunk = false;
  for (const line of logicalLines(usePatch ? patch : string(details.diff))) {
    if (usePatch && line.startsWith("@@ ")) inHunk = true;
    if (usePatch && /^diff --git /.test(line)) inHunk = false;
    if (usePatch ? inHunk && line.startsWith("+") : /^\+\s*\d+ /.test(line)) added++;
    if (usePatch ? inHunk && line.startsWith("-") : /^-\s*\d+ /.test(line)) removed++;
  }
  return added || removed ? `+${added} −${removed}` : undefined;
}

function codeStats(calls: readonly Fields[]): string | undefined {
  if (!calls.length) return undefined;
  const kinds = new Map<string, number>();
  for (const call of calls) {
    const label = labels.get(string(call.name));
    const kind = label && label !== "History" ? label.toLowerCase() : "other";
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
  }
  const shown = [...kinds].slice(0, 3).map(([kind, count]) => `${count} ${kind}`);
  if (kinds.size > 3) shown.push("…");
  const failed = calls.filter((call) => call.status === "error").length;
  const running = calls.filter((call) => call.status === "running").length;
  return `${plural(calls.length, "call")} (${shown.join(", ")})${failed ? ` · ${failed} failed` : ""}${running ? ` · ${running} running` : ""}`;
}

function errorText(name: string, text: string): string {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  if (name === "codemode") {
    const lastError = lines.findLastIndex((line) => line.startsWith("Script error:"));
    if (lastError >= 0) {
      return lines[lastError].slice("Script error:".length).trim() || lines[lastError + 1] || "Script failed";
    }
  }
  if (name === "bash" || name === "powershell") {
    const last = lines.at(-1);
    if (last && /^Command exited with code -?\d+$/.test(last) && lines.length > 1) {
      return `${lines.at(-2)} · ${last.replace("Command exited with code ", "exit ")}`;
    }
    return last || "Command failed";
  }
  return lines[0] || "Tool failed";
}

export function summarizeResult(
  name: string,
  rawArgs: unknown,
  result: Result,
  { isError, isPartial }: { isError: boolean; isPartial: boolean },
): ResultSummary {
  const details = fields(result.details);
  const truncation = fields(details.truncation);
  const [first, ...rest] = result.content;
  const content = name === "codemode" && first?.type === "text" && scriptHeader.test(first.text ?? "")
    ? rest : result.content;
  const text = resultText(content);
  const calls = name === "codemode" && Array.isArray(details.calls) ? details.calls.map(fields) : [];
  const stat = codeStats(calls);
  if (isError) return { stat, lines: [{ text: errorText(name, text), tone: "error" }] };

  const failed = calls.findLast((call) => call.status === "error" && typeof call.error === "string" && call.error);
  const codeError = failed
    ? { text: `${toolLabel(string(failed.name))}: ${errorText(string(failed.name), normalize(string(failed.error)))}`, tone: "error" as const }
    : undefined;
  if (name === "codemode") {
    const rows: PreviewLine[] = [];
    if (isPartial && stat) rows.push({ text: stat, tone: "muted" });
    if (codeError) rows.push(codeError);
    rows.push(...outputRows(text, "head", 3 - rows.length));
    return { stat, lines: rows };
  }
  if (name === "bash" || name === "powershell") {
    const preview = typeof truncation.content === "string" ? normalize(truncation.content) : text;
    return { stat: truncation.truncated ? "output truncated" : undefined, lines: outputRows(preview, "tail") };
  }
  if (isPartial) return { lines: [] };

  switch (name) {
    case "read": {
      const images = result.content.filter((block) => block.type === "image").length;
      if (images) return { stat: plural(images, "image"), lines: [] };
      const count = integer(truncation.outputLines) ?? logicalLines(text.replace(readFooter, "")).length;
      return { stat: `${plural(count, "line")}${truncation.truncated ? " shown" : ""}`, lines: [] };
    }
    case "grep": {
      const content = typeof truncation.content === "string" ? normalize(truncation.content) : text;
      // In native grep output, match rows use colons and context rows use hyphens.
      const lines = logicalLines(content);
      const count = lines.filter((line) => /^.+?([:-])\d+\1 /.exec(line)?.[1] === ":").length;
      return { stat: plural(count, "match", "matches", Boolean(details.matchLimitReached || truncation.truncated)), lines: [] };
    }
    case "find":
    case "ls": {
      const payload = typeof truncation.content === "string" ? normalize(truncation.content) : text.replace(listFooter, "");
      const empty = /^(?:No files found matching pattern|\(empty directory\))$/.test(payload);
      const count = empty ? 0 : logicalLines(payload).filter(Boolean).length;
      const more = Boolean(details.resultLimitReached || details.entryLimitReached || truncation.truncated);
      return { stat: name === "ls" ? plural(count, "entry", "entries", more) : plural(count, "result", "results", more), lines: [] };
    }
    case "edit": return { stat: editStat(details) ?? "done", lines: [] };
    case "write": {
      const content = string(fields(rawArgs).content);
      return { stat: `${plural(logicalLines(content).length, "line")} written`, lines: [] };
    }
    default: return { lines: outputRows(text, "head") };
  }
}
