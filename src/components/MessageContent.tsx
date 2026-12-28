import { useState } from "react";
import type { ReactNode } from "react";
import { Check, Copy, Download } from "lucide-react";
import { downloadTextFile } from "../utils/storage";

interface MessageContentProps {
  content: string;
}

interface ParsedBlock {
  type: "text" | "code";
  value: string;
  lang?: string;
}

function parseBlocks(text: string): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  const regex = /```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      blocks.push({ type: "text", value: text.slice(lastIndex, match.index) });
    }
    blocks.push({
      type: "code",
      lang: match[1] || "text",
      value: (match[2] || "").replace(/\n$/, ""),
    });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    blocks.push({ type: "text", value: text.slice(lastIndex) });
  }
  return blocks;
}

function renderInline(line: string, keyPrefix: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  let count = 0;

  while ((m = tokenRegex.exec(line)) !== null) {
    if (m.index > lastIdx) {
      parts.push(line.slice(lastIdx, m.index));
    }
    const token = m[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(
        <strong key={`${keyPrefix}-b-${count}`} className="font-semibold text-white">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <code
          key={`${keyPrefix}-c-${count}`}
          className="font-mono text-[0.88em] px-1.5 py-0.5 rounded bg-white/8 text-rose-200"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      parts.push(
        <em key={`${keyPrefix}-i-${count}`} className="italic text-zinc-200">
          {token.slice(1, -1)}
        </em>
      );
    }
    lastIdx = m.index + token.length;
    count++;
  }
  if (lastIdx < line.length) {
    parts.push(line.slice(lastIdx));
  }
  return parts;
}

function extensionForLang(lang: string): string {
  const map: Record<string, string> = {
    kotlin: "kt",
    kt: "kt",
    typescript: "ts",
    ts: "ts",
    tsx: "tsx",
    javascript: "js",
    js: "js",
    python: "py",
    py: "py",
    json: "json",
    xml: "xml",
    html: "html",
    css: "css",
    bash: "sh",
    sh: "sh",
    sql: "sql",
  };
  return map[lang.toLowerCase()] || "txt";
}

function CodeBlock({ lang, value }: { lang: string; value: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  const handleDownload = () => {
    downloadTextFile(`mrx-snippet.${extensionForLang(lang)}`, value);
  };

  return (
    <div className="my-3 rounded-lg border border-white/10 bg-[#09090d] overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-white/8 bg-white/[0.03] text-xs text-zinc-400">
        <span className="font-mono">{lang || "code"}</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1 px-2 py-1 rounded hover:bg-white/10 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? "Скопировано" : "Копировать"}</span>
          </button>
          <button
            type="button"
            onClick={handleDownload}
            aria-label="Скачать файл"
            className="flex items-center gap-1 px-2 py-1 rounded hover:bg-white/10 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      <pre className="p-3 overflow-x-auto text-[13px] leading-relaxed font-mono text-zinc-200">
        <code>{value}</code>
      </pre>
    </div>
  );
}

export function MessageContent({ content }: MessageContentProps) {
  const blocks = parseBlocks(content);

  return (
    <div className="space-y-2 text-[15px] leading-relaxed text-zinc-200 break-words">
      {blocks.map((block, bIdx) => {
        if (block.type === "code") {
          return <CodeBlock key={bIdx} lang={block.lang || "text"} value={block.value} />;
        }

        const lines = block.value.split("\n");
        const nodes: ReactNode[] = [];
        let listItems: ReactNode[] = [];
        let listType: "ul" | "ol" | null = null;

        const flushList = (key: string) => {
          if (listItems.length === 0) return;
          if (listType === "ol") {
            nodes.push(
              <ol key={key} className="list-decimal pl-5 space-y-1 text-zinc-200">
                {listItems}
              </ol>
            );
          } else {
            nodes.push(
              <ul key={key} className="list-disc pl-5 space-y-1 text-zinc-200">
                {listItems}
              </ul>
            );
          }
          listItems = [];
          listType = null;
        };

        lines.forEach((rawLine, lIdx) => {
          const line = rawLine.trimEnd();
          const trimmed = line.trim();
          const key = `${bIdx}-${lIdx}`;

          if (!trimmed) {
            flushList(`${key}-flush`);
            return;
          }

          if (trimmed.startsWith("### ")) {
            flushList(`${key}-flush`);
            nodes.push(
              <h4 key={key} className="font-display font-semibold text-base text-white pt-2">
                {renderInline(trimmed.slice(4), key)}
              </h4>
            );
          } else if (trimmed.startsWith("## ")) {
            flushList(`${key}-flush`);
            nodes.push(
              <h3 key={key} className="font-display font-semibold text-lg text-white pt-2">
                {renderInline(trimmed.slice(3), key)}
              </h3>
            );
          } else if (trimmed.startsWith("# ")) {
            flushList(`${key}-flush`);
            nodes.push(
              <h2 key={key} className="font-display font-bold text-xl text-white pt-2">
                {renderInline(trimmed.slice(2), key)}
              </h2>
            );
          } else if (/^[-*•]\s+/.test(trimmed)) {
            if (listType === "ol") flushList(`${key}-ol-flush`);
            listType = "ul";
            listItems.push(
              <li key={key}>{renderInline(trimmed.replace(/^[-*•]\s+/, ""), key)}</li>
            );
          } else if (/^\d+\.\s+/.test(trimmed)) {
            if (listType === "ul") flushList(`${key}-ul-flush`);
            listType = "ol";
            listItems.push(
              <li key={key}>{renderInline(trimmed.replace(/^\d+\.\s+/, ""), key)}</li>
            );
          } else {
            flushList(`${key}-flush`);
            nodes.push(<p key={key}>{renderInline(trimmed, key)}</p>);
          }
        });
        flushList(`${bIdx}-end`);

        return (
          <div key={bIdx} className="space-y-2">
            {nodes}
          </div>
        );
      })}
    </div>
  );
}
