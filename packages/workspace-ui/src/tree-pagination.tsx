'use client';

import { createContext, useContext } from 'react';

import type { Area, DocumentNode } from './tree';

export type TreePage = { nodes: DocumentNode[]; nextOffset: number | null };

export type LoadTreePage = (
  area: Area,
  parentId: string | null,
  offset: number,
) => Promise<TreePage>;

export type TreePagination = {
  nextOffset(area: Area, parentId: string | null): number | null;
  loadMore(area: Area, parentId: string | null): Promise<void>;
};

export const TreePaginationContext = createContext<TreePagination | null>(null);
export const useTreePagination = () => useContext(TreePaginationContext);
