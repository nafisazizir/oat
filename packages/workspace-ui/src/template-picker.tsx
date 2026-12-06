'use client';

import type { TemplateDto, TemplateList } from '@oat/services/dto/templates';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@oat/ui/components/dropdown-menu';
import { Spinner } from '@oat/ui/components/spinner';
import { useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useWorkspaceHost } from './host';

export function TemplatePicker({
  workspaceId,
  label,
  trigger,
  onSelect,
  leading,
  align = 'end',
  children,
}: {
  workspaceId: string;
  label: string;
  trigger: ReactElement;
  onSelect: (templateId: string) => void;
  /** Menu items above the template list (a separator follows them). */
  leading?: ReactNode;
  align?: 'start' | 'end';
  children?: ReactNode;
}) {
  return (
    <Picker
      key={workspaceId}
      workspaceId={workspaceId}
      label={label}
      trigger={trigger}
      onSelect={onSelect}
      leading={leading}
      align={align}
    >
      {children}
    </Picker>
  );
}

function Picker({
  workspaceId,
  label,
  trigger,
  onSelect,
  leading,
  align,
  children,
}: Parameters<typeof TemplatePicker>[0]) {
  const { client } = useWorkspaceHost();
  const [templates, setTemplates] = useState<TemplateList | null>(null);
  const [loadError, setLoadError] = useState(false);
  const latestLoad = useRef(0);
  // Templates can be renamed, added or deleted elsewhere while the menu's host stays mounted, so every
  // open reloads; the last list stays visible meanwhile, and only the newest response is applied.
  const loadTemplates = (open: boolean) => {
    if (!open) return;
    const load = ++latestLoad.current;
    setLoadError(false);
    void client.templates.list(workspaceId).then(
      (list) => {
        if (load === latestLoad.current) setTemplates(list);
      },
      () => {
        if (load === latestLoad.current) setLoadError(true);
      },
    );
  };
  const item = (t: TemplateDto) => (
    <DropdownMenuItem key={t.id} data-testid="enhance-template" onClick={() => onSelect(t.id)}>
      {t.name}
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu size="sm" onOpenChange={loadTemplates}>
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent align={align} className="min-w-52">
        <DropdownMenuGroup>
          {leading && (
            <>
              {leading}
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuLabel>{label}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {loadError ? (
            <DropdownMenuItem disabled>Couldn’t load templates</DropdownMenuItem>
          ) : !templates ? (
            <DropdownMenuItem disabled>
              <Spinner />
              Loading…
            </DropdownMenuItem>
          ) : (
            <>
              {templates.builtins.map(item)}
              {templates.custom.length > 0 && <DropdownMenuSeparator />}
              {templates.custom.map(item)}
            </>
          )}
          {children}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
