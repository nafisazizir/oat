'use client';

import { createContext, useContext } from 'react';

import type { Area } from './tree';

export type TreePagination = {
  nextOffset(area: Area, parentId: string | null): number | null;
  loadMore(area: Area, parentId: string | null): Promise<void>;
};

export const TreePaginationContext = createContext<TreePagination | null>(null);
export const useTreePagination = () => useContext(TreePaginationContext);
