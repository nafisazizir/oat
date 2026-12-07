'use client';

import { dueState, formatDue } from '@oat/editor/task-dates';
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@oat/ui/components/alert';
import { Avatar, AvatarFallback } from '@oat/ui/components/avatar';
import { Badge } from '@oat/ui/components/badge';
import { Button } from '@oat/ui/components/button';
import { Checkbox } from '@oat/ui/components/checkbox';
import { EmptyState } from '@oat/workspace-ui';
import { Item, ItemActions, ItemContent } from '@oat/ui/components/item';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@oat/ui/components/select';
import { Skeleton } from '@oat/ui/components/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@oat/ui/components/tabs';
import { cn } from '@oat/ui/lib/utils';
import {
  IconAlertCircle,
  IconCalendar,
  IconChecklist,
  IconCircleCheck,
  IconFileText,
  IconNotes,
} from '@tabler/icons-react';
import { useEffect, useRef, useState } from 'react';

import { formatDay } from './format';
import { featureListClass, featureRowClass } from './list-styles';
import {
  groupByDocument,
  TASK_DUE_FILTERS,
  TASK_STATUSES,
  TASK_VIEW_LABELS,
  TASK_VIEWS,
  type TaskDueFilter,
  type TaskItemDto,
  type TaskStatus,
  type TaskView,
} from './task-helpers';

import { useTasks } from './tasks-client';
import { setDoneRetryingOnce, toggleFailure } from './task-toggle';
import { TargetLink, useFeatureUi } from './provider';
import { useLocalDay } from './use-local-day';

const STATUS_LABELS: Record<TaskStatus, string> = { open: 'Open', done: 'Done', all: 'All' };
const COMPACT_VIEW_LABELS: Record<TaskView, string> = {
  assigned: 'Assigned',
  created: 'Created',
  all: 'Workspace',
};
const DUE_LABELS: Record<TaskDueFilter, string> = {
  any: 'Any due date',
  overdue: 'Overdue',
  soon: 'Due this week',
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return (
    (parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts.at(-1)?.[0] ?? '') : '')
  ).toUpperCase();
}

const EMPTY: Record<TaskView, { title: string; description: string }> = {
  assigned: {
    title: 'Nothing assigned to you',
    description:
      'Action items from meeting notes land here when they’re assigned to you. Enhance a meeting, or assign a task in any note.',
  },
  created: {
    title: 'No action items in your notes',
    description:
      'Add a to-do list to a note (type [] or /to-do), or enhance a meeting to pull out its next steps.',
  },
  all: {
    title: 'No action items yet',
    description: 'To-dos from every note you can see in this workspace show up here.',
  },
};

/**
 * `/tasks`: action items across meetings (8.4). Tabs pick whose items (assigned to me / created by me / all),
 * selects filter by status and due date; items are grouped by note, newest meetings first. Ticking an item writes
 * its note (with the version it was loaded at; a note changed meanwhile is re-read and the tick retried once).
 * Hosts own the controlled filters.
 */
export type TaskFilters = { view: TaskView; status: TaskStatus; due: TaskDueFilter };

/** How long a newly completed task stays visible in the Open list with an Undo action. */
export const COMPLETED_TASK_UNDO_MS = 4_000;

type TaskOverrides = {
  key: unknown;
  done: Map<string, boolean>;
  versions: Map<string, number>;
  undoing: Set<string>;
  dismissed: Set<string>;
};

const emptyOverrides = (key: unknown): TaskOverrides => ({
  key,
  done: new Map(),
  versions: new Map(),
  undoing: new Set(),
  dismissed: new Set(),
});

