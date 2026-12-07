// @vitest-environment jsdom
import { SidebarProvider } from '@oat/ui/components/sidebar';
import { ComingUp } from '@oat/workspace-ui/coming-up';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PromptBanner } from '../calendar/prompt-banner.tsx';
import { NewMeetingButton } from '../meetings/new-meeting-button.tsx';
import { FirstMeetingGuide } from './first-meeting-guide.tsx';

vi.mock('../bridge.ts', () => ({
  call: vi.fn(),
  BridgeCallError: class extends Error {
    constructor(_code: string, message: string) {
      super(message);
    }
  },
}));

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  });
});

afterEach(cleanup);

describe('FirstMeetingGuide', () => {
  it('names the actual sidebar, prompt and calendar controls', () => {
    render(
      <>
        <SidebarProvider>
          <NewMeetingButton sidebar onClick={vi.fn()} disabled={false} pending={false} />
        </SidebarProvider>
        <PromptBanner
          prompt={{
            id: 'prompt-1',
            kind: 'detected',
            title: 'Weekly sync',
            appName: 'Zoom',
            appId: 'us.zoom.xos',
            eventId: null,
            at: 0,
          }}
          recording={{ input: 'sidecar' }}
        />
        <ComingUp headingId="upcoming-heading">
          <div />
        </ComingUp>
        <FirstMeetingGuide onDismiss={vi.fn()} />
      </>,
    );

    const newNoteLabel = screen.getByTestId('new-meeting').textContent?.trim();
    const startNotesLabel = screen.getByRole('button', { name: 'Start notes' }).textContent?.trim();
    const comingUpHeading = screen.getByRole('heading', { name: 'Coming up' }).textContent?.trim();

    expect(newNoteLabel).toBe('New note');
    expect(startNotesLabel).toBe('Start notes');
    expect(comingUpHeading).toBe('Coming up');

    const guide = screen.getByTestId('first-meeting-guide');
    expect(guide.textContent).toContain(newNoteLabel!);
    expect(guide.textContent).toContain(startNotesLabel!);
    expect(guide.textContent).toContain(comingUpHeading!);
    expect(guide.textContent).not.toContain('New meeting note');
    expect(guide.textContent).not.toContain('Upcoming');
  });

  it('dismisses from both the Got it button and the close icon', async () => {
    const onDismiss = vi.fn();
    render(<FirstMeetingGuide onDismiss={onDismiss} />);

    await userEvent.click(screen.getByTestId('guide-dismiss'));
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss the guide' }));

    expect(onDismiss).toHaveBeenCalledTimes(2);
  });
});
