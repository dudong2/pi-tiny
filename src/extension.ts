import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Box, Container, Text, TruncatedText, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { isKnownTool, resultText, summarizeResult, toolLabel, toolTarget } from "./summary.ts";

// Never hand a compact component to an upstream renderer as its lastComponent.
class CompactSlot extends Container {}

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

export default function (pi: ExtensionAPI) {
  type Resolver = Parameters<ExtensionAPI["registerToolRenderer"]>[0];
  type Renderers = NonNullable<ReturnType<Resolver>>;
  type CallRenderer = NonNullable<Renderers["renderCall"]>;
  type Theme = Parameters<CallRenderer>[1];
  type RenderContext = Parameters<CallRenderer>[2];

  function header(name: string, args: unknown, theme: Theme, context: RenderContext, stat?: string): CompactHeader {
    const marker = context.isError ? theme.fg("error", "×")
      : context.isPartial ? theme.fg("muted", "…") : theme.fg("dim", "▸");
    const label = theme.fg("toolTitle", theme.bold(toolLabel(name)));
    const target = toolTarget(name, args, context.cwd);
    return new CompactHeader(
      `${marker} ${label}${target ? theme.fg("muted", ` · ${target}`) : ""}`,
      stat ? theme.fg("dim", ` · ${stat}`) : "",
    );
  }

  const pendingExpandedResults = new WeakSet<object>();
  pi.registerToolRenderer((name, next) => {
    const original = next();
    // Leave domain-specific renderers (questions, interactive forms, etc.) alone.
    if (!isKnownTool(name) && (original?.renderCall || original?.renderResult)) return original;

    const shell = original?.renderShell ?? "default";
    const fallbackPadding = (context: RenderContext) => shell === "self" ? context.outputPad : 0;
    function frameCompact(slot: CompactSlot, theme: Theme, context: RenderContext): CompactSlot {
      // Pi frames the default shell. Self-framing renderers (notably edit) draw
      // their own expanded card, so only supply that frame for our compact view.
      if (shell !== "self") return slot;
      const background = context.isPartial ? "toolPendingBg" : context.isError ? "toolErrorBg" : "toolSuccessBg";
      const frame = new Box(context.outputPad, 1, (line) => theme.bg(background, line));
      const outer = new CompactSlot();
      frame.addChild(slot);
      outer.addChild(frame);
      return outer;
    }

    return {
      renderShell: shell,
      renderCall(args, theme, context) {
        if (!context.expanded) {
          const slot = new CompactSlot();
          // A finished result draws the header with its stats on the same line.
          if (context.isPartial) slot.addChild(header(name, args, theme, context));
          return frameCompact(slot, theme, context);
        }

        if (original?.renderCall) {
          return original.renderCall(args, theme, {
            ...context,
            lastComponent: context.lastComponent instanceof CompactSlot ? undefined : context.lastComponent,
          });
        }
        const argsText = args == null ? "" : JSON.stringify(args, null, 2);
        return new Text(`${theme.fg("toolTitle", toolLabel(name))}${argsText ? `\n${argsText}` : ""}`, fallbackPadding(context), 0);
      },
      renderResult(result, options, theme, context) {
        const originalContext = {
          ...context,
          lastComponent: context.lastComponent instanceof CompactSlot ? undefined : context.lastComponent,
        };
        if (!options.expanded) {
          // A renderer opened mid-stream may have a timer. Let it observe completion
          // even if the user has folded the tool again in the meantime.
          if (!options.isPartial && pendingExpandedResults.delete(context.state)) {
            try {
              original?.renderResult?.(result, { ...options, expanded: true }, theme, { ...originalContext, expanded: true });
            } catch {
              // Failure to render the optional upstream view must not spoil the compact view.
            }
          }
          const summary = summarizeResult(name, context.args, result, { ...options, isError: context.isError });
          const slot = new CompactSlot();
          if (!options.isPartial) slot.addChild(header(name, context.args, theme, context, summary.stat));
          summary.lines.forEach((line, index) => {
            const branch = index === summary.lines.length - 1 ? "  └ " : "  │ ";
            slot.addChild(new TruncatedText(theme.fg("dim", branch) + theme.fg(line.tone ?? "toolOutput", line.text)));
          });
          return frameCompact(slot, theme, context);
        }

        if (original?.renderResult) {
          if (options.isPartial) pendingExpandedResults.add(context.state);
          else pendingExpandedResults.delete(context.state);
          return original.renderResult(result, options, theme, originalContext);
        }
        const text = resultText(result.content);
        return text ? new Text(theme.fg(context.isError ? "error" : "toolOutput", text), fallbackPadding(context), 0) : new CompactSlot();
      },
    };
  });
}
