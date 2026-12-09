'use client';

import { Button, Flexbox, Icon, Markdown, Tag, Text, TextArea } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  EyeIcon,
  Loader2Icon,
  SendIcon,
  SquareIcon,
  WrenchIcon,
  XCircleIcon,
} from 'lucide-react';
import { memo, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  sideQuestionActions,
  sideQuestionSelectors,
  type SideQuestionTurn,
  useSideQuestionStore,
} from '@/store/sideQuestion';

const styles = stylex.create({
  composer: {
    backgroundColor: cssVar.colorBgContainer,
    borderBlockStartColor: cssVar.colorBorderSecondary,
    borderBlockStartStyle: 'solid',
    borderBlockStartWidth: '1px',
    paddingBlock: 12,
    paddingInline: 12,
  },
  container: {
    height: '100%',
    minHeight: 0,
  },
  header: {
    borderBlockEndColor: cssVar.colorBorderSecondary,
    borderBlockEndStyle: 'solid',
    borderBlockEndWidth: '1px',
    paddingBlock: 10,
    paddingInline: 14,
  },
  questionBubble: {
    backgroundColor: cssVar.colorFillTertiary,
    borderRadius: 10,
    paddingBlock: 10,
    paddingInline: 12,
  },
  reasoningBox: {
    borderInlineStartColor: cssVar.colorBorder,
    borderInlineStartStyle: 'solid',
    borderInlineStartWidth: '2px',
    color: cssVar.colorTextSecondary,
    fontSize: 12,
    paddingBlock: 8,
    paddingInline: 10,
    whiteSpace: 'pre-wrap',
  },
  reasoningToggle: {
    color: cssVar.colorTextTertiary,
    cursor: 'pointer',
    fontSize: 12,
    userSelect: 'none',
  },
  scrollBody: {
    overflowY: 'auto',
    paddingBlock: 14,
    paddingInline: 14,
  },
  toolRow: {
    color: cssVar.colorTextSecondary,
    fontSize: 12,
  },
});

const TurnItem = memo<{ turn: SideQuestionTurn }>(({ turn }) => {
  const { t } = useTranslation('chat');
  const [userToggledReasoning, setUserToggledReasoning] = useState<boolean | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (turn.status !== 'streaming') return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [turn.createdAt, turn.status]);

  const isReasoningOpen = userToggledReasoning ?? (turn.status === 'streaming' && !turn.answer);
  const elapsedSec = Math.max(0, Math.floor((now - turn.createdAt) / 1000));

  return (
    <Flexbox gap={10}>
      <div {...stylex.props(styles.questionBubble)}>
        <Text>{turn.question}</Text>
      </div>

      {turn.reasoning && (
        <Flexbox gap={4}>
          <Flexbox
            horizontal
            align="center"
            gap={4}
            onClick={() => setUserToggledReasoning(!isReasoningOpen)}
            {...stylex.props(styles.reasoningToggle)}
          >
            <Icon icon={isReasoningOpen ? ChevronDownIcon : ChevronRightIcon} />
            <span>{t('btw.reasoning')}</span>
          </Flexbox>
          {isReasoningOpen && <div {...stylex.props(styles.reasoningBox)}>{turn.reasoning}</div>}
        </Flexbox>
      )}

      {turn.tools && turn.tools.length > 0 && (
        <Flexbox gap={4}>
          {turn.tools.map((tool) => (
            <Flexbox
              horizontal
              align="center"
              gap={6}
              key={tool.id}
              {...stylex.props(styles.toolRow)}
            >
              {tool.status === 'running' ? (
                <Icon spin icon={Loader2Icon} />
              ) : tool.status === 'error' ? (
                <Icon icon={XCircleIcon} />
              ) : (
                <Icon icon={CheckIcon} />
              )}
              <Icon icon={WrenchIcon} />
              <span>{tool.apiName}</span>
              {tool.summary && (
                <Text ellipsis fontSize={12} type="secondary">
                  {tool.summary}
                </Text>
              )}
            </Flexbox>
          ))}
        </Flexbox>
      )}

      {turn.answer && <Markdown variant="chat">{turn.answer}</Markdown>}

      {turn.status === 'streaming' && (
        <Flexbox horizontal align="center" gap={6}>
          <Icon spin icon={Loader2Icon} />
          <Text type="secondary">
            {elapsedSec > 0 ? `${t('btw.thinking')} (${elapsedSec}s)` : t('btw.thinking')}
          </Text>
        </Flexbox>
      )}

      {turn.status === 'cancelled' && <Text type="secondary">{t('btw.cancelled')}</Text>}

      {turn.status === 'error' && <Text type="danger">{turn.error || 'Side question failed'}</Text>}
    </Flexbox>
  );
});

