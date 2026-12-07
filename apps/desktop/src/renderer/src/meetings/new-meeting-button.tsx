import { SidebarMenuItem, SidebarMenuButton, SidebarMenuBadge } from '@oat/ui/components/sidebar';
import { Kbd } from '@oat/ui/components/kbd';
import { Button } from '@oat/ui/components/button';
import { Spinner } from '@oat/ui/components/spinner';
import { IconEdit } from '@tabler/icons-react';
import { useEffect } from 'react';

import { isNewNoteShortcut } from '../keyboard.ts';

export function NewMeetingButton({
  onClick,
  disabled,
  pending,
  sidebar = false,
}: {
  onClick: () => void;
  disabled: boolean;
  pending: boolean;
  sidebar?: boolean;
}) {
  useEffect(() => {
    if (disabled || pending) return;
    const onKey = (event: KeyboardEvent) => {
      if (!isNewNoteShortcut(event)) return;
      event.preventDefault();
      onClick();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [disabled, pending, onClick]);

  if (sidebar) {
    return (
      <SidebarMenuItem>
        <SidebarMenuButton
          className="app-no-drag"
          tooltip="New note · ⌘N"
          render={<button disabled={disabled || pending} />}
          aria-label="New note"
          disabled={disabled || pending}
          onClick={onClick}
          data-testid="new-meeting"
        >
          {pending ? <Spinner data-icon="inline-start" /> : <IconEdit />}
          <span>New note</span>
        </SidebarMenuButton>
        <SidebarMenuBadge>
          <Kbd>⌘N</Kbd>
        </SidebarMenuBadge>
      </SidebarMenuItem>
    );
  }

  return (
    <Button
      variant="secondary"
      size="sm"
      className="app-no-drag shrink-0"
      aria-label="New meeting note"
      disabled={disabled || pending}
      onClick={onClick}
      data-testid="new-meeting"
    >
      {pending ? <Spinner data-icon="inline-start" /> : <IconEdit />}
      <span>New meeting note</span>
    </Button>
  );
}
