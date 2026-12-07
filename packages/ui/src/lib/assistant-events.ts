export const NEW_WORKSPACE_CHAT_EVENT = 'oat:new-workspace-chat';
export const CHAT_SAVED_EVENT = 'oat:chat-saved';

export type ChatSavedDetail = { workspaceId: string };

export function requestNewWorkspaceChat(workspaceId: string) {
  window.dispatchEvent(new CustomEvent(NEW_WORKSPACE_CHAT_EVENT, { detail: { workspaceId } }));
}

export function announceChatSaved(workspaceId: string) {
  window.dispatchEvent(
    new CustomEvent<ChatSavedDetail>(CHAT_SAVED_EVENT, { detail: { workspaceId } }),
  );
}
