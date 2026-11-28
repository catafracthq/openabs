import { useSyncExternalStore } from "react";

let held = false;
const subs = new Set<() => void>();

function set(next: boolean): void {
  if (held === next) return;
  held = next;
  subs.forEach((f) => f());
}

export function typingIn(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || el.nodeType !== 1) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
  if (el.tagName === "INPUT") {
    const type = (el as HTMLInputElement).type;
    return !["button", "checkbox", "radio", "range", "color", "file", "image", "reset", "submit"].includes(type);
  }
  const role = el.getAttribute("role");
  return role === "textbox" || role === "searchbox" || role === "combobox";
}

export function isSpace(e: KeyboardEvent): boolean {
  return (e.code === "Space" || e.key === " ") && !e.ctrlKey && !e.metaKey && !e.altKey;
}

export function pressSpace(): void {
  set(true);
}

export function releaseSpace(): void {
  set(false);
}

window.addEventListener("keydown", (e) => {
  if (!isSpace(e) || typingIn(e.target)) return;
  e.preventDefault();
  set(true);
});
window.addEventListener("keyup", (e) => {
  if (e.code === "Space" || e.key === " ") set(false);
});
window.addEventListener("blur", () => set(false));

function subscribe(f: () => void): () => void {
  subs.add(f);
  return () => subs.delete(f);
}

export function useSpaceHeld(): boolean {
  return useSyncExternalStore(subscribe, () => held);
}
