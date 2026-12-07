import { cn } from '@oat/ui/lib/utils';
import { IconLoader } from '@tabler/icons-react';

function Spinner({ className, ...props }: Omit<React.ComponentProps<'svg'>, 'strokeWidth'>) {
  return (
    <IconLoader
      data-slot="spinner"
      role="status"
      aria-label="Loading"
      className={cn('size-4 motion-safe:animate-spin', className)}
      {...props}
    />
  );
}

export { Spinner };
