'use client';
import { Button } from '@oat/ui/components/button';
import { useSidebar } from '@oat/ui/components/sidebar';
import { HomeDocuments, type HomeLinkProps } from '@oat/workspace-ui/home-documents';
import { homeDocuments } from '@oat/workspace-ui/home-model';
import { useTreeActions } from '@oat/workspace-ui/tree-actions';
import { IconCalendarPlus } from '@tabler/icons-react';
import Link from 'next/link';
import { NewNoteButton } from '@/components/app-shell/new-note-button';
import type { DocumentNode } from '@/lib/tree';
import { useHydrated } from '@/lib/use-hydrated';

function HomeLink({ document, children, className }: HomeLinkProps) {
  return (
    <Link href={`/d/${document.id}`} data-testid="home-note-row" className={className}>
      {children}
    </Link>
  );
}
export function HomeNotes({
  documents,
  offerCalendar = false,
}: {
  documents: DocumentNode[];
  offerCalendar?: boolean;
}) {
  const hydrated = useHydrated();
  const { open, isMobile } = useSidebar();
  const { canCreate } = useTreeActions();
  // The sidebar's "New note" is out of sight on phones and while the sidebar is collapsed.
  const showNewNote = canCreate && (isMobile || !open);
  return (
    <HomeDocuments
      documents={homeDocuments(documents)}
      Link={HomeLink}
      timeZone={hydrated ? undefined : 'UTC'}
      emptyAction={
        showNewNote || offerCalendar ? (
          <div className="flex flex-col items-center gap-1">
            {showNewNote && <NewNoteButton />}
            {offerCalendar && (
              <Button
                variant="ghost"
                role="link"
                nativeButton={false}
                render={<Link href="/settings/integrations" />}
              >
                <IconCalendarPlus data-icon="inline-start" />
                Connect calendar
              </Button>
            )}
          </div>
        ) : undefined
      }
    />
  );
}
