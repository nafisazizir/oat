'use client';

import { useEffect, useSyncExternalStore } from 'react';

export type AppShortcut = 'palette' | 'sidebar' | 'assistant' | 'settings';
const KEYS: Record<AppShortcut, string> = {
  palette: 'k',
  sidebar: 'b',
  assistant: 'j',
  settings: ',',
};

const subscribe = () => () => {};

export function useShortcutModifier() {
  return useSyncExternalStore(
    subscribe,
    () => (/^Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+'),
    () => undefined,
  );
}

export function useAppShortcutLabel(shortcut: AppShortcut) {
  const modifier = useShortcutModifier();
  return modifier ? modifier + KEYS[shortcut].toUpperCase() : undefined;
}

export function matchesAppShortcut(event: KeyboardEvent, shortcut: AppShortcut): boolean {
  if (
    event.defaultPrevented ||
    event.repeat ||
    event.shiftKey ||
    event.altKey ||
    !(event.metaKey || event.ctrlKey) ||
    event.key.toLowerCase() !== KEYS[shortcut]
  )
    return false;
  const target = event.target instanceof Element ? event.target : null;
  if (shortcut === 'palette' && target?.closest('.oat-editor')) return false;
  if (
    shortcut === 'sidebar' &&
    target?.closest('input, textarea, [contenteditable="true"], [role="textbox"]')
  )
    return false;
  return true;
}

export function useAppShortcut(shortcut: AppShortcut, action: (() => void) | undefined) {
  useEffect(() => {
    if (!action) return;
    const onKey = (event: KeyboardEvent) => {
      if (!matchesAppShortcut(event, shortcut)) return;
      event.preventDefault();
      action();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shortcut, action]);
}
