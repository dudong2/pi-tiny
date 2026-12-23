import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { collectTurnFolds } from "../src/turn-folds.ts";

const text = (value: string) => ({ type: "text", text: value });
const thinking = (value: string) => ({ type: "thinking", thinking: value });
const user = (id = "u") => ({ id, type: "message", message: { role: "user", content: "User question" } });
const call = (id: string, name: string, args = {}) => ({ type: "toolCall", id, name, arguments: args });
const assistant = (stopReason: string, ...content: unknown[]) => ({ type: "message", message: { role: "assistant", content, stopReason } });
const result = (id: string, name: string, content = [text("out")], isError = false, details?: unknown) => ({
  type: "message", message: { role: "toolResult", toolCallId: id, toolName: name, content, isError, details },
});
const final = assistant("stop", text("Final response"));
const folds = (entries: unknown[], skipLast = false) => collectTurnFolds(entries as SessionEntry[], "/repo", skipLast);

test("completion combines tool calls in display order, even if parallel results settle out of order", () => {
  const entries = [user(), assistant("toolUse", text("First update"), call("r", "read"), call("g", "grep")),
    result("g", "grep"), result("r", "read"), assistant("toolUse", thinking("Internal note"), text("   "), call("b", "bash")), result("b", "bash"), final];
  const copy = structuredClone(entries);
  assert.deepEqual(folds(entries), [{ id: "u:r", callIds: ["r", "g", "b"], label: "3 calls · 1 read, 1 grep, 1 bash" }]);
  assert.deepEqual(entries, copy, "projection must not modify saved messages");
});

test("a group counts each exact tool name instead of grouping aliases", () => {
  const names = ["bash", "powershell", "session_query", "mcp__local__Lookup"];
  const entries = [user(), assistant("toolUse", ...names.map((name, i) => call(String(i), name))),
    ...names.map((name, i) => result(String(i), name)), final];
  assert.equal(folds(entries)[0]?.label, "4 calls · 1 bash, 1 powershell, 1 session_query, 1 mcp__local__Lookup");
});

test("visible assistant commentary splits tool batches inside the same completed turn", () => {
  const entries = [user(), assistant("toolUse", call("a", "read")), result("a", "read"),
    assistant("toolUse", text("I found the problem."), call("b", "edit")), result("b", "edit"),
    assistant("toolUse", thinking("Internal note"), call("c", "todo")), result("c", "todo"),
    assistant("toolUse", text("Now I will test it."), call("d", "bash")), result("d", "bash"), final];
  assert.deepEqual(folds(entries).map(({ id, callIds }) => [id, callIds]), [
    ["u:a", ["a"]], ["u:b", ["b", "c"]], ["u:d", ["d"]],
  ]);
  assert.deepEqual(folds(entries.slice(0, -1)), [], "even separate batches wait for turn completion");
});

test("only visible custom messages split tool batches", () => {
  const entries = [user(), assistant("toolUse", call("a", "todo")), result("a", "todo"),
    { type: "custom_message", display: false }, assistant("toolUse", call("b", "todo")), result("b", "todo"),
    { type: "custom_message", display: true }, assistant("toolUse", call("c", "todo")), result("c", "todo"), final];
  assert.deepEqual(folds(entries).map((group) => group.callIds), [["a", "b"], ["c"]]);
});

test("incomplete and interrupted user turns aren't grouped", () => {
  const prefix = [user(), assistant("toolUse", call("a", "read"), call("b", "read")), result("a", "read"), result("b", "read")];
  assert.deepEqual(folds(prefix), []);
  assert.deepEqual(folds([...prefix, assistant("aborted")]), []);
  assert.deepEqual(folds([...prefix, final], true), []);
  assert.deepEqual(folds([...prefix, final, user("u2")], true).map((group) => group.id), ["u:a"]);
});

test("custom tools and failures fold; images and tools without results do not", () => {
  const entries = [user(), assistant("toolUse", ...[
    ["err", "bash"], ["image", "read"], ["partial", "read"], ["form", "question"],
    ["nested", "codemode"], ["a", "read"], ["b", "ls"],
  ].map(([id, name]) => call(id, name))), result("err", "bash", [text("exit 1")], true),
  result("image", "read", [{ type: "image", text: "" }]), result("form", "question", [text("no answer")], false, { error: "no answer" }),
  result("nested", "codemode", [text("output")], false, { calls: [{ status: "error" }] }),
  result("a", "read"), result("b", "ls"), final];
  assert.deepEqual(folds(entries), [
    { id: "u:err", callIds: ["err"], warning: "1 failed", label: "bash" },
    { id: "u:form", callIds: ["form", "nested", "a", "b"], warning: "2 failed", label: "4 calls · 1 question, 1 codemode, 1 read, 1 ls" },
  ]);
});

test("even one completed tool gets a turn fold, including todo", () => {
  const one = (name: string, value: string, args = {}, details?: unknown) => folds([
    user(), assistant("toolUse", call("a", name, args)), result("a", name, [text(value)], false, details), final,
  ]);
  assert.deepEqual(one("read", "source text"), [{ id: "u:a", callIds: ["a"], label: "read · 1 line" }]);
  assert.deepEqual(one("bash", ""), [{ id: "u:a", callIds: ["a"], label: "bash" }]);
  assert.deepEqual(one("todo", "task created"), [{ id: "u:a", callIds: ["a"], label: "todo" }]);
  assert.deepEqual(one("bash", "ok", { command: "git status" }), [{ id: "u:a", callIds: ["a"], label: "bash · git status" }]);
  assert.deepEqual(one("codemode", "ok", {}, { calls: [{ name: "read", status: "ok" }] }), [
    { id: "u:a", callIds: ["a"], label: "codemode · 1 call (1 read)" },
  ]);
  assert.deepEqual(one("codemode", "ok", {}, { calls: [{ name: "read", status: "cancelled" }] }), [
    { id: "u:a", callIds: ["a"], label: "codemode · 1 call (1 read)", warning: "1 cancelled" },
  ]);
});

test("a compacted replay fragment without a visible user anchor doesn't fold", () => {
  assert.deepEqual(folds([assistant("toolUse", call("a", "bash")), result("a", "bash"), final]), []);
});
