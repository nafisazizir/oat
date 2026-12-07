'use client';

import { cn } from '@oat/ui';
import {
  defaultRangeExtractor,
  useVirtualizer,
  useWindowVirtualizer,
  type Range,
  type Virtualizer,
} from '@tanstack/react-virtual';
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** Lists up to this many rows render in full; longer ones mount only the rows near the viewport. */
export const WINDOW_FROM = 100;

type ResultListProps<T> = {
  items: readonly T[];
  getKey(item: T): string;
  renderItem(item: T): ReactNode;
  estimateSize: number;
  className?: string;
  busy?: boolean;
};

/** A list of search hits. Past {@link WINDOW_FROM} rows it is windowed against its scrolling ancestor. */
export function ResultList<T>(props: ResultListProps<T>) {
  if (props.items.length <= WINDOW_FROM) {
    const { items, getKey, renderItem, className, busy } = props;
    return (
      <ul aria-busy={busy} className={className}>
        {items.map((item) => (
          <li key={getKey(item)}>{renderItem(item)}</li>
        ))}
      </ul>
    );
  }
  return <WindowedList {...props} />;
}

function scrollParent(node: HTMLElement): HTMLElement | null {
  for (let el = node.parentElement; el; el = el.parentElement) {
    if (/auto|scroll|overlay/.test(getComputedStyle(el).overflowY)) return el;
  }
  return null;
}

function WindowedList<T>(props: ResultListProps<T>) {
  const probe = useRef<HTMLUListElement>(null);
  // `null` scrolls with the window (web); an element is the desktop view's scroller.
  const [scroller, setScroller] = useState<HTMLElement | null>();
  useLayoutEffect(() => setScroller(scrollParent(probe.current!)), []);
  if (scroller === undefined) return <ul ref={probe} className={props.className} />;
  return scroller ? <ElementList {...props} scroller={scroller} /> : <WindowList {...props} />;
}

/**
 * Keeps the focused row and its neighbours mounted while scrolled away, so focus is never dropped and
 * Tab / Shift+Tab still move to the adjacent result.
 */
function useFocusedRow() {
  const [focused, setFocused] = useState(-1);
  const rangeExtractor = useCallback(
    (range: Range) => {
      const indexes = defaultRangeExtractor(range);
      if (focused < 0) return indexes;
      const kept = [focused - 1, focused, focused + 1].filter((i) => i >= 0 && i < range.count);
      return [...new Set([...indexes, ...kept])].sort((a, b) => a - b);
    },
    [focused],
  );
  const listeners = {
    onFocus(event: React.FocusEvent<HTMLUListElement>) {
      const row = (event.target as HTMLElement).closest<HTMLElement>('[data-index]');
      if (row) setFocused(Number(row.dataset.index));
    },
    onBlur(event: React.FocusEvent<HTMLUListElement>) {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocused(-1);
    },
  };
  return { rangeExtractor, listeners };
}

/** The list's offset from the top of its scroller's content: the virtualizer's `scrollMargin`. */
function useScrollMargin(
  list: React.RefObject<HTMLUListElement | null>,
  scroller: HTMLElement | null,
) {
  const [margin, setMargin] = useState(0);
  useLayoutEffect(() => {
    const measure = () => {
      const top = list.current?.getBoundingClientRect().top;
      if (top === undefined) return;
      const next = scroller
        ? top - scroller.getBoundingClientRect().top + scroller.scrollTop
        : top + window.scrollY;
      setMargin((prev) => (Math.abs(next - prev) < 1 ? prev : next));
    };
    // Whatever moves the list (a banner, the header wrapping) resizes the scroller's content.
    const observer = new ResizeObserver(measure);
    observer.observe(scroller?.firstElementChild ?? document.body);
    return () => observer.disconnect();
  }, [list, scroller]);
  return margin;
}

function ElementList<T>({ scroller, ...props }: ResultListProps<T> & { scroller: HTMLElement }) {
  const list = useRef<HTMLUListElement>(null);
  const { rangeExtractor, listeners } = useFocusedRow();
  const virtualizer = useVirtualizer({
    count: props.items.length,
    getScrollElement: () => scroller,
    estimateSize: () => props.estimateSize,
    getItemKey: (index) => props.getKey(props.items[index]!),
    overscan: 8,
    scrollMargin: useScrollMargin(list, scroller),
    rangeExtractor,
  });
  return <Rows {...props} list={list} virtualizer={virtualizer} listeners={listeners} />;
}

function WindowList<T>(props: ResultListProps<T>) {
  const list = useRef<HTMLUListElement>(null);
  const { rangeExtractor, listeners } = useFocusedRow();
  const virtualizer = useWindowVirtualizer({
    count: props.items.length,
    estimateSize: () => props.estimateSize,
    getItemKey: (index) => props.getKey(props.items[index]!),
    overscan: 8,
    scrollMargin: useScrollMargin(list, null),
    rangeExtractor,
  });
  return <Rows {...props} list={list} virtualizer={virtualizer} listeners={listeners} />;
}

function Rows<T>({
  items,
  renderItem,
  className,
  busy,
  list,
  virtualizer,
  listeners,
}: ResultListProps<T> & {
  list: React.RefObject<HTMLUListElement | null>;
  virtualizer: Virtualizer<HTMLElement, Element> | Virtualizer<Window, Element>;
  listeners: ReturnType<typeof useFocusedRow>['listeners'];
}) {
  const margin = virtualizer.options.scrollMargin;
  return (
    <ul
      ref={list}
      aria-busy={busy}
      className={cn('relative', className)}
      style={{ height: virtualizer.getTotalSize() }}
      {...listeners}
    >
      {virtualizer.getVirtualItems().map((row) => (
        <li
          key={row.key}
          ref={virtualizer.measureElement}
          data-index={row.index}
          aria-setsize={items.length}
          aria-posinset={row.index + 1}
          className="absolute inset-x-0 top-0"
          style={{ transform: `translateY(${row.start - margin}px)` }}
        >
          {renderItem(items[row.index]!)}
        </li>
      ))}
    </ul>
  );
}
