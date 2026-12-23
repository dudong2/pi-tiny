import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { collectTurnFolds } from "../src/turn-folds.ts";

const text = (value: string) => ({ type: "text", text: value });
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
    result("g", "grep"), result("r", "read"), assistant("toolUse", text("Second update"), call("b", "bash")), result("b", "bash"), final];
  const copy = structuredClone(entries);
  assert.deepEqual(folds(entries), [{ id: "u", callIds: ["r", "g", "b"], label: "3 calls · 1 read, 1 search, 1 run" }]);
  assert.deepEqual(entries, copy, "projection must not modify saved messages");
});

test("incomplete and interrupted user turns aren't grouped", () => {
  const prefix = [user(), assistant("toolUse", call("a", "read"), call("b", "read")), result("a", "read"), result("b", "read")];
  assert.deepEqual(folds(prefix), []);
  assert.deepEqual(folds([...prefix, assistant("aborted")]), []);
  assert.deepEqual(folds([...prefix, final], true), []);
  assert.deepEqual(folds([...prefix, final, user("u2")], true).map((group) => group.id), ["u"]);
});

test("failed, missing, image, and custom results don't disappear in a group", () => {
  const entries = [user(), assistant("toolUse", ...[
    ["err", "bash"], ["image", "read"], ["partial", "read"], ["form", "question"],
    ["nested", "codemode"], ["a", "read"], ["b", "ls"],
  ].map(([id, name]) => call(id, name))), result("err", "bash", [text("exit 1")], true),
  result("image", "read", [{ type: "image", text: "" }]), result("form", "question"),
  result("nested", "codemode", [text("output")], false, { calls: [{ status: "error" }] }),
  result("a", "read"), result("b", "ls"), final];
  assert.deepEqual(folds(entries).map((group) => group.callIds), [["a", "b"]]);
});

test("single tools fold only when they have preview rows to save", () => {
  const one = (name: string, value: string, args = {}, details?: unknown) => folds([
    user(), assistant("toolUse", call("a", name, args)), result("a", name, [text(value)], false, details), final,
  ]);
  assert.deepEqual(one("read", "source text"), []);
  assert.deepEqual(one("bash", ""), []);
  assert.deepEqual(one("bash", "ok", { command: "git status" }), [{ id: "u", callIds: ["a"], label: "Run · git status" }]);
  assert.deepEqual(one("codemode", "ok", {}, { calls: [{ name: "read", status: "ok" }] }), [
    { id: "u", callIds: ["a"], label: "Code · 1 call (1 read)" },
  ]);
});

test("a compacted replay fragment without a visible user anchor doesn't fold", () => {
  assert.deepEqual(folds([assistant("toolUse", call("a", "bash")), result("a", "bash"), final]), []);
});
