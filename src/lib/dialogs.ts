import { isTauri } from '@tauri-apps/api/core';

// window.alert/confirm are not reliable inside desktop webviews: use native dialogs there.
export async function confirmAction(message: string, title = 'Please confirm'): Promise<boolean> {
  if (!isTauri()) return window.confirm(message);
  const { ask } = await import('@tauri-apps/plugin-dialog');
  return ask(message, { title, kind: 'warning' });
}

export async function showError(message: string, title = 'Something went wrong') {
  if (!isTauri()) return window.alert(message);
  const { message: show } = await import('@tauri-apps/plugin-dialog');
  await show(message, { title, kind: 'error' });
}
