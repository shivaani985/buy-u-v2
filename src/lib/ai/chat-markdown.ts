/**
 * Safe lightweight Markdown parser for Buy-U Assistant replies.
 * Produces structured block/inline tokens for React rendering (no HTML injection,
 * no raw Markdown markers, and links strictly restricted to verified Buy-U routes).
 */

export type ChatInlineToken =
  | { type: "text"; value: string }
  | { type: "bold"; tokens: ChatInlineToken[] }
  | { type: "link"; href: string; label: string };

export type ChatMarkdownBlock =
  | { type: "heading"; tokens: ChatInlineToken[] }
  | { type: "paragraph"; tokens: ChatInlineToken[] }
  | { type: "ul"; items: ChatInlineToken[][] }
  | { type: "ol"; items: ChatInlineToken[][] };

function cleanRoute(raw: string): { route: string; suffix: string } {
  const route = raw.replace(/[.,!?;:)]+$/, "");
  return { route, suffix: raw.slice(route.length) };
}

function parseLinksAndText(text: string, verifiedRoutes: ReadonlySet<string>): ChatInlineToken[] {
  const tokens: ChatInlineToken[] = [];
  const pattern = /\[([^\]]+)\]\(([^)\s]+)\)|\[(\/[a-z][a-z0-9/-]*)\]|`([^`]+)`|(\/[a-z][a-z0-9/-]*)/g;
  let lastIndex = 0;

  for (const match of text.matchAll(pattern)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      const plain = text.slice(lastIndex, idx).replace(/\*\*/g, "");
      if (plain) tokens.push({ type: "text", value: plain });
    }

    const [full, mdLabel, mdHref, bracketPath, codeText, barePath] = match;
    if (mdLabel !== undefined && mdHref !== undefined) {
      const { route } = cleanRoute(mdHref.trim());
      if (verifiedRoutes.has(route)) {
        tokens.push({ type: "link", href: route, label: mdLabel.replace(/\*\*/g, "").trim() || route });
      } else {
        tokens.push({ type: "text", value: mdLabel.replace(/\*\*/g, "") });
      }
    } else if (bracketPath !== undefined) {
      const { route } = cleanRoute(bracketPath);
      if (verifiedRoutes.has(route)) {
        tokens.push({ type: "link", href: route, label: route });
      } else {
        tokens.push({ type: "text", value: full });
      }
    } else if (codeText !== undefined) {
      const trimmed = codeText.trim();
      if (verifiedRoutes.has(trimmed)) {
        tokens.push({ type: "link", href: trimmed, label: trimmed });
      } else if (trimmed) {
        tokens.push({ type: "text", value: trimmed });
      }
    } else if (barePath !== undefined) {
      const { route, suffix } = cleanRoute(barePath);
      if (verifiedRoutes.has(route)) {
        tokens.push({ type: "link", href: route, label: route });
        if (suffix) tokens.push({ type: "text", value: suffix });
      } else {
        tokens.push({ type: "text", value: full });
      }
    }
    lastIndex = idx + full.length;
  }

  if (lastIndex < text.length) {
    const tail = text.slice(lastIndex).replace(/\*\*/g, "");
    if (tail) tokens.push({ type: "text", value: tail });
  }
  return tokens;
}

export function parseChatInline(text: string, verifiedRoutes: ReadonlySet<string>): ChatInlineToken[] {
  const tokens: ChatInlineToken[] = [];
  const boldPattern = /\*\*([^*\n]+?)\*\*/g;
  let lastIndex = 0;

  for (const match of text.matchAll(boldPattern)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      tokens.push(...parseLinksAndText(text.slice(lastIndex, idx), verifiedRoutes));
    }
    const inner = parseLinksAndText(match[1] ?? "", verifiedRoutes);
    if (inner.length > 0) {
      tokens.push({ type: "bold", tokens: inner });
    }
    lastIndex = idx + match[0].length;
  }

  if (lastIndex < text.length) {
    tokens.push(...parseLinksAndText(text.slice(lastIndex), verifiedRoutes));
  }
  return tokens;
}

export function parseChatMarkdown(raw: string, verifiedRoutes: ReadonlySet<string>): ChatMarkdownBlock[] {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ChatMarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = (lines[i] ?? "").trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    const headingMatch = trimmed.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch) {
      const text = (headingMatch[1] ?? "").replace(/\s+#+$/, "").trim();
      if (text) blocks.push({ type: "heading", tokens: parseChatInline(text, verifiedRoutes) });
      i += 1;
      continue;
    }

    if (/^[-*•]\s+/.test(trimmed)) {
      const items: ChatInlineToken[][] = [];
      while (i < lines.length) {
        const m = (lines[i] ?? "").trim().match(/^[-*•]\s+(.+)$/);
        if (!m) break;
        items.push(parseChatInline((m[1] ?? "").trim(), verifiedRoutes));
        i += 1;
      }
      if (items.length > 0) blocks.push({ type: "ul", items });
      continue;
    }

    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: ChatInlineToken[][] = [];
      while (i < lines.length) {
        const m = (lines[i] ?? "").trim().match(/^\d+[.)]\s+(.+)$/);
        if (!m) break;
        items.push(parseChatInline((m[1] ?? "").trim(), verifiedRoutes));
        i += 1;
      }
      if (items.length > 0) blocks.push({ type: "ol", items });
      continue;
    }

    const paraLines: string[] = [];
    while (i < lines.length) {
      const t = (lines[i] ?? "").trim();
      if (!t || /^#{1,6}\s+/.test(t) || /^[-*•]\s+/.test(t) || /^\d+[.)]\s+/.test(t)) break;
      paraLines.push(t);
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: "paragraph", tokens: parseChatInline(paraLines.join(" "), verifiedRoutes) });
    }
  }

  return blocks;
}
