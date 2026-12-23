import assert from "node:assert/strict";
import { test } from "node:test";
import { resultText, summarizeResult, toolOutcome, toolTarget } from "../src/summary.ts";

function summary(name: string, text: string, details?: unknown, args = {}, isError = false, isPartial = false) {
  return summarizeResult(name, args, { content: [{ type: "text", text }], details }, { isError, isPartial });
}

const rowText = (result: ReturnType<typeof summary>) => result.lines.map((line) => line.text);

test("targets show read ranges and both parts of a search", () => {
  assert.equal(toolTarget("read", { path: "/repo/src/index.ts", offset: 5, limit: 3 }, "/repo"), "src/index.ts:5–7");
  assert.equal(toolTarget("read", { path: "/repo2/src/index.ts", offset: 5 }, "/repo"), "/repo2/src/index.ts:5+");
  assert.equal(toolTarget("grep", { pattern: "router", path: "/repo/src" }, "/repo"), "router in src");
  assert.equal(toolTarget("bash", { command: "node <<'JS'\nlong payload\nJS" }, "/repo"), "node <<'JS' …");
});

test("reads count returned lines, not notices or file contents", () => {
  const read = summary("read", "first\n\nthird\n\n[12 more lines in file. Use offset=4 to continue.]");
  assert.deepEqual(read, { stat: "3 lines", lines: [] });
  assert.equal(summary("read", "truncated", { truncation: { truncated: true, outputLines: 1 } }).stat, "1 line shown");
  const image = summarizeResult("read", {}, { content: [{ type: "image" }] }, { isError: false, isPartial: false });
  assert.equal(image.stat, "1 image");
});

test("grep distinguishes matches, context, and truncation", () => {
  const text = "src/a.ts:1: a match\nsrc/a.ts-2- something:1: context\nsrc/b.ts:11: other match\n\n[2 matches limit reached.]";
  assert.deepEqual(summary("grep", text, { matchLimitReached: 2 }), { stat: "2+ matches", lines: [] });
  assert.equal(summary("grep", "No matches found").stat, "0 matches");
});

test("list and find previews count entries or results", () => {
  assert.equal(summary("ls", "a/\nb\n\n[2 entries limit reached. Use limit=4 for more]", { entryLimitReached: 2 }).stat, "2+ entries");
  assert.equal(summary("ls", "(empty directory)").stat, "0 entries");
  assert.equal(summary("find", "src/index.ts").stat, "1 result");
  assert.equal(summary("find", "No files found matching pattern").stat, "0 results");
});

test("edit counts actual patch additions/deletions, including lines beginning with signs", () => {
  const patch = "--- a.ts\n+++ a.ts\n@@ -1 +1,2 @@\n-before\n+++new-content\n+another\n";
  assert.equal(summary("edit", "done", { patch }).stat, "+2 −1");
  assert.equal(summary("edit", "done", { diff: "  2 before\n- 3 old\n+ 3 new" }).stat, "+1 −1");
  assert.equal(summary("write", "wrote test.ts", {}, { content: "one\ntwo\n" }).stat, "2 lines written");
});

test("shell previews keep the tail and cap the total body rows at three", () => {
  assert.deepEqual(rowText(summary("bash", "one\ntwo\nthree\n\nfour\nfive\n")), ["… +4 lines", "four", "five"]);
  assert.deepEqual(rowText(summary("bash", "1\n2\n3")), ["1", "2", "3"]);
  assert.deepEqual(rowText(summary("bash", "", {}, {}, false, true)), []);
  assert.deepEqual(rowText(summary("bash", "long\nstatus", { truncation: { content: "tail", truncated: true } })), ["tail"]);
});

test("codemode summarizes nested calls and strips its header before previewing output", () => {
  const details = { calls: [{ name: "read", status: "ok" }, { name: "read", status: "ok" }, { name: "grep", status: "ok" }] };
  const result = summarizeResult("codemode", { code: "do not show" }, {
    content: [{ type: "text", text: "Script completed\nWall time 0.1 seconds\nOutput:\n" }, { type: "text", text: "one\ntwo\nthree\nfour" }], details,
  }, { isError: false, isPartial: false });
  assert.equal(result.stat, "3 calls (2 read, 1 grep)");
  assert.deepEqual(rowText(result), ["one", "two", "… +2 lines"]);
});

test("nested names keep underscores and case without merging shell tools", () => {
  const calls = ["bash", "powershell", "mcp__local__Lookup"].map((name) => ({ name, status: "ok" }));
  assert.equal(summary("codemode", "", { calls }).stat, "3 calls (1 bash, 1 powershell, 1 mcp__local__Lookup)");
  assert.equal(summary("codemode", "", { calls: [{ name: "session_query", status: "ok" }] }).stat, "1 call (1 session_query)");
});

test("a nested failure is shown even when the script catches it; live rows stay bounded", () => {
  const details = { calls: [{ name: "read", status: "error", error: "not found" }, { name: "grep", status: "running" }] };
  const result = summary("codemode", "one\ntwo\nthree\nfour", details, {}, false, true);
  assert.deepEqual(rowText(result), ["2 calls (1 read, 1 grep) · 1 failed · 1 running", "read: not found", "… +4 lines"]);
  assert.equal(result.lines[1]?.tone, "error");
});

test("errors stay one row and preserve useful messages", () => {
  assert.deepEqual(summary("bash", "progress\nmodule not found\n\nCommand exited with code 1", {}, {}, true).lines, [
    { text: "module not found · exit 1", tone: "error" },
  ]);
  assert.deepEqual(rowText(summary("codemode", "progress\nScript error:\nInvalid input\nstack trace", {}, {}, true)), ["Invalid input"]);
  assert.deepEqual(rowText(summary("read", "File not found\nstack trace", {}, {}, true)), ["File not found"]);
});

test("card status includes native errors, custom domain errors, and nested script failures", () => {
  assert.equal(toolOutcome("bash", undefined, true), "failed");
  assert.equal(toolOutcome("todo", { error: "Task not found" }, false), "failed");
  assert.equal(toolOutcome("codemode", { calls: [null, { status: "ok" }, { status: "error" }] }, false), "failed");
  assert.equal(toolOutcome("codemode", { calls: [{ status: "cancelled" }] }, false), "cancelled");
  assert.equal(toolOutcome("codemode", { calls: [{ status: "ok" }] }, false), "ok");
});

test("escape sequences and control characters do not reach previews", () => {
  assert.equal(resultText([{ type: "text", text: "\x1b[32mok\x1b[0m\r\n\x07next\tline" }]), "ok\n next   line");
});
