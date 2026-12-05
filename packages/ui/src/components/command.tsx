'use client';

import * as React from 'react';
import { Command as CommandPrimitive } from 'cmdk';

import { cn } from '@oat/ui/lib/utils';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@oat/ui/components/dialog';
import { InputGroup, InputGroupAddon } from '@oat/ui/components/input-group';
import { IconSearch, IconCheck } from '@tabler/icons-react';

type Size = 'sm' | 'default' | 'lg';

const SizeContext = React.createContext<Size>('default');

function Command({
  className,
  size = 'default',
  ...props
}: React.ComponentProps<typeof CommandPrimitive> & { size?: Size }) {
  return (
    <SizeContext.Provider value={size}>
      <CommandPrimitive
        data-slot="command"
        data-size={size}
        className={cn(
          'group/command flex size-full flex-col overflow-hidden rounded-xl! bg-background-100 p-1 text-gray-1000 [--command-inset:calc(--spacing(3)+1px)] data-[size=lg]:[--command-inset:calc(--spacing(4)+1px)]',
          className,
        )}
        {...props}
      />
    </SizeContext.Provider>
  );
}

function CommandDialog({
  title = 'Command Palette',
  description = 'Search for a command to run...',
  children,
  className,
  showCloseButton = false,
  ...props
}: Omit<React.ComponentProps<typeof Dialog>, 'children'> & {
  title?: string;
  description?: string;
  className?: string;
  showCloseButton?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Dialog {...props}>
      <DialogContent
        className={cn('top-1/3 translate-y-0 overflow-hidden p-0', className)}
        showCloseButton={showCloseButton}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

function CommandInput({
  className,
  variant = 'secondary',
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Input> &
  Pick<React.ComponentProps<typeof InputGroup>, 'variant'>) {
  return (
    <div data-slot="command-input-wrapper" className="p-1 pb-0">
      <InputGroup variant={variant} size={React.useContext(SizeContext)}>
        <CommandPrimitive.Input
          data-slot="command-input"
          className={cn(
            'w-full text-label-14 outline-hidden disabled:cursor-not-allowed disabled:opacity-50',
            className,
          )}
          {...props}
        />
        <InputGroupAddon>
          <IconSearch className="size-4 shrink-0 text-gray-900" />
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}

function CommandList({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.List>) {
  return (
    <CommandPrimitive.List
      data-slot="command-list"
      className={cn(
        'no-scrollbar max-h-72 scroll-py-1 overflow-x-hidden overflow-y-auto outline-none',
        className,
      )}
      {...props}
    />
  );
}

function CommandEmpty({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Empty>) {
  return (
    <CommandPrimitive.Empty
      data-slot="command-empty"
      className={cn('py-6 text-center text-label-14', className)}
      {...props}
    />
  );
}

function CommandGroup({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Group>) {
  return (
    <CommandPrimitive.Group
      data-slot="command-group"
      className={cn(
        'overflow-hidden p-1 text-gray-1000 **:[[cmdk-group-heading]]:px-(--command-inset) **:[[cmdk-group-heading]]:py-1.5 **:[[cmdk-group-heading]]:text-label-12 **:[[cmdk-group-heading]]:text-gray-900 group-data-[size=sm]/command:**:[[cmdk-group-heading]]:py-1',
        className,
      )}
      {...props}
    />
  );
}

function CommandSeparator({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Separator>) {
  return (
    <CommandPrimitive.Separator
      data-slot="command-separator"
      aria-hidden="true"
      className={cn('-mx-1 h-px w-auto bg-gray-alpha-400', className)}
      {...props}
    />
  );
}

function CommandItem({
  className,
  children,
  asChild,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Item>) {
  const check = (
    <IconCheck className="ms-auto opacity-0 group-has-data-[slot=command-shortcut]/command-item:hidden group-data-[checked=true]/command-item:opacity-100" />
  );
  const content =
    asChild && React.isValidElement<{ children?: React.ReactNode }>(children) ? (
      React.cloneElement(children, undefined, children.props.children, check)
    ) : (
      <>
        {children}
        {check}
      </>
    );
  return (
    <CommandPrimitive.Item
      asChild={asChild}
      data-slot="command-item"
      className={cn(
        "group/command-item relative flex cursor-default items-center gap-1.5 rounded-sm px-(--command-inset) py-1.5 text-label-14 outline-hidden select-none group-data-[size=lg]/command:py-2 group-data-[size=sm]/command:py-1 active:bg-gray-alpha-200 in-data-[slot=dialog-content]:rounded-lg! data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 data-selected:bg-gray-alpha-100 data-selected:text-gray-1000 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 data-selected:**:[svg]:text-gray-1000",
        className,
      )}
      {...props}
    >
      {content}
    </CommandPrimitive.Item>
  );
}

function CommandShortcut({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <span
      data-slot="command-shortcut"
      className={cn(
        'ms-auto text-label-12 text-gray-900 group-data-selected/command-item:text-gray-1000',
        className,
      )}
      {...props}
    />
  );
}

export {
  Command,
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandShortcut,
  CommandSeparator,
};
