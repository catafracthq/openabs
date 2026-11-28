import { FRAME_BRIDGE } from "../web/bridge.ts";

export const BRIDGE_TAG = `<script>${FRAME_BRIDGE}</script>`;

export function withBridge(html: string): string {
  const head = html.match(/<head(\s[^>]*)?>/i);
  if (head) return html.replace(head[0], () => head[0] + BRIDGE_TAG);
  const start = html.match(/^(\s*<!doctype[^>]*>)?(\s*<html(\s[^>]*)?>)?/i)?.[0] ?? "";
  return start + BRIDGE_TAG + html.slice(start.length);
}
