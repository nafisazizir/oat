'use client';
import { useSidebar } from '@oat/ui/components/sidebar';
import { HomeDocuments, type HomeLinkProps } from '@oat/workspace-ui/home-documents';
import { homeDocuments } from '@oat/workspace-ui/home-model';
import { useTreeActions } from '@oat/workspace-ui/tree-actions';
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
export function HomeNotes({ documents }: { documents: DocumentNode[] }) {
  const hydrated = useHydrated();
  const { open, isMobile } = useSidebar();
  const { canCreate } = useTreeActions();
  // The sidebar's "New note" is out of sight on phones and while the sidebar is collapsed.
  const sidebarHidden = isMobile || !open;
  return (
    <HomeDocuments
      documents={homeDocuments(documents)}
      Link={HomeLink}
      timeZone={hydrated ? undefined : 'UTC'}
      emptyAction={canCreate && sidebarHidden ? <NewNoteButton /> : undefined}
    />
  );
}
