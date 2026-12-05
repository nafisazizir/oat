import type { Metadata } from 'next';
import { NewTemplateView } from '@oat/workspace-ui/template-view';

export const metadata: Metadata = { title: 'New template' };

export default function NewTemplatePage() {
  return <NewTemplateView />;
}
