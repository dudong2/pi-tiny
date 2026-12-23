import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Box, Container, MouseRegion, Spacer, Text, TruncatedText, truncateToWidth, visibleWidth, type Component } from "@earendil-works/pi-tui";
import { hasCompactPreview, resultText, summarizeResult, toolNameText, toolOutcome, toolTarget, type ToolOutcome } from "./summary.ts";
import { collectTurnFolds, type TurnFold } from "./turn-folds.ts";

// Only the wrapped component, not our frame, is an upstream renderer's lastComponent.
class Slot extends Container {
  original?: Component;
}

// An unpainted gutter keeps the card background inset and lets Pi route mouse coordinates through the padding.
class NestedCard extends Box {
  private inset = 0;

  constructor(child: Component) {
    super(0, 0);
    this.addChild(child);
  }

  override render(width: number): readonly string[] {
    const inset = Math.max(0, Math.min(3, Math.floor((width - 4) / 2)));
    if (inset !== this.inset) {
      this.inset = inset;
      this.setPaddingX(inset);
    }
    return super.render(width);
  }
}

class CompactHeader {
  readonly title: string;
  readonly stat: string;

  constructor(title: string, stat: string) {
    this.title = title;
    this.stat = stat;
  }

  invalidate() {}

  render(width: number): string[] {
    const statWidth = visibleWidth(this.stat);
    // Leave useful room for the title at very narrow widths; otherwise keep the count visible.
    const title = statWidth && width - statWidth >= 16 ? truncateToWidth(this.title, width - statWidth) : this.title;
    return new TruncatedText(title + this.stat).render(width);
  }
}

interface RenderPass {
  isPartial: boolean;
  expanded: boolean;
  hideDetails: boolean;
  nested: boolean;
  card?: Box;
  nativeCard?: Box;
}

function detailCard(component: Component, pass?: RenderPass): Component {
  return pass?.nested ? new NestedCard(component) : component;
}

type Fold = TurnFold & { open: boolean };

