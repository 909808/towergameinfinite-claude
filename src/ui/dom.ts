// Small DOM helpers shared by the screens.

export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

export function toast(text: string) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  $('toasts').append(el);
  setTimeout(() => el.remove(), 3300);
}

/**
 * A button that needs a second click within a few seconds to act, for
 * things that are hard to undo. Avoids blocking browser dialogs.
 */
export function confirmButton(btn: HTMLButtonElement, confirmText: string, action: () => void) {
  const original = btn.textContent;
  let timer = 0;
  const disarm = () => {
    btn.classList.remove('armed');
    btn.textContent = original;
    clearTimeout(timer);
  };
  btn.addEventListener('click', () => {
    if (btn.classList.contains('armed')) {
      disarm();
      action();
      return;
    }
    btn.classList.add('armed');
    btn.textContent = confirmText;
    timer = window.setTimeout(disarm, 3000);
  });
  return disarm;
}
