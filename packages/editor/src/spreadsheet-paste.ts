import {
  Extension,
  getExtensionField,
  isExtensionRulesEnabled,
  type Editor,
  type MarkConfig,
  type PasteRuleFinder,
} from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { Fragment, Slice, type Node } from '@tiptap/pm/model';
import { Plugin, PluginKey, Selection } from '@tiptap/pm/state';

import { generateBlockId } from './blocks.ts';

type FindLinks = Exclude<PasteRuleFinder, RegExp>;
const spreadsheetRows = new PluginKey('spreadsheetRows');

function escapeCell(text: string): string {
  return text
    .replaceAll('\\', '\\\\')
    .replaceAll('|', '\\|')
    .replace(/\r\n?|\n/g, '\\n')
    .replaceAll('\t', '\\t');
}

function formatRow(cells: string[]): string {
  return `| ${cells.map(escapeCell).join(' | ')} |`;
}

function parseTsv(text: string): string[][] | undefined {
  if (!text.includes('\t')) return undefined;
  const input = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  const field = /"((?:[^"]|"")*)"(?=[\t\n]|$)|[^\t\n]*/y;
  const rows: string[][] = [];
  let row: string[] = [];
  let offset = 0;

  for (;;) {
    field.lastIndex = offset;
    const match = field.exec(input)!;
    row.push(match[1] === undefined ? match[0] : match[1].replaceAll('""', '"'));
    offset = field.lastIndex;
    if (input[offset] === '\t') {
      offset++;
      continue;
    }
    rows.push(row);
    if (offset === input.length) break;
    offset++;
    row = [];
  }

  const width = rows[0]!.length;
  return width > 1 && rows.every((cells) => cells.length === width) ? rows : undefined;
}

function tableRows(table: HTMLTableElement): (HTMLTableCellElement | undefined)[][] {
  const rows = Array.from(table.rows);
  const groupEnd = new Map(rows.map((row, index) => [row.parentElement, index + 1]));
  const active = new Map<number, number>();

  return rows.map((row, index) => {
    const cells: (HTMLTableCellElement | undefined)[] = [];
    for (const [column, end] of active) {
      if (end <= index) active.delete(column);
      else cells[column] = undefined;
    }

    let column = 0;
    for (const cell of Array.from(row.cells)) {
      while (active.has(column)) column++;
      cells[column] = cell;
      const limit = groupEnd.get(row.parentElement)!;
      const end = cell.rowSpan === 0 ? limit : Math.min(index + cell.rowSpan, limit);
      for (let span = 0; span < cell.colSpan; span++, column++) {
        if (span > 0) cells[column] = undefined;
        if (end > index + 1) active.set(column, Math.max(end, active.get(column) ?? 0));
      }
    }
    return cells;
  });
}

function appendCell(
  paragraph: HTMLParagraphElement,
  cell: HTMLTableCellElement,
  find: FindLinks | undefined,
) {
  const document = paragraph.ownerDocument;
  const text = cell.textContent ?? '';
  const links: { from: number; to: number; href: string }[] = [];
  let offset = 0;
  const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const size = node.textContent?.length ?? 0;
    const link = node.parentElement?.closest('a[href]');
    const href = link && cell.contains(link) ? link.getAttribute('href') : null;
    if (href !== null && size) links.push({ from: offset, to: offset + size, href });
    offset += size;
  }
  for (const match of find?.(text) ?? []) {
    const from = match.index;
    const to = from + match.text.length;
    const href: unknown = match.data?.href;
    if (typeof href === 'string' && !links.some((link) => from < link.to && to > link.from)) {
      links.push({ from, to, href });
    }
  }
  offset = 0;
  for (const { from, to, href } of links.sort((a, b) => a.from - b.from)) {
    paragraph.append(escapeCell(text.slice(offset, from)));
    const anchor = document.createElement('a');
    anchor.setAttribute('href', href);
    anchor.textContent = escapeCell(text.slice(from, to));
    paragraph.append(anchor);
    offset = to;
  }
  paragraph.append(escapeCell(text.slice(offset)));
}

function convertHtmlTables(
  html: string,
  document: Document,
  find: FindLinks | undefined,
  marker: string,
): string {
  if (!/<table[\s>]/i.test(html)) return html;
  const template = document.createElement('template');
  template.innerHTML = html;
  const tables = template.content.querySelectorAll('table');
  if (!tables.length) return html;

  tables.forEach((table) => {
    if (table.parentElement?.closest('table')) return;
    const replacement = document.createDocumentFragment();
    table.querySelectorAll('script, style, template').forEach((node) => node.remove());
    table.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));

    for (const cells of tableRows(table)) {
      if (!cells.length) continue;
      const paragraph = document.createElement('p');
      paragraph.style.whiteSpace = 'pre-wrap';
      paragraph.append(marker, '| ');
      for (const [column, cell] of cells.entries()) {
        if (column > 0) paragraph.append(' | ');
        if (cell) appendCell(paragraph, cell, find);
      }
      paragraph.append(' |');
      replacement.append(paragraph);
    }
    table.replaceWith(replacement);
  });

  return template.innerHTML;
}

function getLinkFinder(editor: Editor): FindLinks | undefined {
  const type = editor.schema.marks.link;
  const extension = editor.extensionManager.extensions.find(({ name }) => name === 'link');
  if (!type || !extension || !isExtensionRulesEnabled(extension, editor.options.enablePasteRules)) {
    return undefined;
  }
  const rules = getExtensionField<MarkConfig['addPasteRules']>(extension, 'addPasteRules', {
    name: extension.name,
    options: extension.options,
    storage: editor.extensionStorage[extension.name as keyof Editor['extensionStorage']],
    editor,
    type,
  });
  const find = rules?.()?.[0]?.find;
  return typeof find === 'function' ? find : undefined;
}

