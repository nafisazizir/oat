'use client';

import { TEMPLATE_LIMITS, templateInputSchema } from '@oat/ai/templates';
import { OatApiError } from '@oat/client';
import type { TemplateSection } from '@oat/core';
import { cn } from '@oat/ui';
import { Alert, AlertDescription, AlertTitle } from '@oat/ui/components/alert';
import { Button } from '@oat/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@oat/ui/components/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@oat/ui/components/dropdown-menu';
import { Input } from '@oat/ui/components/input';
import { Label } from '@oat/ui/components/label';
import { Spinner } from '@oat/ui/components/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@oat/ui/components/tabs';
import { Textarea } from '@oat/ui/components/textarea';
import {
  IconArrowDown,
  IconArrowUp,
  IconDots,
  IconGripVertical,
  IconPlus,
  IconTrash,
} from '@tabler/icons-react';
import { useWorkspaceHost } from './host';
import { registerBeforeWorkspaceLeave } from './switch-workspace';
import { useEffect, useId, useMemo, useRef, useState, useTransition } from 'react';
import { toast } from 'sonner';

import { DeleteTemplateDialog } from './delete-template-dialog';
import type { TemplateInput as TemplateFields } from '@oat/ai/templates';
import { TemplatePreview } from './template-preview';

type EditableSection = TemplateSection & { key: string };

let keySeq = 0;
const newKey = () => `s${++keySeq}`;
const withKeys = (sections: readonly TemplateSection[]): EditableSection[] =>
  sections.map((s) => ({ heading: s.heading, instructions: s.instructions, key: newKey() }));

const fieldsOf = (name: string, instructions: string, sections: readonly TemplateSection[]) => ({
  name,
  instructions,
  sections: sections.map(({ heading, instructions: how }) => ({ heading, instructions: how })),
});

const sameFields = (a: TemplateFields, b: TemplateFields) =>
  JSON.stringify(a) === JSON.stringify(b);

type CreatedDraft = { fields: TemplateFields; saved: TemplateFields; updatedAt: string };
const createdDrafts = new Map<string, () => CreatedDraft | null>();

function takeCreatedDraft(key: string) {
  const read = createdDrafts.get(key);
  createdDrafts.delete(key);
  return read?.();
}

function readDraft(key: string): TemplateFields | null {
  try {
    const draft = JSON.parse(
      window.sessionStorage.getItem(key) ?? 'null',
    ) as Partial<TemplateFields> | null;
    if (
      draft &&
      typeof draft.name === 'string' &&
      typeof draft.instructions === 'string' &&
      Array.isArray(draft.sections) &&
      draft.sections.every(
        (section) =>
          typeof section?.heading === 'string' && typeof section.instructions === 'string',
      )
    ) {
      return { name: draft.name, instructions: draft.instructions, sections: draft.sections };
    }
  } catch {
    return null;
  }
  return null;
}

function writeDraft(key: string, draft: TemplateFields | null) {
  try {
    if (draft) window.sessionStorage.setItem(key, JSON.stringify(draft));
    else window.sessionStorage.removeItem(key);
  } catch {
    // Storage may be unavailable; the editor still holds the current values.
  }
}

function move<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

export type TemplateEditorProps =
  | {
      mode: 'create';
      accountId: string;
      workspaceId: string;
      initial: TemplateFields;
    }
  | {
      mode: 'edit';
      accountId: string;
      workspaceId: string;
      templateId: string;
      updatedAt: string;
      initial: TemplateFields;
      canDuplicate: boolean;
    };

/**
 * Custom template editor: name, description, and ordered sections (drag the grip or use the arrow keys on
 * it to reorder; add/remove), with a live preview. Saves the whole template in one request.
 */
