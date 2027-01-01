/** 대화상자가 열리면 초점을 안으로 옮긴다. 안 옮기면 Esc가 대화상자에 닿지 않아 닫히지 않는다. 안에 이미 초점이 있으면(autoFocus) 그대로 둔다. */
export function focusDialog(el: HTMLElement | null) {
  if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
}
