import { Extension } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { Slice } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';

function formatRow(cells: string[]): string {
  const escaped = cells.map((cell) =>
    cell
      .replaceAll('\\', '\\\\')
      .replaceAll('|', '\\|')
      .replace(/\r\n?|\n/g, '\\n')
      .replaceAll('\t', '\\t'),
  );
  return `| ${escaped.join(' | ')} |`;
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
      paragraph.textContent = formatRow(Array.from(cells, (cell) => cell?.textContent ?? ''));
      replacement.append(paragraph);
    }
    table.replaceWith(replacement);
  });

  return template.innerHTML;
}

export const SpreadsheetPaste = Extension.create({
  name: 'spreadsheetPaste',
  addProseMirrorPlugins() {
    let spreadsheet = false;
    return [
      new Plugin({
        props: {
          handlePaste(view, _event, slice) {
            if (!spreadsheet) return false;
            spreadsheet = false;
            const tr = view.state.tr.replaceSelection(new Slice(slice.content, 0, 0));
            view.dispatch(
              closeHistory(tr).setMeta('paste', true).setMeta('uiEvent', 'paste').scrollIntoView(),
            );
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