TurnItem.displayName = 'SideQuestionTurnItem';

export const SideQuestionPane = memo<{ sideQuestionId: string }>(({ sideQuestionId }) => {
  const { t } = useTranslation('chat');
  const session = useSideQuestionStore(sideQuestionSelectors.sessionById(sideQuestionId));
  const isStreaming = useSideQuestionStore(
    sideQuestionSelectors.isSessionStreaming(sideQuestionId),
  );
  const [draft, setDraft] = useState('');

  if (!session) {
    return (
      <Flexbox align="center" justify="center" padding={16} {...stylex.props(styles.container)}>
        <Text type="secondary">{t('btw.tabTitle')}</Text>
      </Flexbox>
    );
  }

  const latestTurn = session.turns.at(-1);
  const modeLabel = latestTurn?.mode === 'fork' ? t('btw.modeFork') : t('btw.modeFallback');

  const handleSubmit = async () => {
    const question = draft.trim();
    if (!question || isStreaming) return;
    setDraft('');
    await sideQuestionActions.askSideQuestion({
      agentType: session.agentType,
      args: session.args,
      command: session.command,
      cwd: session.cwd,
      deviceId: session.deviceId,
      env: session.env,
      history: session.parentHistory,
      isMainRunning: false,
      parentAgentSessionId: session.parentAgentSessionId,
      parentSessionId: session.parentSessionId,
      parentTopicId: session.parentTopicId,
      question,
      sideQuestionId: session.id,
    });
  };

  return (
    <Flexbox {...stylex.props(styles.container)}>
      <Flexbox
        horizontal
        align="center"
        gap={6}
        justify="space-between"
        {...stylex.props(styles.header)}
      >
        <Flexbox horizontal align="center" gap={6}>
          <Tag color="blue" icon={<Icon icon={EyeIcon} />}>
            {t('btw.readOnly')}
          </Tag>
          <Tag color={latestTurn?.mode === 'fork' ? 'green' : 'default'}>{modeLabel}</Tag>
        </Flexbox>
        <Text fontSize={12} type="secondary">
          {session.agentType}
        </Text>
      </Flexbox>

      <Flexbox flex={1} gap={18} {...stylex.props(styles.scrollBody)}>
        {session.turns.map((turn) => (
          <TurnItem key={turn.id} turn={turn} />
        ))}
      </Flexbox>

      <Flexbox gap={8} {...stylex.props(styles.composer)}>
        <TextArea
          autoSize={{ maxRows: 4, minRows: 1 }}
          disabled={isStreaming}
          placeholder={t('btw.followUpPlaceholder')}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onPressEnter={(e) => {
            if (!e.shiftKey) {
              e.preventDefault();
              void handleSubmit();
            }
          }}
        />
        <Flexbox horizontal justify="flex-end">
          {isStreaming ? (
            <Button
              danger
              icon={<Icon icon={SquareIcon} />}
              size="small"
              onClick={() => void sideQuestionActions.cancelTurn(sideQuestionId)}
            >
              {t('btw.cancel')}
            </Button>
          ) : (
            <Button
              disabled={!draft.trim()}
              icon={<Icon icon={SendIcon} />}
              size="small"
              type="primary"
              onClick={() => void handleSubmit()}
            >
              {t('btw.send')}
            </Button>
          )}
        </Flexbox>
      </Flexbox>
    </Flexbox>
  );
});

SideQuestionPane.displayName = 'WorkingSidebarSideQuestionPane';
