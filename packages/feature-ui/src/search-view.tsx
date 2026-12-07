'use client';

import { Button } from '@oat/ui/components/button';
import { EmptyState } from '@oat/workspace-ui';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@oat/ui/components/input-group';
import { Skeleton } from '@oat/ui/components/skeleton';
import { Spinner } from '@oat/ui/components/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@oat/ui/components/tabs';
import {
  IconFileText,
  IconNotes,
  IconSearch,
  IconSearchOff,
  IconWaveSine,
  type Icon,
} from '@tabler/icons-react';
import { memo, useEffect, useRef, useState } from 'react';

import { formatDay } from './format';
import { featureListClass, featureRowClass } from './list-styles';
import {
  formatTimestamp,
  MAX_SEARCH_QUERY_LENGTH,
  searchResultCount,
  type NoteHit,
  type SearchResponse,
  type SearchSection,
  type TranscriptHit,
} from './helpers';

import { Highlight } from './highlight';
import { ResultList } from './result-list';
import { useSearch } from './use-search';
import { TargetLink, useFeatureUi } from './provider';
import { mergeSearchPages, searchSources, type SearchResult } from './sources';

type Tab = 'notes' | 'transcripts';
const PAGE = 20;

const rowClass = `${featureRowClass} flex gap-3 px-3 py-4 outline-none focus-visible:bg-gray-alpha-100 focus-visible:ring-3 focus-visible:ring-gray-600/50 focus-visible:ring-inset`;
const listClass = featureListClass;
const resultsClass = `${listClass} transition-opacity duration-150 aria-busy:opacity-60`;

const NoteRow = memo(function NoteRow({ hit }: { hit: NoteHit }) {
  const RowIcon = hit.kind === 'meeting' ? IconNotes : IconFileText;
  return (
    <TargetLink
      target={{ kind: 'document', id: hit.id }}
      className={rowClass}
      data-testid="search-page-note"
    >
      <RowIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-gray-900" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-baseline gap-3">
          <Highlight
            className="min-w-0 flex-1 truncate text-label-14 text-gray-1000"
            html={hit.title ? hit.titleHtml : 'Untitled'}
          />
          <span className="shrink-0 text-copy-13 text-gray-900 tabular-nums">
            {hit.visibility === 'private' ? 'Private · ' : ''}
            {formatDay(hit.updatedAt)}
          </span>
        </div>
        {hit.snippetHtml && (
          <Highlight className="line-clamp-2 text-copy-14 text-gray-900" html={hit.snippetHtml} />
        )}
      </div>
    </TargetLink>
  );
});

const TranscriptRow = memo(function TranscriptRow({ hit }: { hit: TranscriptHit }) {
  const speaker = hit.speakerLabel ?? (hit.source === 'mic' ? 'Me' : 'Them');
  return (
    <TargetLink
      target={{ kind: 'document', id: hit.documentId, timeMs: hit.startMs }}
      className={rowClass}
      data-testid="search-page-transcript"
    >
      <IconWaveSine aria-hidden className="mt-0.5 size-4 shrink-0 text-gray-900" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-baseline gap-3">
          <span className="min-w-0 flex-1 truncate text-label-14 text-gray-1000">
            {hit.documentTitle || 'Untitled'}
          </span>
          <span className="shrink-0 text-copy-13 text-gray-900 tabular-nums">
            {formatDay(hit.updatedAt)}
          </span>
        </div>
        <p className="flex flex-col gap-1 text-copy-14 text-gray-1000 sm:flex-row sm:gap-2">
          <span className="flex min-w-0 gap-2 sm:contents">
            <span className="shrink-0 text-copy-14-mono text-gray-900 tabular-nums">
              {formatTimestamp(hit.startMs)}
            </span>
            <span className="truncate text-gray-900 sm:max-w-1/3 sm:shrink-0" title={speaker}>
              {speaker}
            </span>
          </span>
          <Highlight className="line-clamp-2 min-w-0" html={hit.snippetHtml} />
        </p>
      </div>
    </TargetLink>
  );
});

