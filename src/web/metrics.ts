const PROBE = 100;

function inkHeight(font: string, sample: string): number | null {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return null;
  ctx.font = font;
  const h = ctx.measureText(sample).actualBoundingBoxAscent;
  return Number.isFinite(h) && h > 0 ? h : null;
}

function shiftFor(font: string, sample: string): number | null {
  const ink = inkHeight(font, sample);
  if (ink === null) return null;
  const box = document.createElement("div");
  box.style.cssText = `position:absolute;left:-9999px;top:0;visibility:hidden;display:flex;font:${font};line-height:1`;
  const text = document.createElement("span");
  text.textContent = sample;
  const mark = document.createElement("span");
  mark.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline";
  text.appendChild(mark);
  box.appendChild(text);
  document.body.appendChild(box);
  const t = text.getBoundingClientRect();
  const m = mark.getBoundingClientRect();
  box.remove();
  const baseline = m.bottom - t.top;
  return (baseline - ink / 2 - t.height / 2) / PROBE;
}

export function alignPillText(): void {
  const family = getComputedStyle(document.documentElement).getPropertyValue("--font").trim();
  const root = document.documentElement;
  const ex = shiftFor(`500 ${PROBE}px ${family}`, "x");
  const cap = shiftFor(`500 ${PROBE}px ${family}`, "0");
  if (ex !== null) root.style.setProperty("--ex-em", ex.toFixed(4));
  if (cap !== null) root.style.setProperty("--cap-em", cap.toFixed(4));
}