export function TasksView({
  value,
  onChange,
}: {
  value: TaskFilters;
  onChange(value: TaskFilters): void;
}) {
  const { view, status, due } = value;
  const { workspaceId, client, notify } = useFeatureUi();
  const today = useLocalDay();
  const [attempt, setAttempt] = useState(0);
  const state = useTasks({ view, status, due, today, workspaceId }, attempt);

  // Optimistic ticks, versions, and post-completion undo/dismissal state since the list loaded
  // (cleared when it reloads or filters change).
  const [overrides, setOverrides] = useState<TaskOverrides>(() => emptyOverrides(state.data));
  const current = overrides.key === state.data ? overrides : emptyOverrides(state.data);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());

  const dismissTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const dataRef = useRef(state.data);
  const statusRef = useRef(status);

  useEffect(() => {
    dataRef.current = state.data;
    statusRef.current = status;
    const timers = dismissTimers.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, [state.data, status]);

  const cancelDismiss = (id: string) => {
    const timer = dismissTimers.current.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      dismissTimers.current.delete(id);
    }
  };

  const patch = (key: unknown, fn: (o: TaskOverrides) => void) => {
    if (dataRef.current !== key) return;
    setOverrides((previous) => {
      const base = previous.key === key ? previous : emptyOverrides(key);
      const next: TaskOverrides = {
        key,
        done: new Map(base.done),
        versions: new Map(base.versions),
        undoing: new Set(base.undoing),
        dismissed: new Set(base.dismissed),
      };
      fn(next);
      return next;
    });
  };

  const scheduleDismiss = (id: string, key: unknown) => {
    cancelDismiss(id);
    patch(key, (o) => {
      o.undoing.add(id);
      o.dismissed.delete(id);
    });
    const timer = setTimeout(() => {
      dismissTimers.current.delete(id);
      patch(key, (o) => {
        o.undoing.delete(id);
        o.dismissed.add(id);
      });
    }, COMPLETED_TASK_UNDO_MS);
    dismissTimers.current.set(id, timer);
  };

  async function toggle(item: TaskItemDto, done: boolean) {
    const key = state.data;
    const version = current.versions.get(item.document.id) ?? item.document.version;
    const previousDone = current.done.get(item.id) ?? item.done;
    cancelDismiss(item.id);
    patch(key, (o) => {
      o.done.set(item.id, done);
      o.undoing.delete(item.id);
    });
    setPending((p) => new Set(p).add(item.id));
    try {
      const result = await setDoneRetryingOnce(client.tasks.update, item.id, done, version);
      if (dataRef.current !== key) return;
      patch(key, (o) => {
        o.done.set(item.id, done);
        o.versions.set(item.document.id, result.documentVersion);
      });
      if (statusRef.current === 'open' && done) {
        scheduleDismiss(item.id, key);
      }
    } catch (error) {
      if (dataRef.current === key) {
        patch(key, (o) => {
          if (previousDone === item.done) o.done.delete(item.id);
          else o.done.set(item.id, previousDone);
        });
      }
      const failure = toggleFailure(error);
      notify.error('Couldn’t update the task', { description: failure.description });
      if (failure.reload) {
        setAttempt((n) => n + 1);
      } else if (dataRef.current === key && statusRef.current === 'open' && previousDone) {
        scheduleDismiss(item.id, key);
      }
    } finally {
      setPending((p) => {
        const next = new Set(p);
        next.delete(item.id);
        return next;
      });
    }
  }

  const items = (state.items ?? []).filter((item) => !current.dismissed.has(item.id));
  const groups = groupByDocument(items);

  // The view switcher is a real tab list: the task list below is its panel.
  return (
    <Tabs
      value={view}
      onValueChange={(nextView) => {
        const next = nextView as TaskView;
        onChange({ ...value, view: next });
      }}
      className="gap-6"
    >
      <TaskToolbar value={value} onChange={onChange} />

      <TabsContent value={view} className="flex flex-col gap-6">
        {state.status === 'error' && (
          <Alert variant="destructive">
            <IconAlertCircle aria-hidden />
            <AlertTitle>
              {groups.length > 0 ? 'Couldn’t refresh tasks' : 'Couldn’t load tasks'}
            </AlertTitle>
            <AlertDescription>{state.message}</AlertDescription>
            <AlertAction>
              <Button size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
                Try again
              </Button>
            </AlertAction>
          </Alert>
        )}
        {state.status === 'loading' && !state.data ? (
          <TasksSkeleton />
        ) : groups.length === 0 && !state.nextCursor ? (
          state.status !== 'error' && (
            <EmptyState
              data-testid="tasks-empty"
              icon={status === 'done' ? IconCircleCheck : IconChecklist}
              titleAs="h2"
              title={
                status === 'done'
                  ? 'Nothing done yet'
                  : due !== 'any'
                    ? `Nothing ${due === 'overdue' ? 'overdue' : 'due this week'}`
                    : EMPTY[view].title
              }
              description={
                due !== 'any' || status === 'done'
                  ? 'Try another filter to see more.'
                  : EMPTY[view].description
              }
            />
          )
        ) : (
          <div
            className={cn(
              'flex flex-col gap-8 transition-opacity duration-150',
              state.status === 'loading' && 'opacity-60',
            )}
            aria-busy={state.status === 'loading'}
            data-testid="tasks-list"
          >
            {groups.map((group) => (
              <section
                key={group.document.id}
                className="flex flex-col gap-2"
                data-testid="task-group"
              >
                <GroupHeader>
                  {group.document.kind === 'meeting' ? (
                    <IconNotes aria-hidden className="size-4 shrink-0 text-gray-900" />
                  ) : (
                    <IconFileText aria-hidden className="size-4 shrink-0 text-gray-900" />
                  )}
                  <TargetLink
                    target={{ kind: 'document', id: group.document.id }}
                    className="min-w-0 truncate text-heading-14 text-gray-1000 underline-offset-4 hover:underline"
                  >
                    {group.document.title || 'Untitled'}
                  </TargetLink>
                  <span className="shrink-0 text-copy-13 text-gray-900 tabular-nums">
                    {formatDay(group.document.date)}
                  </span>
                </GroupHeader>
                <ul className={listClass}>
                  {group.items.map((item) => (
                    <TaskRow
                      key={item.id}
                      item={item}
                      done={current.done.get(item.id) ?? item.done}
                      busy={pending.has(item.id)}
                      undoing={current.undoing.has(item.id)}
                      today={today}
                      onToggle={(done) => void toggle(item, done)}
                    />
                  ))}
                </ul>
              </section>
            ))}
            {state.nextCursor && (
              <div className="flex flex-col items-center gap-2">
                {state.more === 'error' && (
                  <p role="alert" className="text-copy-13 text-gray-900">
                    Couldn’t load more tasks. Try again.
                  </p>
                )}
                <Button
                  variant="outline"
                  disabled={state.status !== 'done' || state.more === 'loading'}
                  onClick={state.loadMore}
                >
                  {state.more === 'loading' ? 'Loading…' : 'Load more tasks'}
                </Button>
              </div>
            )}
          </div>
        )}
      </TabsContent>
    </Tabs>
  );
}