/** Same box as a result row with a one-line snippet, so results land without a jump. */
function ResultsSkeleton() {
  return (
    <div className={listClass} aria-hidden>
      {[0, 1, 2, 3].map((row) => (
        <div key={row} className={rowClass}>
          <Skeleton className="mt-0.5 size-4 shrink-0 rounded-sm" />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex h-5 items-center justify-between gap-3">
              <Skeleton className="h-3.5 w-2/5" />
              <Skeleton className="h-3 w-16" />
            </div>
            <div className="flex h-5 items-center">
              <Skeleton className="h-3.5 w-4/5" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function SearchEmpty({
  icon: EmptyIcon,
  title,
  children,
  action,
}: {
  icon: Icon;
  title: string;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <EmptyState
      icon={EmptyIcon}
      title={title}
      titleAs="h2"
      description={children}
      data-testid="search-empty"
    >
      {action}
    </EmptyState>
  );
}

const code = 'rounded-sm bg-gray-100 px-1 text-copy-13-mono text-gray-1000';

type Extra = {
  for?: SearchResponse;
  page?: SearchResult;
};

type SettledResults = { data: SearchResponse; tab: Tab; count: number; added: number };

const countLabel = (section?: SearchSection<unknown>) =>
  section ? `${section.items.length}${section.nextCursor ? '+' : ''}` : '';

/**
 * `/search`: a query box, Notes / Transcripts tabs over `/api/search` (active workspace), "Load more"
 * pages. The query and tab live in the URL (`?q=&tab=`), updated in place without a navigation.
 */
export function SearchView({
  query,
  onQueryChange,
  type: tab,
  onTypeChange,
}: {
  query: string;
  onQueryChange(query: string): void;
  type: Tab;
  onTypeChange(type: Tab): void;
}) {
  const { workspaceId, searchSources: sources, notify } = useFeatureUi();
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState<{ forQuery: string; value: string }>();
  if (draft && draft.forQuery !== query) setDraft(undefined);
  const inputQuery = draft?.forQuery === query ? draft.value : query;
  const search = useSearch(inputQuery, { type: 'all', workspaceId, limit: PAGE, attempt });
  // "Load more" pages per tab, kept only while the first page they continue is on screen.
  const [more, setMore] = useState<Extra>({});
  const [loadingMore, setLoadingMore] = useState<{ data: SearchResponse; tab: Tab }>();
  const paging = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      paging.current?.abort();
    },
    [inputQuery, workspaceId, sources],
  );

  const result = search.status === 'done' || search.status === 'loading' ? search : undefined;
  const data = result?.data;
  const extra: Extra = more.for === data ? more : { for: data };
  const merged = data
    ? mergeSearchPages(
        {
          data,
          offline: result?.offline ?? false,
          serverDocuments: result?.serverDocuments ?? new Set(),
        },
        extra.page,
      ).data
    : undefined;
  const notes = merged?.notes ?? { items: [], nextCursor: null };
  const transcripts = merged?.transcripts ?? { items: [], nextCursor: null };

  async function loadMore(which: Tab) {
    const cursor = (which === 'notes' ? notes : transcripts).nextCursor;
    if (!cursor || !data) return;
    paging.current?.abort();
    const controller = new AbortController();
    paging.current = controller;
    setLoadingMore({ data, tab: which });
    setSettled((previous) => (previous?.added ? { ...previous, added: 0 } : previous));
    try {
      const page = await searchSources(sources, data.query, {
        type: which,
        workspaceId,
        limit: PAGE,
        cursor,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setMore({ for: data, page: extra.page ? mergeSearchPages(extra.page, page) : page });
    } catch {
      if (!controller.signal.aborted) notify.error('Couldn’t load more results.');
    } finally {
      if (paging.current === controller) setLoadingMore(undefined);
    }
  }

  const q = inputQuery.trim();
  const pending = search.status === 'loading';
  const offline = search.status === 'done' && search.offline;
  const count = (tab === 'notes' ? notes : transcripts).items.length;
  const [settled, setSettled] = useState<SettledResults>();
  let status = pending ? 'Searching…' : '';
  if (search.status === 'done') {
    const continuing = settled?.data === search.data && settled.tab === tab;
    if (!continuing || settled.count !== count) {
      setSettled({
        data: search.data,
        tab,
        count,
        added: continuing ? Math.max(0, count - settled.count) : 0,
      });
    }
    const added = continuing ? settled.added : 0;
    status = count
      ? `${added ? `${searchResultCount(added, tab, true)} loaded. ` : ''}${searchResultCount(count, tab)} shown.`
      : `No ${tab === 'notes' ? 'notes' : 'transcript lines'} match.`;
    if (loadingMore?.data === search.data && loadingMore.tab === tab) {
      status = `Loading more ${tab === 'notes' ? 'notes' : 'transcript lines'}…`;
    }
  } else if (settled) {
    setSettled(undefined);
  }

  return (
    <div className="flex flex-col gap-6">
      <form
        role="search"
        onSubmit={(event) => event.preventDefault()}
        className="flex flex-col gap-2"
      >
        <InputGroup size="lg">
          <InputGroupInput
            autoFocus
            type="search"
            aria-label="Search notes and transcripts"
            placeholder="Search notes and transcripts…"
            value={inputQuery}
            onChange={(event) => {
              const next = event.target.value;
              if (next.length > MAX_SEARCH_QUERY_LENGTH) {
                setDraft({ forQuery: query, value: next });
              } else {
                setDraft(undefined);
                onQueryChange(next);
              }
            }}
          />
          <InputGroupAddon>
            {pending ? <Spinner aria-hidden /> : <IconSearch aria-hidden />}
          </InputGroupAddon>
        </InputGroup>
      </form>

      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {offline && 'Offline — showing notes on this device. '}
        {status}
      </p>
      {offline && (
        <p aria-hidden className="text-copy-13 text-gray-900">
          Offline — showing notes on this device
        </p>
      )}
      {search.status === 'validation' ? (
        <p role="alert" className="text-copy-14 text-red-900">
          {search.message}
        </p>
      ) : !q ? (
        <SearchEmpty icon={IconSearch} title="Search your workspace">
          Find notes by title or content, and the moment something was said in a meeting. Use quotes
          for an exact phrase, <code className={code}>-word</code> to exclude and{' '}
          <code className={code}>or</code> for either.
        </SearchEmpty>
      ) : search.status === 'error' ? (
        <SearchEmpty
          icon={IconSearchOff}
          title="Search isn’t available right now"
          action={
            <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
          }
        >
          Check your connection and try again.
        </SearchEmpty>
      ) : (
        <Tabs
          value={tab}
          onValueChange={(value) => {
            onTypeChange(value as Tab);
          }}
          className="gap-4"
        >
          <TabsList>
            <TabsTrigger value="notes">
              Notes
              {data && (
                <span className="text-label-13 text-gray-900 tabular-nums">
                  {countLabel(notes)}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="transcripts">
              Transcripts
              {data && (
                <span className="text-label-13 text-gray-900 tabular-nums">
                  {countLabel(transcripts)}
                </span>
              )}
            </TabsTrigger>
          </TabsList>
          {(['notes', 'transcripts'] as const).map((which) => {
            const section = which === 'notes' ? notes : transcripts;
            return (
              <TabsContent key={which} value={which} keepMounted className="flex flex-col gap-4">
                {!data ? (
                  <ResultsSkeleton />
                ) : section.items.length === 0 ? (
                  pending ? (
                    <ResultsSkeleton />
                  ) : (
                    <SearchEmpty
                      icon={IconSearchOff}
                      title={
                        which === 'notes'
                          ? `No notes match “${q}”`
                          : `No transcript lines match “${q}”`
                      }
                    >
                      Try fewer or different words, or check the other tab.
                    </SearchEmpty>
                  )
                ) : (
                  <>
                    {which === 'notes' ? (
                      <ResultList
                        items={notes.items}
                        getKey={(hit) => hit.id}
                        renderItem={(hit) => <NoteRow hit={hit} />}
                        estimateSize={77}
                        busy={pending}
                        className={resultsClass}
                      />
                    ) : (
                      <ResultList
                        items={transcripts.items}
                        getKey={(hit) => hit.id}
                        renderItem={(hit) => <TranscriptRow hit={hit} />}
                        estimateSize={77}
                        busy={pending}
                        className={resultsClass}
                      />
                    )}
                    {section.nextCursor && (
                      <Button
                        variant="outline"
                        className="self-center"
                        disabled={Boolean(loadingMore) || pending}
                        onClick={() => void loadMore(which)}
                      >
                        {loadingMore && <Spinner aria-hidden data-icon="inline-start" />}
                        Load more
                      </Button>
                    )}
                  </>
                )}
              </TabsContent>
            );
          })}
        </Tabs>
      )}
    </div>
  );
}
