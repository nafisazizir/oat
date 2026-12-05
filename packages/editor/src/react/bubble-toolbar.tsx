'use client';

import type { Editor } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import { useEditorState } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import {
  IconBold,
  IconCheck,
  IconCode,
  IconHighlight,
  IconItalic,
  IconLink,
  IconStrikethrough,
  IconUnlink,
} from '@tabler/icons-react';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';

import { Button } from '@oat/ui/components/button';
import { Input } from '@oat/ui/components/input';
import { Separator } from '@oat/ui/components/separator';
import { useShortcutModifier } from '@oat/ui/hooks/use-app-shortcut';

type MarkName = 'bold' | 'italic' | 'strike' | 'code' | 'highlight';

const TOOLBAR_PLUGIN_KEY = 'oatBubbleToolbar';

const MARKS: {
  name: MarkName;
  label: string;
  key: string;
  shift?: boolean;
  icon: React.ComponentType;
}[] = [
  { name: 'bold', label: 'Bold', key: 'B', icon: IconBold },
  { name: 'italic', label: 'Italic', key: 'I', icon: IconItalic },
  { name: 'strike', label: 'Strikethrough', key: 'S', shift: true, icon: IconStrikethrough },
  { name: 'code', label: 'Inline code', key: 'E', icon: IconCode },
  { name: 'highlight', label: 'Highlight', key: 'H', shift: true, icon: IconHighlight },
];

/** `example.com` → `https://example.com`; keeps explicit schemes, `mailto:`, relative and `#` links. */
export function normalizeHref(raw: string): string {
  const value = raw.trim();
  if (!value) return '';
  if (/^[a-z][a-z\d+.-]*:/i.test(value) || value.startsWith('/') || value.startsWith('#')) {
    return value;
  }
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return `mailto:${value}`;
  return `https://${value}`;
}