const listClass = featureListClass;
const rowClass = cn(featureRowClass, 'min-h-14 items-start border-0 py-4');

function GroupHeader({ children }: { children: React.ReactNode }) {
  return <header className="flex h-5 items-center gap-2 ps-3">{children}</header>;
}

function TaskRow({
  item,
  done,
  busy,
  undoing,
  today,
  onToggle,
}: {
  item: TaskItemDto;
  done: boolean;
  busy: boolean;
  undoing: boolean;
  today: string;
  onToggle: (done: boolean) => void;
}) {
  const state = item.due && !done ? dueState(item.due, today) : undefined;
  return (
    <li>
      <Item size="sm" className={rowClass} data-testid="task-row" data-done={done || undefined}>
        <Checkbox
          checked={done}
          disabled={!item.document.canEdit || busy}
          onCheckedChange={(checked) => onToggle(checked)}
          aria-label={done ? `Mark “${item.text}” as not done` : `Mark “${item.text}” as done`}
          title={item.document.canEdit ? undefined : 'You can view this note but not edit it'}
          className="mt-0.5"
        />
        <ItemContent className="min-w-0">
          <TargetLink
            target={{ kind: 'document', id: item.document.id, blockId: item.blockId }}
            className={cn(
              'text-copy-14 text-gray-1000 underline-offset-4 hover:underline',
              done && 'text-gray-900 line-through decoration-gray-700',
            )}
          >
            {item.text}
          </TargetLink>
        </ItemContent>
        {(undoing || item.owner || item.due) && (
          <ItemActions className="h-6 gap-1.5">
            {undoing ? (
              <Button
                variant="outline"
                size="xs"
                disabled={busy}
                onClick={() => onToggle(false)}
                aria-label={`Undo completing “${item.text}”`}
                data-testid="task-undo"
              >
                Undo
              </Button>
            ) : (
              <>
                {item.owner && (
                  <Badge
                    variant="secondary"
                    className="h-6 max-w-40 gap-1.5 ps-0.5"
                    title={item.owner.email ?? item.owner.name}
                    data-testid="task-owner"
                  >
                    <Avatar aria-hidden className="size-5">
                      <AvatarFallback className="bg-gray-300 text-label-12 text-gray-1000">
                        {initials(item.owner.name)}
                      </AvatarFallback>
                    </Avatar>
                    <span className="truncate">{item.owner.isMe ? 'You' : item.owner.name}</span>
                  </Badge>
                )}
                {item.due && (
                  <Badge
                    variant={state === 'overdue' ? 'destructive' : 'secondary'}
                    className={cn('h-6', state === 'today' && 'bg-amber-200 text-amber-1000')}
                    title={`Due ${item.due}`}
                    data-testid="task-due"
                    data-state={state}
                  >
                    <IconCalendar data-icon="inline-start" aria-hidden />
                    {formatDue(item.due, today)}
                  </Badge>
                )}
              </>
            )}
          </ItemActions>
        )}
      </Item>
    </li>
  );
}

