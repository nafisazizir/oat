import {
  Extension,
  getExtensionField,
  isExtensionRulesEnabled,
  type Editor,
  type MarkConfig,
} from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { Fragment, Slice, type Node } from '@tiptap/pm/model';
import { Plugin, Selection } from '@tiptap/pm/state';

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

function appendCell(paragraph: HTMLParagraphElement, cell: HTMLTableCellElement) {
  const document = paragraph.ownerDocument;
  if (!cell.querySelector('a[href]')) {
    paragraph.append(escapeCell(cell.textContent ?? ''));
    return;
  }
  const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = escapeCell(node.textContent ?? '');
    const link = node.parentElement?.closest('a[href]');
    if (link && cell.contains(link)) {
      const anchor = document.createElement('a');
      anchor.setAttribute('href', link.getAttribute('href')!);
      anchor.textContent = text;
      paragraph.append(anchor);
    } else {
      paragraph.append(text);
    }
  }
}

function convertHtmlTables(html: string, document: Document): string {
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
      paragraph.append('| ');
      for (const [column, cell] of cells.entries()) {
        if (column > 0) paragraph.append(' | ');
        if (cell) appendCell(paragraph, cell);
      }
      paragraph.append(' |');
      replacement.append(paragraph);
    }
    table.replaceWith(replacement);
  });

  return template.innerHTML;
}

function linkifyCells(content: Fragment, editor: Editor): Fragment {
  const type = editor.schema.marks.link;
  const extension = editor.extensionManager.extensions.find(({ name }) => name === 'link');
  if (!type || !extension || !isExtensionRulesEnabled(extension, editor.options.enablePasteRules)) {
    return content;
  }
  const rules = getExtensionField<MarkConfig['addPasteRules']>(extension, 'addPasteRules', {
    name: extension.name,
    options: extension.options,
    storage: editor.extensionStorage[extension.name as keyof Editor['extensionStorage']],
    editor,
    type,
  });
  const find = rules?.()?.[0]?.find;
  if (typeof find !== 'function') return content;

  const map = (fragment: Fragment): Fragment => {
    const nodes: Node[] = [];
    fragment.forEach((node) => {
      if (!node.isText || !node.text || type.isInSet(node.marks)) {
        nodes.push(node.content.size && !node.type.spec.code ? node.copy(map(node.content)) : node);
        return;
      }
      let offset = 0;
      for (const match of find(node.text) ?? []) {
        const href: unknown = match.data?.href;
        if (typeof href !== 'string' || match.index < offset || !match.text.length) continue;
        if (match.index > offset) nodes.push(node.cut(offset, match.index));
        offset = match.index + match.text.length;
        nodes.push(node.cut(match.index, offset).mark(type.create({ href }).addToSet(node.marks)));
      }
      if (offset < node.text.length) nodes.push(node.cut(offset));
    });
    return Fragment.fromArray(nodes);
  };

  return map(content);
}

export const SpreadsheetPaste = Extension.create({
  name: 'spreadsheetPaste',
  addProseMirrorPlugins() {
    const { editor } = this;
    let spreadsheet = false;
    return [
      new Plugin({
        props: {
          handlePaste(view, _event, slice) {
            if (!spreadsheet) return false;
            spreadsheet = false;
            if (!slice.content.size) return false;
            const content = linkifyCells(slice.content, editor);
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
            view.dispatch(closeHistory(tr).setMeta('paste', true).scrollIntoView());
            return true;
          },
          transformPastedHTML(html, view) {
            const converted = convertHtmlTables(html, view.dom.ownerDocument);
            spreadsheet = converted !== html;
            return converted;
          },
          transformPastedText(text, _plain, view) {
            const rows = view.state.selection.$from.parent.type.spec.code
              ? undefined
              : parseTsv(text);
            spreadsheet = rows !== undefined;
            return rows?.map(formatRow).join('\n') ?? text;
          },
        },
      }),
    ];
  },
});
