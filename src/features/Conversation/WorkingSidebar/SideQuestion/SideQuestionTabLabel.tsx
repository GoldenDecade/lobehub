import { Flexbox, Icon } from '@lobehub/ui';
import { Loader2Icon } from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { sideQuestionSelectors, useSideQuestionStore } from '@/store/sideQuestion';

export const SideQuestionTabLabel = memo<{ sideQuestionId: string }>(({ sideQuestionId }) => {
  const { t } = useTranslation('chat');
  const session = useSideQuestionStore(sideQuestionSelectors.sessionById(sideQuestionId));
  const isStreaming = useSideQuestionStore(
    sideQuestionSelectors.isSessionStreaming(sideQuestionId),
  );

  const label = session?.title || t('btw.tabTitle');

  return (
    <Flexbox horizontal align="center" gap={6}>
      {isStreaming && <Icon spin icon={Loader2Icon} size={12} />}
      <span>{label}</span>
    </Flexbox>
  );
});

SideQuestionTabLabel.displayName = 'WorkingSidebarSideQuestionTabLabel';