function mapBlocks(fragment: Fragment, visit: (node: Node) => Node): Fragment {
  const nodes: Node[] = [];
  fragment.forEach((node) =>
    nodes.push(
      node.isTextblock || node.isLeaf ? visit(node) : node.copy(mapBlocks(node.content, visit)),
    ),
  );
  return Fragment.fromArray(nodes);
}

function linkifyTsv(content: Fragment, rows: string[][], editor: Editor): Fragment {
  const find = getLinkFinder(editor);
  const type = editor.schema.marks.link;
  if (!find || !type) return content;
  let row = 0;
  return mapBlocks(content, (node) => {
    const cells = rows[row++];
    if (!cells || !node.isTextblock || !node.type.allowsMarkType(type)) return node;
    let position = 2;
    let copiedThrough = 0;
    let linked = Fragment.empty;
    for (const cell of cells) {
      const text = escapeCell(cell);
      for (const match of find(text) ?? []) {
        const href: unknown = match.data?.href;
        if (typeof href !== 'string') continue;
        const from = position + match.index;
        const to = from + match.text.length;
        linked = linked.append(node.content.cut(copiedThrough, from));
        linked = linked.append(
          Fragment.from(
            editor.schema.text(
              match.text,
              type.create({ href }).addToSet(node.firstChild?.marks ?? []),
            ),
          ),
        );
        copiedThrough = to;
      }
      position += text.length + 3;
    }
    return copiedThrough ? node.copy(linked.append(node.content.cut(copiedThrough))) : node;
  });
}

export const SpreadsheetPaste = Extension.create({
  name: 'spreadsheetPaste',
  priority: 1,
  addProseMirrorPlugins() {
    const { editor } = this;
    let marker: string | undefined;
    let tsv: string[][] | undefined;
    const generated = new WeakSet<Node>();
    return [
      new Plugin({
        key: spreadsheetRows,
        appendTransaction(transactions, _oldState, state) {
          const rows = transactions[0]?.getMeta(spreadsheetRows) as
            Map<string, Fragment> | undefined;
          if (!rows) return;
          const replacements: { pos: number; size: number; content: Fragment }[] = [];
          state.doc.descendants((node, pos) => {
            if (!node.isTextblock) return;
            const content = rows.get(node.textContent);
            if (content) replacements.push({ pos: pos + 1, size: node.content.size, content });
            return false;
          });
          const tr = state.tr;
          for (const { pos, size, content } of replacements.reverse()) {
            tr.replaceWith(pos, pos + size, content);
          }
          return tr.docChanged ? tr : undefined;
        },
        props: {
          handlePaste(view, _event, slice) {
            if (!slice.content.size) return false;
            const rows = new Map<string, Fragment>();
            let content = slice.content;
            if (tsv) {
              content = linkifyTsv(content, tsv, editor);
              tsv = undefined;
            } else {
              let allRows = true;
              content.forEach((node) => {
                if (!generated.has(node)) allRows = false;
              });
              if (!allRows) {
                // Let native paste rules see the surrounding prose, but not the converted rows.
                content = mapBlocks(content, (node) => {
                  if (!generated.has(node)) return node;
                  const token = `oatrow${generateBlockId()}`;
                  rows.set(token, node.content);
                  return node.copy(Fragment.from(editor.schema.text(token)));
                });
                if (!rows.size) return false;
              }
            }
            const tr = view.state.tr;
            const { empty, $from } = tr.selection;
            const size = $from.parent.content.size;
            const offset = $from.parentOffset;
            const atBlockEdge =
              empty && $from.parent.isTextblock && size > 0 && (offset === 0 || offset === size);
            if (atBlockEdge) {
              const pos = offset === 0 ? $from.before() : $from.after();
              const boundary = tr.doc.resolve(pos);
              const index = boundary.index();
              if (boundary.parent.canReplace(index, index, content)) {
                tr.insert(pos, content);
                tr.setSelection(Selection.near(tr.doc.resolve(pos + content.size), -1));
              }
            }
            if (!tr.docChanged) tr.replaceSelection(new Slice(content, 0, 0));
            if (rows.size) tr.setMeta('uiEvent', 'paste').setMeta(spreadsheetRows, rows);
            view.dispatch(closeHistory(tr).setMeta('paste', true).scrollIntoView());
            return true;
          },
          transformPastedHTML(html, view) {
            tsv = undefined;
            if (!/<table[\s>]/i.test(html)) return html;
            const token = `oattable${generateBlockId()}`;
            const converted = convertHtmlTables(
              html,
              view.dom.ownerDocument,
              getLinkFinder(editor),
              token,
            );
            marker = converted !== html ? token : undefined;
            return converted;
          },
          transformPastedText(text, _plain, view) {
            tsv = view.state.selection.$from.parent.type.spec.code ? undefined : parseTsv(text);
            return tsv?.map(formatRow).join('\n') ?? text;
          },
          transformPasted(slice) {
            const token = marker;
            marker = undefined;
            if (!token) return slice;
            const content = mapBlocks(slice.content, (node) => {
              if (!node.firstChild?.text?.startsWith(token)) return node;
              const row = node.copy(node.content.cut(token.length));
              generated.add(row);
              return row;
            });
            return new Slice(content, slice.openStart, slice.openEnd);
          },
        },
      }),
    ];
  },
});