function hasValidWebDestination(href: string): boolean {
  const url = href.startsWith('//') ? `https:${href}` : href;
  if (!/^https?:/i.test(url)) return true;
  // URL parsing alone treats a path as a hostname in inputs like https:///notes.
  return /^https?:\/\/[^/\\?#\s]/i.test(url) && URL.canParse(url);
}

function toggleMark(editor: Editor, name: MarkName) {
  const chain = editor.chain().focus();
  switch (name) {
    case 'bold':
      return chain.toggleBold().run();
    case 'italic':
      return chain.toggleItalic().run();
    case 'strike':
      return chain.toggleStrike().run();
    case 'code':
      return chain.toggleCode().run();
    case 'highlight':
      return chain.toggleHighlight().run();
  }
}

/**
 * Floating toolbar over a text selection: marks + link editing. ⌘K opens the link field.
 * Hidden in code blocks and for node selections.
 */
export function BubbleToolbar({ editor }: { editor: Editor }) {
  const modifier = useShortcutModifier();
  const shortcutTitle = (label: string, key: string, shift = false) => {
    if (!modifier) return label;
    const shiftLabel = shift ? (modifier === '⌘' ? '⇧' : 'Shift+') : '';
    return `${label} (${modifier}${shiftLabel}${key})`;
  };
  const [linkMode, setLinkMode] = useState(false);
  const [href, setHref] = useState('');
  const [linkError, setLinkError] = useState('');
  const linkErrorId = useId();
  // shouldShow is registered with the plugin once; it reads link mode through this ref.
  const linkModeRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    linkModeRef.current = linkMode;
    if (!linkMode) return;
    // Focus on the next frame: TipTap's focus() command re-focuses the editor in a rAF, which
    // would otherwise steal focus back from an autofocused field right after a toolbar click.
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [linkMode]);

  useEffect(() => {
    editor.view.dispatch(editor.state.tr.setMeta(TOOLBAR_PLUGIN_KEY, 'updatePosition'));
  }, [editor, linkError, linkMode]);

  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      strike: e.isActive('strike'),
      code: e.isActive('code'),
      highlight: e.isActive('highlight'),
      link: e.isActive('link'),
      href: (e.getAttributes('link').href as string | undefined) ?? '',
    }),
  });

  const openLink = () => {
    setHref(active.href);
    setLinkMode(true);
  };

  // ⌘K / Ctrl+K inside the editor opens the link field for the current selection.
  useEffect(() => {
    const dom = editor.view.dom;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      if (editor.state.selection.empty || !editor.isEditable) return;
      event.preventDefault();
      setHref((editor.getAttributes('link').href as string | undefined) ?? '');
      setLinkMode(true);
    };
    dom.addEventListener('keydown', onKeyDown);
    return () => dom.removeEventListener('keydown', onKeyDown);
  }, [editor]);

  const closeLink = () => {
    setLinkMode(false);
    setLinkError('');
    editor.commands.focus();
  };

  const applyLink = () => {
    const value = normalizeHref(href);
    if (!value || !hasValidWebDestination(value)) {
      setLinkError(value ? 'Enter a valid link URL.' : 'Enter a link URL.');
      inputRef.current?.focus();
      return;
    }
    editor.chain().focus().extendMarkRange('link').setLink({ href: value }).run();
    setLinkError('');
    setLinkMode(false);
  };

  const onLinkKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      applyLink();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeLink();
    }
  };

  return (
    <BubbleMenu
      editor={editor}
      pluginKey={TOOLBAR_PLUGIN_KEY}
      options={{ placement: 'top', offset: 8, flip: true, shift: { padding: 8 } }}
      shouldShow={({ editor: e, state, from, to, element }) => {
        if (linkModeRef.current) return true;
        if (!e.isEditable || from === to) return false;
        if (state.selection instanceof NodeSelection || e.isActive('codeBlock')) return false;
        if (!state.doc.textBetween(from, to, ' ').trim()) return false;
        return e.view.hasFocus() || element.contains(document.activeElement);
      }}
      className="oat-editor-popup z-50 flex items-center gap-0.5 rounded-lg material-menu p-1 text-gray-1000"
      role="toolbar"
      aria-label="Text formatting"
    >
      {linkMode ? (
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-1">
            <Input
              ref={inputRef}
              aria-label="Link URL"
              aria-invalid={!!linkError}
              aria-describedby={linkError ? linkErrorId : undefined}
              placeholder="Paste or type a link…"
              className="h-8 w-64"
              value={href}
              onChange={(event) => {
                setHref(event.target.value);
                setLinkError('');
              }}
              onKeyDown={onLinkKeyDown}
            />
            <Button size="icon-sm" variant="ghost" aria-label="Apply link" onClick={applyLink}>
              <IconCheck />
            </Button>
          </div>
          {linkError && (
            <p id={linkErrorId} role="alert" className="px-2 pb-1 text-label-12 text-red-900">
              {linkError}
            </p>
          )}
        </div>
      ) : (
        <>
          {MARKS.map(({ name, label, key, shift, icon: Icon }) => (
            <Button
              key={name}
              size="icon-sm"
              variant="ghost"
              aria-label={label}
              title={shortcutTitle(label, key, shift)}
              aria-pressed={active[name]}
              className="aria-pressed:bg-gray-alpha-200 aria-pressed:text-gray-1000"
              onClick={() => toggleMark(editor, name)}
            >
              <Icon />
            </Button>
          ))}
          <Separator orientation="vertical" className="mx-0.5 h-5 data-vertical:self-center" />
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={active.link ? 'Edit link' : 'Add link'}
            title={shortcutTitle('Link', 'K')}
            aria-pressed={active.link}
            className="aria-pressed:bg-gray-alpha-200 aria-pressed:text-gray-1000"
            onClick={openLink}
          >
            <IconLink />
          </Button>
          {active.link ? (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Remove link"
              title="Remove link"
              onClick={() => editor.chain().focus().extendMarkRange('link').unsetLink().run()}
            >
              <IconUnlink />
            </Button>
          ) : null}
        </>
      )}
    </BubbleMenu>
  );
}