export default function (pi: ExtensionAPI) {
  type Resolver = Parameters<ExtensionAPI["registerToolRenderer"]>[0];
  type Renderers = NonNullable<ReturnType<Resolver>>;
  type CallRenderer = NonNullable<Renderers["renderCall"]>;
  type Theme = Parameters<CallRenderer>[1];
  type RenderContext = Parameters<CallRenderer>[2];

  const groups = new Map<string, Fold>();
  const groupsByCall = new Map<string, Fold>();
  const redrawByCall = new Map<string, () => void>();
  let ui: ExtensionContext["ui"] | undefined;
  // Pi's saved setting covers the default. The CLI can override it for one invocation.
  const tuiModeFlag = process.argv.lastIndexOf("--tui-mode");
  const tuiModeOverride = tuiModeFlag < 0 ? undefined : process.argv[tuiModeFlag + 1];
  const canFold = () => !!ui && (tuiModeOverride ?? pi.getSettings().tuiMode) !== "regular";

  function refreshGroups(ctx: ExtensionContext, reset: boolean, skipLast = false) {
    if (ctx.mode !== "tui") return;
    ui = ctx.ui;
    if (!canFold()) return;
    const touched = new Set<string>();
    if (reset) {
      for (const id of groupsByCall.keys()) touched.add(id);
      groups.clear();
      groupsByCall.clear();
    }
    for (const next of collectTurnFolds(ctx.sessionManager.buildContextEntries(), ctx.cwd, skipLast)) {
      const previous = groups.get(next.id);
      if (previous?.label === next.label && previous.warning === next.warning && previous.callIds.length === next.callIds.length &&
          previous.callIds.every((id, i) => id === next.callIds[i])) continue;
      for (const id of previous?.callIds ?? []) {
        groupsByCall.delete(id);
        touched.add(id);
      }
      const group = { ...next, open: previous?.open ?? false };
      groups.set(group.id, group);
      for (const id of group.callIds) {
        groupsByCall.set(id, group);
        touched.add(id);
      }
    }
    for (const id of touched) redrawByCall.get(id)?.();
  }

  pi.on("session_start", (_event, ctx) => {
    // When Pi hides thinking (Ctrl+T), omit the placeholder as well as the text.
    if (ctx.mode === "tui") ctx.ui.setHiddenThinkingLabel("");
    refreshGroups(ctx, true);
  });
  pi.on("session_tree", (_event, ctx) => {
    // Pi rebuilds the transcript after changing branches; don't retain the old rows.
    redrawByCall.clear();
    refreshGroups(ctx, true);
  });
  pi.on("agent_settled", (event, ctx) => refreshGroups(ctx, false, event.aborted));
  pi.on("session_shutdown", () => {
    ui = undefined;
    groups.clear();
    groupsByCall.clear();
    redrawByCall.clear();
  });

  type CardState = ToolOutcome | "pending";
  function cardBackground(theme: Theme, state: CardState): (line: string) => string {
    const bg = state === "failed" ? "toolErrorBg" : state === "ok" ? "toolSuccessBg" : "toolPendingBg";
    return (line) => theme.bg(bg, line);
  }

  function box(theme: Theme, context: RenderContext, state: CardState = context.isPartial ? "pending" : context.isError ? "failed" : "ok"): Box {
    return new Box(context.outputPad, 1, cardBackground(theme, state));
  }

  function foldButton(group: Fold, theme: Theme, context: RenderContext): MouseRegion {
    const label = group.warning ? `${group.warning} · ${group.label}` : group.label;
    const title = new TruncatedText(
      theme.fg("dim", group.open ? "▾ " : "▸ ") + theme.fg("toolTitle", theme.bold("Tools")) +
      theme.fg("muted", ` · ${label}`),
      group.open ? context.outputPad : 0,
    );
    let disclosure: Component = title;
    // The opened group is a plain disclosure row, not another card stacked onto the first tool.
    if (!group.open) {
      const card = box(theme, context, "pending");
      card.addChild(title);
      disclosure = card;
    }
    return new MouseRegion(disclosure, (event) => {
      if (event.type !== "click" || event.button !== "left") return undefined;
      group.open = !group.open;
      for (const id of group.callIds) redrawByCall.get(id)?.();
      return { handled: true };
    });
  }

  function header(name: string, args: unknown, theme: Theme, context: RenderContext, stat?: string): CompactHeader {
    const marker = context.isError ? theme.fg("error", "× ")
      : context.isPartial ? "" : theme.fg("dim", "▸ ");
    const label = theme.fg("toolTitle", theme.bold(toolNameText(name)));
    const target = toolTarget(name, args, context.cwd);
    return new CompactHeader(
      `${marker}${label}${target ? theme.fg("muted", ` · ${target}`) : ""}`,
      stat ? theme.fg("dim", ` · ${stat}`) : "",
    );
  }

  const passes = new WeakMap<object, RenderPass>();
  const pendingNativeResults = new WeakSet<object>();
  const upstream = (context: RenderContext): RenderContext => ({
    ...context,
    lastComponent: context.lastComponent instanceof Slot ? context.lastComponent.original : context.lastComponent,
  });

  pi.registerToolRenderer((name, next) => {
    const original = next();
    // A custom tool keeps its own renderer whenever its group is open or the turn is active.
    const nativePreview = !hasCompactPreview(name) && Boolean(original?.renderCall || original?.renderResult);
    const nativeFrame = original?.renderShell === "self";

    return {
      // A self shell can render *zero* rows, including the leading spacer, for a folded-away call.
      renderShell: "self",
      renderCall(args, theme, context) {
        // HTML export always calls renderCall in the partial phase; don't replace live redraw callbacks there.
        if (!context.isPartial) redrawByCall.set(context.toolCallId, context.invalidate);
        const candidate = !context.isPartial ? groupsByCall.get(context.toolCallId) : undefined;
        const group = candidate && canFold() && !ui?.getToolsExpanded() ? candidate : undefined;
        const slot = new Slot();
        const pass: RenderPass = {
          isPartial: context.isPartial, expanded: context.expanded,
          hideDetails: group?.open === false, nested: group?.open === true,
        };
        passes.set(context.state, pass);
        if (group?.callIds[0] === context.toolCallId) {
          slot.addChild(foldButton(group, theme, context));
          if (group.open) slot.addChild(new Spacer(1));
        }
        if (pass.hideDetails) return slot;

        // Let Pi show the live call (for example, the native `$ <command>` header).
        const nativePending = context.isPartial && original?.renderCall;
        if (!context.expanded && !nativePreview && !nativePending) {
          // A finished result draws the header with its stats on the same line.
          if (context.isPartial) {
            pass.card = box(theme, context);
            pass.card.addChild(header(name, args, theme, context));
            slot.addChild(detailCard(pass.card, pass));
          }
          return slot;
        }

        let call: Component;
        if (original?.renderCall) call = original.renderCall(args, theme, upstream(context));
        else if (!context.expanded) call = header(name, args, theme, context);
        else {
          const argsText = args == null ? "" : JSON.stringify(args, null, 2);
          call = new Text(`${theme.fg("toolTitle", toolNameText(name))}${argsText ? `\n${argsText}` : ""}`, nativeFrame ? context.outputPad : 0, 0);
        }
        slot.original = call;
        // Self-framing renderers already draw their own card. Don't wrap it twice.
        if (nativeFrame) {
          if (call instanceof Box) pass.nativeCard = call;
          slot.addChild(detailCard(call, pass));
        } else {
          pass.card = box(theme, context);
          pass.card.addChild(call);
          slot.addChild(detailCard(pass.card, pass));
        }
        return slot;
      },
      renderResult(result, options, theme, context) {
        const prior = passes.get(context.state);
        // In Pi's TUI both slots are built before display. HTML export renders them
        // separately, with different phases, and must keep standalone output.
        const pass = prior?.expanded === options.expanded && prior.isPartial === options.isPartial ? prior : undefined;
        const slot = new Slot();
        // Use Pi’s streaming output and elapsed time until our finished preview takes over.
        const nativeResult = Boolean(original?.renderResult && (options.isPartial || options.expanded || nativePreview));
        if ((pass?.hideDetails || !nativeResult) && !options.isPartial && pendingNativeResults.delete(context.state)) {
          // A renderer opened mid-stream may have a timer; let it observe completion.
          try {
            original?.renderResult?.(result, { ...options, expanded: true }, theme, { ...upstream(context), expanded: true });
          } catch {
            // Failure in the upstream view must not spoil the compact view.
          }
        }
        if (pass?.hideDetails) return slot;

        const state = options.isPartial ? "pending" : toolOutcome(name, result.details, context.isError);
        pass?.card?.setBgFn(cardBackground(theme, state));
        function addToFrame(component: Component) {
          if (pass?.card) pass.card.addChild(component);
          else if (pass) {
            const card = box(theme, context, state);
            card.addChild(component);
            slot.addChild(detailCard(card, pass));
          } else slot.addChild(component);
        }

        if (!options.expanded && !nativeResult) {
          const summary = summarizeResult(name, context.args, result, { ...options, isError: context.isError });
          const content = new Container();
          if (!options.isPartial && !nativePreview) {
            content.addChild(header(name, context.args, theme, { ...context, isError: state === "failed" }, summary.stat));
          }
          summary.lines.forEach((line, index) => {
            const branch = index === summary.lines.length - 1 ? "  └ " : "  │ ";
            content.addChild(new TruncatedText(theme.fg("dim", branch) + theme.fg(line.tone ?? "toolOutput", line.text)));
          });
          addToFrame(content);
          return slot;
        }

        let output: Component;
        if (original?.renderResult) {
          if (options.isPartial) pendingNativeResults.add(context.state);
          else pendingNativeResults.delete(context.state);
          output = original.renderResult(result, options, theme, upstream(context));
        } else {
          const text = resultText(result.content);
          if (!text) return slot;
          output = new Text(theme.fg(state === "failed" ? "error" : "toolOutput", text), 0, 0);
        }
        slot.original = output;
        if (nativeFrame) {
          // A native result renderer can repaint its own call Box, so apply the failure tone last.
          if (pass && (state === "failed" || state === "cancelled")) {
            const paint = cardBackground(theme, state);
            pass.nativeCard?.setBgFn(paint);
            if (output instanceof Box) output.setBgFn(paint);
          }
          slot.addChild(detailCard(output, pass));
        } else addToFrame(output);
        return slot;
      },
    };
  });
}
