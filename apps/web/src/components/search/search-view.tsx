'use client';
import { SearchView as SharedSearchView, searchPageHref } from '@oat/feature-ui/search';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';

type SearchTab = 'notes' | 'transcripts';

export function SearchView() {
  const params = useSearchParams();
  const urlQuery = params.get('q') ?? '';
  const urlTab: SearchTab = params.get('tab') === 'transcripts' ? 'transcripts' : 'notes';
  const [observed, setObserved] = useState({ query: urlQuery, tab: urlTab });
  const [query, setQuery] = useState(urlQuery);
  const [tab, setTab] = useState(urlTab);

  if (observed.query !== urlQuery || observed.tab !== urlTab) {
    setObserved({ query: urlQuery, tab: urlTab });
    // Keep the draft when Next reports the trimmed URL we wrote while typing.
    const trimmed = query.trim();
    if (urlQuery !== trimmed || urlTab !== (trimmed ? tab : 'notes')) {
      setQuery(urlQuery);
      setTab(urlTab);
    }
  }

  function update(q: string, nextTab: SearchTab) {
    const trimmed = q.trim();
    window.history.replaceState(null, '', trimmed ? searchPageHref(trimmed, nextTab) : '/search');
  }
  return (
    <SharedSearchView
      query={query}
      type={tab}
      onQueryChange={(q) => {
        setQuery(q);
        update(q, tab);
      }}
      onTypeChange={(nextTab) => {
        setTab(nextTab);
        update(query, nextTab);
      }}
    />
  );
}
