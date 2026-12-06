// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createExtensions } from './extensions.ts';
import { validateDoc } from './schema.ts';

const tsv = 'Owner\tStatus\r\nAlex\tDone\r\nSam\tBlocked\r\n';
const table =
  '<google-sheets-html-origin><table><tbody><tr><th>Owner</th><th>Status</th></tr>' +
  '<tr><td>Alex</td><td>Done</td></tr><tr><td>Sam</td><td>Blocked</td></tr>' +
  '</tbody></table></google-sheets-html-origin>';

let editor: Editor;

beforeEach(() => {
  editor = new Editor({ element: document.createElement('div'), extensions: createExtensions() });
});

afterEach(() => editor.destroy());

function paste(text: string, html = '') {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: {
      getData: (type: string) => (type === 'text/plain' ? text : type === 'text/html' ? html : ''),
    },
  });
  editor.view.dom.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
}

function rows() {
  return Array.from(editor.view.dom.querySelectorAll('p'), (row) => row.textContent);
}

describe('clipboard paste', () => {
  it.each([
    ['spreadsheet HTML and TSV', tsv, table],
    ['spreadsheet HTML alone', '', table],
    ['plain TSV', tsv, ''],
  ])('keeps rows and cells for %s, in one undo step', (_label, text, html) => {
    paste(text, html);

    expect(rows()).toEqual(['| Owner | Status |', '| Alex | Done |', '| Sam | Blocked |']);
    expect(validateDoc(editor.getJSON())).toEqual({ ok: true });
    expect(editor.commands.undo()).toBe(true);
    expect(editor.state.doc.textContent).toBe('');
  });

  it('undoes a spreadsheet paste without undoing the text typed immediately before it', () => {
    editor.commands.insertContent('Keep this.');
    paste(tsv);

    expect(editor.commands.undo()).toBe(true);
    expect(rows()).toEqual(['Keep this.']);
  });

  it.each([
    ['TSV', ''],
    ['HTML', table],
  ])('keeps %s rows separate from text at the cursor', (_format, html) => {
    editor.commands.insertContent('BeforeAfter');
    editor.commands.setTextSelection(7);
    paste(tsv, html);

    expect(rows()).toEqual([
      'Before',
      '| Owner | Status |',
      '| Alex | Done |',
      '| Sam | Blocked |',
      'After',
    ]);
  });

  it('replaces an empty paragraph with a single spreadsheet row without adding a blank line', () => {
    paste('Owner\tStatus');

    expect(rows()).toEqual(['| Owner | Status |']);
  });

  it.each([
    ['start', 1],
    ['end', 8],
  ] as const)('does not split a heading at its %s', (edge, position) => {
    editor.commands.setContent('<h2>Heading</h2><p>Tail</p>');
    editor.commands.setTextSelection(position);
    paste('Owner\tStatus\nAlex\tDone');

    const children = Array.from(editor.view.dom.children, (child) => [
      child.tagName,
      child.textContent,
    ]);
    const heading = ['H2', 'Heading'];
    const pasted = [
      ['P', '| Owner | Status |'],
      ['P', '| Alex | Done |'],
    ];
    const tail = ['P', 'Tail'];
    expect(children).toEqual(
      edge === 'start' ? [...pasted, heading, tail] : [heading, ...pasted, tail],
    );
    expect(editor.state.selection.$from.parent.textContent).toBe('| Alex | Done |');
  });

  it('keeps empty cells and literal delimiters distinguishable', () => {
    paste('\tStatus\t\nSam | Lee\tBlocked\t');

    expect(rows()).toEqual(['|  | Status |  |', '| Sam \\| Lee | Blocked |  |']);
  });

  it('pads columns covered by merged cells, including a rowspan to the end of a row group', () => {
    paste(
      '',
      '<table><thead><tr><th colspan="2">Owner</th><th>Status</th></tr></thead>' +
        '<tbody><tr><td colspan="2" rowspan="0">Alex</td><td>Done</td></tr>' +
        '<tr><td>Blocked</td></tr></tbody>' +
        '<tbody><tr><td rowspan="2">Sam</td><td>Lee</td><td>Open</td></tr>' +
        '<tr><td>Pat</td><td>Closed</td></tr></tbody></table>',
    );

    expect(rows()).toEqual([
      '| Owner |  | Status |',
      '| Alex |  | Done |',
      '|  |  | Blocked |',
      '| Sam | Lee | Open |',
      '|  | Pat | Closed |',
    ]);
  });

  it('keeps quoted TSV cells with line breaks and tabs together', () => {
    paste('Name\tNotes\nSam\t"line one\nline two\t""quoted"""');

    expect(rows()).toEqual(['| Name | Notes |', '| Sam | line one\\nline two\\t"quoted" |']);
  });

  it('keeps surrounding rich text and only rewrites the HTML table', () => {
    paste('', '<p><em>Before</em></p>' + table + '<p><strong>After</strong></p>');

    expect(rows()).toEqual([
      'Before',
      '| Owner | Status |',
      '| Alex | Done |',
      '| Sam | Blocked |',
      'After',
    ]);
    expect(editor.getHTML()).toContain('<em>Before</em>');
    expect(editor.getHTML()).toContain('<strong>After</strong>');
  });

  it('keeps named links in HTML cells and applies the ordinary link validation', () => {
    paste(
      '',
      '<table><tr><td><a href="https://example.org/spec">Read <b>the spec</b></a></td>' +
        '<td><a href="javascript:alert(1)">Unsafe label</a></td></tr></table>',
    );

    expect(rows()).toEqual(['| Read the spec | Unsafe label |']);
    const links = editor.view.dom.querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links[0]?.textContent).toBe('Read the spec');
    expect(links[0]?.getAttribute('href')).toBe('https://example.org/spec');
    expect(validateDoc(editor.getJSON())).toEqual({ ok: true });
  });

  it('keeps the explicit href when a spreadsheet link label looks like a different URL', () => {
    paste(
      '',
      '<table><tr><td><a href="https://example.org/spec">https://example.com</a></td></tr></table>',
    );

    const link = editor.view.dom.querySelector('a');
    expect(link?.textContent).toBe('https://example.com');
    expect(link?.getAttribute('href')).toBe('https://example.org/spec');
  });

  it.each([
    ['TSV', 'Source\twww.example.org', ''],
    ['HTML', '', '<table><tr><td>Source</td><td>www.example.org</td></tr></table>'],
  ])(
    'autolinks a bare URL in a %s cell using the configured HTTPS default',
    (_kind, text, html) => {
      paste(text, html);

      expect(rows()).toEqual(['| Source | www.example.org |']);
      const link = editor.view.dom.querySelector('a');
      expect(link?.textContent).toBe('www.example.org');
      expect(link?.getAttribute('href')).toBe('https://www.example.org');
      expect(validateDoc(editor.getJSON())).toEqual({ ok: true });
    },
  );

  it('keeps ordinary text paste on the default path', () => {
    paste('First line\nSecond line');

    expect(editor.getHTML()).toMatch(/>First line<\/p><p[^>]*>Second line<\/p>/);
  });

  it('keeps non-table HTML paste on the default path', () => {
    paste('Plain fallback', '<p><strong>Bold</strong> and <em>italic</em></p>');

    expect(editor.getHTML()).toContain('<strong>Bold</strong> and <em>italic</em>');
  });

  it('links the full cell URL without changing how surrounding rich text is pasted', () => {
    const prose = '<p>See https://example.org<strong>/guide</strong>.</p>';
    paste('', prose);
    const ordinary = editor.view.dom.querySelector('p')?.innerHTML;
    editor.commands.clearContent();

    paste(
      '',
      prose +
        '<table><tr><td><a href="https://example.org/spec">Read</a> or ' +
        'https://example.org<b>/details</b></td></tr></table>',
    );

    const paragraphs = editor.view.dom.querySelectorAll('p');
    expect(paragraphs[0]?.innerHTML).toBe(ordinary);
    const links = Array.from(paragraphs[1]?.querySelectorAll('a') ?? [], (link) => [
      link.textContent,
      link.getAttribute('href'),
    ]);
    expect(links).toEqual([
      ['Read', 'https://example.org/spec'],
      ['https://example.org/details', 'https://example.org/details'],
    ]);
    expect(editor.commands.undo()).toBe(true);
    expect(editor.state.doc.textContent).toBe('');
  });
});
