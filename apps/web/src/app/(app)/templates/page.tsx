import type { Metadata } from 'next';
import { TemplatesGallery } from '@oat/workspace-ui/templates-gallery';
import { loadTemplateGallery } from '@/server/templates/pages';

export const metadata: Metadata = { title: 'Templates' };

export default async function TemplatesPage() {
  const { initialData, workspace } = await loadTemplateGallery();
  return <TemplatesGallery initialData={initialData} workspace={workspace} />;
}
