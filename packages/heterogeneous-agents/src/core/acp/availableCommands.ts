import { isRecord } from '@lobechat/utils/object';

import type { AcpRpcMessage } from './stdioClient';

export interface AcpAvailableCommand {
  description?: string;
  inputHint?: string;
  name: string;
}

const VALID_COMMAND_NAME = /^[\w.-]+(?::[\w.-]+)*$/;

const normalizeCommandName = (raw: unknown): string | undefined => {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().replace(/^\/+/, '');
  return VALID_COMMAND_NAME.test(trimmed) ? trimmed : undefined;
};

/**
 * Parse an ACP `session/update` notification carrying
 * `sessionUpdate: 'available_commands_update'`. This notification typically
 * arrives during session setup before the first prompt turn, so callers must
 * inspect it before gating on `acceptUpdates`.
 */
export const parseAcpAvailableCommandsUpdate = (
  message: AcpRpcMessage,
): AcpAvailableCommand[] | undefined => {
  if (message.method !== 'session/update' || !isRecord(message.params)) return undefined;
  const update = message.params.update;
  if (!isRecord(update)) return undefined;
  if (
    update.sessionUpdate !== 'available_commands_update' &&
    update.session_update !== 'available_commands_update'
  ) {
    return undefined;
  }

  const rawList = Array.isArray(update.availableCommands)
    ? update.availableCommands
    : Array.isArray(update.available_commands)
      ? update.available_commands
      : undefined;
  if (!rawList) return undefined;

  const commands: AcpAvailableCommand[] = [];
  const seen = new Set<string>();
  for (const entry of rawList) {
    if (!isRecord(entry)) continue;
    const name = normalizeCommandName(entry.name);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const description =
      typeof entry.description === 'string' && entry.description.trim()
        ? entry.description.trim()
        : undefined;
    const inputHint =
      typeof entry.inputHint === 'string' && entry.inputHint.trim()
        ? entry.inputHint.trim()
        : isRecord(entry.input) && typeof entry.input.hint === 'string' && entry.input.hint.trim()
          ? entry.input.hint.trim()
          : undefined;

    commands.push({
      ...(description ? { description } : {}),
      ...(inputHint ? { inputHint } : {}),
      name,
    });
  }

  return commands;
};
