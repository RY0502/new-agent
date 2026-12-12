'use client';

/**
 * Bridges the agent's A2UI markdown tags (<a2-chart>, <a2-table>, ...) to the Lit web
 * components registered in ./register. Passed to CopilotChat as `markdownTagRenderers`.
 */

import type { ComponentsMap } from "@copilotkit/react-ui";
import { createElement } from "react";
import type React from "react";
import { ExternalLink, Globe2 } from "lucide-react";
import "./register";

type TagProps = { children?: React.ReactNode; [attr: string]: unknown };

declare module "react" {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      [tag: `a2-${string}`]: Record<string, unknown> & { children?: React.ReactNode };
    }
  }
}

/**
 * Extracts the text content of a React node tree (the JSON payload inside a tag).
 */
export function getNodeText(n: React.ReactNode): string {
  if (n == null || typeof n === "boolean") return "";
  if (typeof n === "string" || typeof n === "number") return String(n);
  if (Array.isArray(n)) return n.map(getNodeText).join("");
  const node = n as { type?: unknown; props?: { children?: React.ReactNode } };
  if (node.type === "br") return "\n";
  return getNodeText(node.props?.children);
}

/**
 * Builds a renderer that hands the tag's text to the web component via `data`.
 */
function dataTag(tag: `a2-${string}`) {
  function DataTag({ children }: TagProps) {
    return createElement(tag, { data: getNodeText(children) }, children);
  }
  DataTag.displayName = `A2Data(${tag})`;
  return DataTag;
}

/**
 * Builds a renderer that only forwards children (slot-based components).
 */
function slotTag(tag: `a2-${string}`) {
  function SlotTag({ children }: TagProps) {
    return createElement(tag, null, children);
  }
  SlotTag.displayName = `A2Slot(${tag})`;
  return SlotTag;
}

/**
 * Status log: one step per line.
 */
function StatusTag({ children }: TagProps) {
  return <a2-status text={getNodeText(children)} />;
}

/**
 * Progress bar: `value` attribute (0–1 or 0–100) plus the label as children.
 */
function ProgressTag({ children, value }: TagProps) {
  return <a2-progress value={value as string | undefined}>{children}</a2-progress>;
}

/**
 * Code block with its language attribute.
 */
function CodeTag({ children, language }: TagProps) {
  return <a2-code language={language as string | undefined}>{children}</a2-code>;
}

/**
 * Callout box with variant + heading attributes.
 */
function CalloutTag({ children, variant, heading, title }: TagProps) {
  return (
    <a2-callout variant={variant as string | undefined} heading={(heading || title) as string | undefined}>
      {children}
    </a2-callout>
  );
}

function DividerTag() {
  return <a2-divider />;
}

interface SourceItem {
  index?: number;
  title?: string;
  url?: string;
  publishedDate?: string;
}

function safeHttpUrl(raw?: string): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/**
 * Renders live-search citations as clickable source cards.
 */
function SourcesTag({ children }: TagProps) {
  const raw = getNodeText(children).trim();
  let items: SourceItem[] = [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) items = parsed;
  } catch {
    return null;
  }
  const valid = items
    .map((item, idx) => ({ ...item, safeUrl: safeHttpUrl(item.url), index: item.index ?? idx + 1 }))
    .filter((item): item is SourceItem & { safeUrl: string; index: number } => Boolean(item.safeUrl));

  if (!valid.length) return null;

  return (
    <div className="dai-sources" aria-label="Sources">
      <div className="dai-sources-head">
        <Globe2 className="h-3.5 w-3.5" aria-hidden />
        <span>Sources</span>
        <span className="dai-sources-count">{valid.length}</span>
      </div>
      <div className="dai-sources-grid">
        {valid.map((item) => (
          <a key={`${item.index}-${item.safeUrl}`} href={item.safeUrl} target="_blank" rel="noopener noreferrer" className="dai-source-card">
            <span className="dai-source-idx">{item.index}</span>
            <span className="dai-source-body">
              <span className="dai-source-title">{item.title || hostOf(item.safeUrl)}</span>
              <span className="dai-source-host">
                {hostOf(item.safeUrl)}
                {item.publishedDate ? ` · ${item.publishedDate.slice(0, 10)}` : ""}
              </span>
            </span>
            <ExternalLink className="dai-source-ext" aria-hidden />
          </a>
        ))}
      </div>
    </div>
  );
}

const SectionTag = slotTag("a2-section");
const ResultTag = slotTag("a2-result");
const ListTag = dataTag("a2-list");
const TableTag = dataTag("a2-table");
const TabsTag = dataTag("a2-tabs");
const ImageTag = slotTag("a2-image");
const VideoTag = dataTag("a2-video");
const ChartTag = dataTag("a2-chart");
const StatTag = dataTag("a2-stat");
const TimelineTag = dataTag("a2-timeline");
const StepsTag = dataTag("a2-steps");
const BadgesTag = dataTag("a2-badges");

export const a2uiTagRenderers: ComponentsMap = {
  section: SectionTag,
  "a2-status": StatusTag,
  "a2-section": SectionTag,
  "a2-result": ResultTag,
  "a2-progress": ProgressTag,
  "a2-list": ListTag,
  "a2-table": TableTag,
  "a2-tabs": TabsTag,
  "a2-code": CodeTag,
  "a2-image": ImageTag,
  "a2-video": VideoTag,
  "a2-chart": ChartTag,
  "a2-stat": StatTag,
  "a2-timeline": TimelineTag,
  "a2-callout": CalloutTag,
  "a2-steps": StepsTag,
  "a2-badges": BadgesTag,
  "a2-sources": SourcesTag,

  // Legacy / fallback tag names. Standard HTML names that markdown itself produces
  // (code, table, button) are intentionally not mapped so markdown renders normally.
  status: StatusTag,
  wow: StatusTag,
  result: ResultTag,
  progress: ProgressTag,
  action: slotTag("a2-action"),
  row: slotTag("a2-row"),
  list: ListTag,
  image: ImageTag,
  column: slotTag("a2-column"),
  tab: TabsTag,
  text: slotTag("a2-text"),
  icon: slotTag("a2-icon"),
  divider: DividerTag,
  textfield: slotTag("a2-textfield"),
  checkbox: slotTag("a2-checkbox"),
  card: slotTag("a2-card"),
  modal: slotTag("a2-modal"),
  tabs: TabsTag,
  video: VideoTag,
  chart: ChartTag,
  stat: StatTag,
  timeline: TimelineTag,
  callout: CalloutTag,
  steps: StepsTag,
  badges: BadgesTag,
  sources: SourcesTag,
};