export function TemplateEditor(props: TemplateEditorProps) {
  const host = useWorkspaceHost();
  const { registerNavigationGuard } = host;
  const ids = useId();
  const [saved, setSaved] = useState<TemplateFields>(props.initial);
  const [expectedUpdatedAt, setExpectedUpdatedAt] = useState(
    props.mode === 'edit' ? props.updatedAt : '',
  );
  const [conflict, setConflict] = useState(false);
  const [name, setName] = useState(props.initial.name);
  const [instructions, setInstructions] = useState(props.initial.instructions);
  // First render: keys from the position, so the server and the client agree (the module counter keeps
  // counting across server requests: a hydration mismatch of the section field ids, found in 9.3).
  const [sections, setSections] = useState<EditableSection[]>(() =>
    props.initial.sections.map((s, i) => ({
      heading: s.heading,
      instructions: s.instructions,
      key: `initial-${i}`,
    })),
  );
  const [pending, startTransition] = useTransition();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());

  const fields = useMemo(
    () => fieldsOf(name, instructions, sections),
    [name, instructions, sections],
  );
  const draftScope = `oat:template-draft:v1:${encodeURIComponent(props.accountId)}:${encodeURIComponent(props.workspaceId)}`;
  const draftKey = props.mode === 'create' ? draftScope : null;
  const createdKey = props.mode === 'edit' ? `${draftScope}:${props.templateId}` : null;
  const createCompleted = useRef(false);
  const latest = useRef(fields);
  useEffect(() => {
    if (draftKey && !createCompleted.current && latest.current !== fields) {
      writeDraft(draftKey, sameFields(fields, saved) ? null : fields);
    }
    latest.current = fields;
  }, [draftKey, fields, saved]);

  useEffect(() => {
    const created = createdKey ? takeCreatedDraft(createdKey) : undefined;
    const draft = created?.fields ?? (draftKey && readDraft(draftKey));
    if (!draft) return;
    // The browser draft is only available after hydration and may be incomplete.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setName(draft.name);
    setInstructions(draft.instructions);
    setSections(withKeys(draft.sections));
    if (created) {
      setSaved(created.saved);
      setExpectedUpdatedAt(created.updatedAt);
    }
  }, [createdKey, draftKey]);

  const dirty = props.mode === 'create' || !sameFields(fields, saved);
  const validation = templateInputSchema.safeParse(fields);
  const firstIssue = validation.success ? null : validation.error.issues[0]!.message;

  const duplicateHeadings = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of sections) {
      const key = s.heading.trim().toLocaleLowerCase();
      if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [sections]);

  useEffect(() => {
    if (!dirty || props.mode === 'create') return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    const unregisterNavigation = registerNavigationGuard?.(async () =>
      window.confirm('You have unsaved template changes. Discard them and leave?'),
    );
    const unregisterWorkspace = registerBeforeWorkspaceLeave(() =>
      window.confirm('You have unsaved template changes. Discard them and switch workspaces?'),
    );
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      unregisterNavigation?.();
      unregisterWorkspace();
    };
  }, [dirty, props.mode, registerNavigationGuard]);

  function updateSection(key: string, patch: Partial<TemplateSection>) {
    setSections((list) => list.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  }

  function moveSection(from: number, to: number, announce = true) {
    if (to < 0 || to >= sections.length || from === to) return;
    const heading = sections[from]!.heading.trim() || 'Untitled section';
    setSections((list) => move(list, from, to));
    if (announce) {
      setAnnouncement(`Moved ${heading} to position ${to + 1} of ${sections.length}.`);
    }
  }

  function addSection() {
    const key = newKey();
    setSections((list) => [...list, { key, heading: '', instructions: '' }]);
    // Focus the new heading once it renders.
    requestAnimationFrame(() =>
      rowRefs.current.get(key)?.querySelector<HTMLInputElement>('input')?.focus(),
    );
  }

  function removeSection(index: number) {
    const heading = sections[index]!.heading.trim() || 'Untitled section';
    setSections((list) => list.filter((_, i) => i !== index));
    setAnnouncement(`Removed ${heading}.`);
  }

  function save() {
    if (!validation.success) {
      setShowErrors(true);
      toast.error(firstIssue ?? 'Check the template for errors.');
      return;
    }
    const data = validation.data;
    const sent = fields;
    startTransition(async () => {
      try {
        if (props.mode === 'create') {
          const { template } = await host.client.templates.create({
            workspaceId: props.workspaceId,
            ...data,
          });
          createCompleted.current = true;
          createdDrafts.set(`${draftScope}:${template.id}`, () => {
            const current = latest.current;
            if (sameFields(current, sent)) return null;
            return {
              fields: current,
              saved: fieldsOf(template.name, template.instructions, template.sections),
              updatedAt: template.updatedAt,
            };
          });
          if (draftKey) writeDraft(draftKey, null);
          toast.success('Template created');
          host.navigate({ view: 'template', id: template.id }, { replace: true });
          host.refresh();
          return;
        }
        const { template } = await host.client.templates.update(props.templateId, {
          ...data,
          expectedUpdatedAt,
        });
        const next = {
          name: template.name,
          instructions: template.instructions,
          sections: template.sections,
        };
        setSaved(next);
        setExpectedUpdatedAt(template.updatedAt);
        // Only adopt the server's (trimmed) copy if nothing was typed while the request was in flight;
        // otherwise keep the newer text, which then simply shows as unsaved.
        if (sameFields(latest.current, sent)) {
          setName(next.name);
          setInstructions(next.instructions);
          setSections((list) =>
            list.map((s, i) => ({ ...s, ...next.sections[i] }) as EditableSection),
          );
          setShowErrors(false);
        }
        toast.success('Template saved');
        host.refresh();
      } catch (error) {
        if (error instanceof OatApiError && error.code === 'stale_version') {
          setConflict(true);
        } else {
          toast.error((error as Error).message);
        }
      }
    });
  }

  function discard() {
    function reset(next: TemplateFields) {
      setName(next.name);
      setInstructions(next.instructions);
      setSections(withKeys(next.sections));
      setShowErrors(false);
    }
    if (!conflict || props.mode !== 'edit') {
      reset(saved);
      return;
    }
    startTransition(async () => {
      try {
        const { template } = await host.client.templates.get(props.templateId, props.workspaceId);
        if (!sameFields(latest.current, fields)) return;
        const next = {
          name: template.name,
          instructions: template.instructions,
          sections: template.sections,
        };
        reset(next);
        setSaved(next);
        setExpectedUpdatedAt(template.updatedAt);
        setConflict(false);
      } catch (error) {
        toast.error((error as Error).message);
      }
    });
  }

  function cancelCreate() {
    if (draftKey) writeDraft(draftKey, null);
    host.navigate({ view: 'templates' });
  }

  function duplicate(confirmed = false) {
    if (props.mode !== 'edit') return;
    if (dirty && !confirmed) {
      setConfirmDuplicate(true);
      return;
    }
    setConfirmDuplicate(false);
    startTransition(async () => {
      try {
        const { template } = await host.client.templates.duplicate({
          workspaceId: props.workspaceId,
          fromTemplateId: props.templateId,
        });
        toast.success(`Created ${template.name}`);
        host.navigate({ view: 'template', id: template.id }, { confirmed });
        host.refresh();
      } catch (error) {
        toast.error((error as Error).message);
      }
    });
  }

  const nameInvalid = showErrors && !name.trim();

  return (
    <div className="flex flex-col gap-8" data-testid="template-editor">
      {conflict && (
        <Alert>
          <AlertTitle>This template changed elsewhere</AlertTitle>
          <AlertDescription>
            Your edits are still here. Copy any changes you want to keep before loading the latest
            version.
          </AlertDescription>
          <Button
            variant="outline"
            size="sm"
            className="mt-2 w-fit"
            onClick={discard}
            disabled={pending}
          >
            Discard &amp; use latest
          </Button>
        </Alert>
      )}
      <div className="flex flex-col gap-1">
        <div className="flex items-start gap-2">
          <Label htmlFor={`${ids}-name`} className="sr-only">
            Template name
          </Label>
          <Input
            id={`${ids}-name`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Template name"
            maxLength={TEMPLATE_LIMITS.name}
            aria-invalid={nameInvalid || undefined}
            className="h-auto border-transparent bg-transparent px-0 py-1 text-heading-32 shadow-none focus-visible:border-transparent focus-visible:ring-0"
          />
          {props.mode === 'edit' && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Template actions"
                    className="mt-1.5"
                  />
                }
              >
                <IconDots />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {props.canDuplicate && (
                  <DropdownMenuItem onClick={() => duplicate()} disabled={pending}>
                    Duplicate
                  </DropdownMenuItem>
                )}
                {props.canDuplicate && <DropdownMenuSeparator />}
                <DropdownMenuItem variant="destructive" onClick={() => setDeleteOpen(true)}>
                  <IconTrash />
                  Delete template
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <Label htmlFor={`${ids}-description`} className="sr-only">
          Description
        </Label>
        <Textarea
          id={`${ids}-description`}
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          placeholder="What is this template for? Anything the AI should keep in mind for the whole note."
          maxLength={TEMPLATE_LIMITS.instructions}
          className="min-h-0 resize-none border-transparent bg-transparent px-0 text-copy-16 text-gray-900 shadow-none focus-visible:border-transparent focus-visible:ring-0"
        />
      </div>

      <Tabs defaultValue="sections" className="gap-6">
        <TabsList>
          <TabsTrigger value="sections">Sections</TabsTrigger>
          <TabsTrigger value="preview">Preview</TabsTrigger>
        </TabsList>

        <TabsContent value="sections" className="flex flex-col gap-3">
          <p className="text-copy-14 text-gray-900">
            Enhanced notes follow these sections in order. Tell the AI what belongs in each.
          </p>
          <ol className="flex flex-col gap-3" aria-label="Sections">
            {sections.map((section, index) => {
              const headingId = `${ids}-heading-${section.key}`;
              const isDuplicate =
                (duplicateHeadings.get(section.heading.trim().toLocaleLowerCase()) ?? 0) > 1;
              const headingInvalid = (showErrors && !section.heading.trim()) || isDuplicate;
              const label = section.heading.trim() || `Section ${index + 1}`;
              return (
                <li
                  key={section.key}
                  ref={(el) => {
                    if (el) rowRefs.current.set(section.key, el);
                    else rowRefs.current.delete(section.key);
                  }}
                  data-testid="template-section"
                  className={cn(
                    'group/section flex gap-2 rounded-xl border border-gray-alpha-400 p-3 transition-[opacity,box-shadow] duration-150',
                    dragKey === section.key && 'opacity-50 ring-2 ring-gray-600/50',
                  )}
                  onDragOver={(event) => {
                    if (!dragKey) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'move';
                    const from = sections.findIndex((s) => s.key === dragKey);
                    const rect = event.currentTarget.getBoundingClientRect();
                    const before = event.clientY < rect.top + rect.height / 2;
                    let to = before ? index : index + 1;
                    if (from < to) to -= 1;
                    if (from !== to) moveSection(from, to, false);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (!dragKey) return;
                    const at = sections.findIndex((s) => s.key === dragKey);
                    setAnnouncement(`Moved ${label} to position ${at + 1} of ${sections.length}.`);
                  }}
                >
                  <div className="flex flex-col items-center gap-1 pt-1">
                    <button
                      type="button"
                      draggable
                      aria-label={`Reorder ${label}`}
                      aria-describedby={`${ids}-reorder-help`}
                      data-testid="section-handle"
                      className="flex size-7 cursor-grab items-center justify-center rounded-md text-gray-900 outline-none hover:bg-gray-alpha-100 hover:text-gray-1000 focus-visible:ring-3 focus-visible:ring-gray-600/50 active:cursor-grabbing"
                      onDragStart={(event) => {
                        event.dataTransfer.effectAllowed = 'move';
                        event.dataTransfer.setData('text/plain', label);
                        const row = rowRefs.current.get(section.key);
                        if (row) event.dataTransfer.setDragImage(row, 24, 20);
                        setDragKey(section.key);
                      }}
                      onDragEnd={() => setDragKey(null)}
                      onKeyDown={(event) => {
                        if (event.key === 'ArrowUp') {
                          event.preventDefault();
                          moveSection(index, index - 1);
                        } else if (event.key === 'ArrowDown') {
                          event.preventDefault();
                          moveSection(index, index + 1);
                        }
                      }}
                    >
                      <IconGripVertical aria-hidden className="size-4" />
                    </button>
                    <span
                      className="text-label-12 text-gray-900 tabular-nums"
                      aria-hidden
                      data-testid="section-number"
                    >
                      {index + 1}
                    </span>
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <div className="flex items-center gap-2">
                      <Label htmlFor={headingId} className="sr-only">
                        Section {index + 1} heading
                      </Label>
                      <Input
                        id={headingId}
                        value={section.heading}
                        onChange={(e) => updateSection(section.key, { heading: e.target.value })}
                        placeholder="Heading"
                        maxLength={TEMPLATE_LIMITS.heading}
                        aria-invalid={headingInvalid || undefined}
                        aria-describedby={isDuplicate ? `${headingId}-error` : undefined}
                        className="text-label-14"
                      />
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`${label} options`}
                              className="text-gray-900"
                            />
                          }
                        >
                          <IconDots />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            disabled={index === 0}
                            onClick={() => moveSection(index, index - 1)}
                          >
                            <IconArrowUp />
                            Move up
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={index === sections.length - 1}
                            onClick={() => moveSection(index, index + 1)}
                          >
                            <IconArrowDown />
                            Move down
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            disabled={sections.length <= TEMPLATE_LIMITS.minSections}
                            onClick={() => removeSection(index)}
                          >
                            <IconTrash />
                            Remove section
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                    {isDuplicate && (
                      <p id={`${headingId}-error`} className="text-copy-13 text-red-900">
                        Another section already uses this heading.
                      </p>
                    )}
                    <Label htmlFor={`${headingId}-instructions`} className="sr-only">
                      Section {index + 1} instructions
                    </Label>
                    <Textarea
                      id={`${headingId}-instructions`}
                      value={section.instructions}
                      onChange={(e) => updateSection(section.key, { instructions: e.target.value })}
                      placeholder="What should go in this section?"
                      maxLength={TEMPLATE_LIMITS.sectionInstructions}
                      className="min-h-14 resize-none"
                    />
                  </div>
                </li>
              );
            })}
          </ol>
          <p id={`${ids}-reorder-help`} className="sr-only">
            Drag to reorder, or press the up and down arrow keys.
          </p>
          <div aria-live="polite" className="sr-only">
            {announcement}
          </div>
          <Button
            variant="outline"
            className="self-start"
            onClick={addSection}
            disabled={sections.length >= TEMPLATE_LIMITS.maxSections}
          >
            <IconPlus data-icon="inline-start" />
            Add section
          </Button>
          {sections.length >= TEMPLATE_LIMITS.maxSections && (
            <p className="text-copy-13 text-gray-900">
              Templates can have up to {TEMPLATE_LIMITS.maxSections} sections.
            </p>
          )}
        </TabsContent>

        <TabsContent value="preview">
          <TemplatePreview name={name} instructions={instructions} sections={fields.sections} />
        </TabsContent>
      </Tabs>

      <div className="sticky bottom-0 z-20 -mx-6 -mb-10 border-t border-gray-alpha-400 bg-background-100 sm:-mx-8 sm:-mb-14">
        <div className="flex items-center justify-between gap-3 px-6 py-3 sm:px-8">
          <p className="truncate text-copy-14 text-gray-900" data-testid="save-status">
            {props.mode === 'create'
              ? 'New template'
              : conflict
                ? 'Changes not saved'
                : dirty
                  ? showErrors && firstIssue
                    ? firstIssue
                    : 'Unsaved changes'
                  : 'All changes saved'}
          </p>
          <div className="flex shrink-0 items-center gap-2">
            {props.mode === 'create' ? (
              <Button variant="ghost" onClick={cancelCreate} disabled={pending}>
                Cancel
              </Button>
            ) : (
              !conflict && (
                <Button variant="ghost" onClick={discard} disabled={!dirty || pending}>
                  Discard
                </Button>
              )
            )}
            <Button onClick={save} disabled={!dirty || pending || conflict}>
              {pending && <Spinner data-icon="inline-start" />}
              {props.mode === 'create' ? 'Create template' : 'Save'}
            </Button>
          </div>
        </div>
      </div>

      <Dialog open={confirmDuplicate} onOpenChange={setConfirmDuplicate}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Duplicate without your changes?</DialogTitle>
            <DialogDescription>
              The copy is made from the last saved version. Save first to include your edits.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmDuplicate(false)}>
              Cancel
            </Button>
            <Button onClick={() => duplicate(true)}>Duplicate saved version</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {props.mode === 'edit' && (
        <DeleteTemplateDialog
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
          templateId={props.templateId}
          name={saved.name}
        />
      )}
    </div>
  );
}
