export { ShellHeader, ShellSidebarProvider } from './shell-header';
export { WorkspaceHost, useWorkspaceHost } from './host';
export {
  switchWorkspace,
  prepareWorkspaceLeave,
  registerBeforeWorkspaceLeave,
  type WorkspaceLeaveGuard,
} from './switch-workspace';
export { DocumentActions, DocumentTrashBanner } from './document-actions';
export { JoinWorkspace, loadJoinSnapshot, type JoinSnapshot } from './join-workspace';
export { InviteResponse } from './invite-response';
export { JoinChoiceList, joinChoices, type JoinChoice } from './join-choices';
export * from './routes';
export * from './tree';
export { AppSidebar, WorkspaceSwitcher } from './app-sidebar';
export { ShellDataProvider, useShellData, useOptimisticTree } from './shell-data';
export { TreeActionsProvider, useTreeActions } from './tree-actions';
export { loadShellData } from './load-shell-data';
export { TrashDialog } from './trash-dialog';
export { CreateWorkspaceDialog } from './create-workspace-dialog';
export { LeaveWorkspaceDialog } from './leave-workspace-dialog';
export { WorkspaceAvatar } from './workspace-avatar';
export {
  PageEditor,
  PageEditorSurface,
  MoreActions,
  usePageEditor,
  type PageEditorProps,
} from './page-editor';
export { ShareDialog, accessSummary } from './share-dialog';
export { FolderView, ShellFolderView } from './folder-view';
export {
  PageContainer,
  HomeLayout,
  PageHeader,
  SectionHeading,
  EmptyState,
  type PageIcon,
} from './page';
export { useAutosave, type SaveDocument, type SaveState } from './use-autosave';
export { TemplatesGallery } from './templates-gallery';
export { TemplatePicker } from './template-picker';
export { TemplateView, NewTemplateView } from './template-view';
export { TemplateEditor, type TemplateEditorProps } from './template-editor';
export { TemplatePreview } from './template-preview';
export { TemplateIcon } from './template-icon';
export { DuplicateButton } from './duplicate-button';
export { DeleteTemplateDialog } from './delete-template-dialog';