/** One note group with three rows: the same boxes the list lands in. */
function TasksSkeleton() {
  return (
    <div className="flex flex-col gap-8" role="status" aria-busy="true" aria-label="Loading tasks">
      {[3, 2].map((rows, group) => (
        <section key={group} className="flex flex-col gap-2">
          <GroupHeader>
            <Skeleton className="size-4 rounded-sm" />
            <Skeleton className="h-3.5 min-w-0 flex-1 max-w-48" />
            <Skeleton className="h-3.5 w-12" />
          </GroupHeader>
          <ul className={listClass}>
            {Array.from({ length: rows }, (_, row) => (
              <li key={row}>
                <Item size="sm" className={rowClass}>
                  <Skeleton className="mt-0.5 size-4 rounded-sm" />
                  <ItemContent className="min-w-0">
                    <div className="flex h-5 items-center">
                      <Skeleton className={cn('h-3.5', row % 2 ? 'w-1/2' : 'w-3/4')} />
                    </div>
                  </ItemContent>
                  <ItemActions className="h-6 gap-1.5">
                    <Skeleton className="h-6 w-16 rounded-md" />
                  </ItemActions>
                </Item>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** The page's Suspense fallback: the toolbar's footprint, then the list skeleton. */
export function TasksViewSkeleton() {
  const value: TaskFilters = { view: 'assigned', status: 'open', due: 'any' };
  return (
    <Tabs value={value.view} className="gap-6" aria-busy="true">
      <TaskToolbar value={value} onChange={() => {}} disabled />
      <TabsContent value={value.view} className="flex flex-col gap-6">
        <TasksSkeleton />
      </TabsContent>
    </Tabs>
  );
}

function TaskToolbar({
  value: valueFilters,
  onChange,
  disabled = false,
}: {
  value: TaskFilters;
  onChange(value: TaskFilters): void;
  disabled?: boolean;
}) {
  const { status, due } = valueFilters;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <TabsList
        aria-label="Whose tasks"
        className="rounded-md data-horizontal:h-8 max-sm:w-full max-sm:data-horizontal:h-11"
      >
        {TASK_VIEWS.map((v) => (
          <TabsTrigger
            key={v}
            value={v}
            disabled={disabled}
            aria-label={TASK_VIEW_LABELS[v]}
            data-testid={`tasks-view-${v}`}
          >
            <span className="sm:hidden">{COMPACT_VIEW_LABELS[v]}</span>
            <span className="hidden sm:inline">{TASK_VIEW_LABELS[v]}</span>
          </TabsTrigger>
        ))}
      </TabsList>
      <div className="flex items-center gap-2 max-sm:grid max-sm:w-full max-sm:grid-cols-[2fr_3fr]">
        <Select
          size="sm"
          disabled={disabled}
          variant="ghost"
          items={TASK_STATUSES.map((value) => ({ value, label: STATUS_LABELS[value] }))}
          value={status}
          onValueChange={(value) => {
            onChange({ ...valueFilters, status: value as TaskStatus });
          }}
        >
          <SelectTrigger
            aria-label="Status"
            data-testid="tasks-status"
            className="min-w-24 max-sm:w-full max-sm:border-gray-alpha-400 max-sm:data-[size=sm]:h-10"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {TASK_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {STATUS_LABELS[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          size="sm"
          disabled={disabled}
          variant="ghost"
          items={TASK_DUE_FILTERS.map((value) => ({ value, label: DUE_LABELS[value] }))}
          value={due}
          onValueChange={(value) => {
            onChange({ ...valueFilters, due: value as TaskDueFilter });
          }}
        >
          <SelectTrigger
            aria-label="Due date"
            data-testid="tasks-due"
            className="min-w-36 max-sm:w-full max-sm:border-gray-alpha-400 max-sm:data-[size=sm]:h-10"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {TASK_DUE_FILTERS.map((d) => (
              <SelectItem key={d} value={d}>
                {DUE_LABELS[d]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
