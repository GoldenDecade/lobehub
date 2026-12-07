import type {
  AgentStreamEvent,
  AskHeteroSideQuestionParams,
  AskHeteroSideQuestionResult,
  HeteroSideQuestionCompletePayload,
  HeteroSideQuestionErrorPayload,
  HeteroSideQuestionEventPayload,
  NetworkProxySettings,
  SideQuestionExecutionMode,
} from '@lobechat/electron-client-ipc';
import { buildSideQuestionPrompt } from '@lobechat/heterogeneous-agents/protocol';
import { detectHeterogeneousCliCommand } from '@lobechat/heterogeneous-agents/resolveCliCommand';
import {
  AgentStreamPipeline,
  AntigravityAcpSession,
  buildAntigravityAcpPrompt,
  CODEX_DEFAULT_EXECUTION_ARGS,
  CODEX_EXECUTION_MODE_FLAGS,
  CODEX_REQUIRED_ARGS,
  getHeterogeneousAgentSpawnEnv,
  resolveCliSpawnPlan,
  spawnAgent,
} from '@lobechat/heterogeneous-agents/spawn';
import { spawnManaged } from '@lobechat/utils/managedProcess';
import { app as electronApp } from 'electron';

import { buildInheritedSpawnEnv } from '@/controllers/heterogeneousAgentSpawnEnv';
import { buildProxyEnv } from '@/modules/networkProxy/envBuilder';

import { inheritClaudeProfileResources } from './claudeProfileInheritance';

export interface SideQuestionBroadcastFn {
  (channel: 'heteroSideQuestionComplete', payload: HeteroSideQuestionCompletePayload): void;
  (channel: 'heteroSideQuestionError', payload: HeteroSideQuestionErrorPayload): void;
  (channel: 'heteroSideQuestionEvent', payload: HeteroSideQuestionEventPayload): void;
}

export interface SideQuestionRunnerDeps {
  broadcast: SideQuestionBroadcastFn;
  getNetworkProxy: () => NetworkProxySettings | undefined;
  resolveParentAgentSessionId: (sessionId: string) => Promise<string | undefined>;
}

interface ActiveRun {
  cancel: () => void;
  cancelled: boolean;
}

const isMeaningfulOutputEvent = (event: AgentStreamEvent): boolean => {
  if (event.type === 'stream_chunk') {
    const data = event.data as { chunkType?: string; content?: string } | undefined;
    return (
      (data?.chunkType === 'text' || data?.chunkType === 'reasoning') &&
      Boolean(data?.content?.trim())
    );
  }
  return event.type === 'tool_start' || event.type === 'tool_result';
};

const stripFlagPairs = (args: readonly string[], valueFlags: ReadonlySet<string>): string[] => {
  const result: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (valueFlags.has(arg)) {
      i += 1;
      continue;
    }
    const eqIndex = arg.indexOf('=');
    if (eqIndex > 0 && valueFlags.has(arg.slice(0, eqIndex))) continue;
    result.push(arg);
  }
  return result;
};

const sanitizeClaudeForkArgs = (args: readonly string[]): string[] =>
  stripFlagPairs(args, new Set(['--resume', '-r', '--fork-session'])).filter(
    (arg) => arg !== '--fork-session' && arg !== '--continue' && arg !== '-c',
  );

const sanitizeCodexForkArgs = (args: readonly string[]): string[] => {
  const withoutValues = stripFlagPairs(args, new Set(['--sandbox', '-s']));
  return withoutValues.filter(
    (arg) =>
      arg !== 'exec' &&
      arg !== 'resume' &&
      arg !== 'fork' &&
      arg !== '--full-auto' &&
      arg !== '--ephemeral' &&
      arg !== '--json' &&
      arg !== '--skip-git-repo-check',
  );
};

const readErrorText = (event: AgentStreamEvent): string | undefined => {
  if (event.type !== 'error') return undefined;
  const data = event.data as { message?: string } | undefined;
  return typeof data?.message === 'string' && data.message.trim()
    ? data.message.trim()
    : 'Side question execution failed';
};

export class SideQuestionRunner {
  private readonly activeRuns = new Map<string, ActiveRun>();

  constructor(private readonly deps: SideQuestionRunnerDeps) {}

  cancel(requestId: string): boolean {
    const run = this.activeRuns.get(requestId);
    if (!run) return false;
    run.cancelled = true;
    try {
      run.cancel();
    } finally {
      this.activeRuns.delete(requestId);
    }
    return true;
  }

  async ask(params: AskHeteroSideQuestionParams): Promise<AskHeteroSideQuestionResult> {
    const { requestId } = params;
    const parentAgentSessionId =
      params.parentAgentSessionId?.trim() ||
      (params.sessionId
        ? await this.deps.resolveParentAgentSessionId(params.sessionId)
        : undefined);

    const canTryFork = !params.isMainRunning && Boolean(parentAgentSessionId);
    const initialMode: SideQuestionExecutionMode =
      canTryFork &&
      (params.agentType === 'antigravity' ||
        params.agentType === 'claude-code' ||
        params.agentType === 'codex')
        ? 'fork'
        : 'fallback';

    const cwd = params.cwd || process.cwd();
    const baseEnv: Record<string, string | undefined> = {
      ...buildInheritedSpawnEnv(),
      ...buildProxyEnv(this.deps.getNetworkProxy()),
    };

    const status = await detectHeterogeneousCliCommand(params.agentType, params.command);
    if (status.resolvedPathEnv && !params.env?.PATH) {
      baseEnv.PATH = status.resolvedPathEnv;
    }

    const command = status.available && status.path ? status.path : params.command;
    const childEnv = {
      ...baseEnv,
      ...params.env,
    };

    if (params.agentType === 'claude-code' && childEnv.CLAUDE_CONFIG_DIR) {
      await inheritClaudeProfileResources({ targetConfigDir: childEnv.CLAUDE_CONFIG_DIR });
    }

    const runState: ActiveRun = {
      cancel: () => {},
      cancelled: false,
    };
    this.activeRuns.set(requestId, runState);

    void this.executeRun({
      canTryFork,
      childEnv,
      command,
      cwd,
      parentAgentSessionId,
      params,
      runState,
    });

    return { mode: initialMode, requestId };
  }

  private async executeRun(ctx: {
    canTryFork: boolean;
    childEnv: Record<string, string | undefined>;
    command?: string;
    cwd: string;
    parentAgentSessionId?: string;
    params: AskHeteroSideQuestionParams;
    runState: ActiveRun;
  }): Promise<void> {
    const { canTryFork, childEnv, command, cwd, parentAgentSessionId, params, runState } = ctx;
    const { requestId } = params;

    try {
      let finalMode: SideQuestionExecutionMode = 'fallback';
      if (params.agentType === 'antigravity') {
        finalMode = await this.runAntigravity({
          canTryFork,
          childEnv,
          command,
          cwd,
          parentAgentSessionId,
          params,
          runState,
        });
      } else if (params.agentType === 'claude-code') {
        finalMode = await this.runClaudeCode({
          canTryFork,
          childEnv,
          command,
          cwd,
          parentAgentSessionId,
          params,
          runState,
        });
      } else if (params.agentType === 'codex') {
        finalMode = await this.runCodex({
          canTryFork,
          childEnv,
          command,
          cwd,
          parentAgentSessionId,
          params,
          runState,
        });
      } else {
        await this.runSpawned({
          agentType: params.agentType,
          childEnv,
          command,
          cwd,
          extraArgs: params.args,
          prompt: buildSideQuestionPrompt({
            forked: false,
            history: params.history,
            question: params.question,
          }),
          requestId,
          runState,
        });
      }

      if (!runState.cancelled) {
        this.deps.broadcast('heteroSideQuestionComplete', { mode: finalMode, requestId });
      }
    } catch (error) {
      if (!runState.cancelled) {
        this.deps.broadcast('heteroSideQuestionError', {
          error: error instanceof Error ? error.message : String(error),
          requestId,
        });
      }
    } finally {
      this.activeRuns.delete(requestId);
    }
  }

  private async runAntigravity(ctx: {
    canTryFork: boolean;
    childEnv: Record<string, string | undefined>;
    command?: string;
    cwd: string;
    parentAgentSessionId?: string;
    params: AskHeteroSideQuestionParams;
    runState: ActiveRun;
  }): Promise<SideQuestionExecutionMode> {
    const { canTryFork, childEnv, command, cwd, parentAgentSessionId, params, runState } = ctx;
    const { requestId } = params;
    const clientVersion =
      typeof electronApp?.getVersion === 'function' ? electronApp.getVersion() : '1.0.0';

    const fallbackPrompt = buildSideQuestionPrompt({
      forked: false,
      history: params.history,
      question: params.question,
    });
    const fallbackBlocks = await buildAntigravityAcpPrompt(fallbackPrompt);
    const initialPrompt = canTryFork
      ? buildSideQuestionPrompt({ forked: true, question: params.question })
      : fallbackPrompt;
    const initialBlocks = canTryFork
      ? await buildAntigravityAcpPrompt(initialPrompt)
      : fallbackBlocks;

    let mode: SideQuestionExecutionMode = canTryFork ? 'fork' : 'fallback';
    const session = new AntigravityAcpSession({
      args: params.args ?? [],
      clientVersion,
      commandPath: command || 'agy',
      cwd,
      env: getHeterogeneousAgentSpawnEnv(
        'antigravity',
        childEnv as Record<string, string>,
        process.env,
      ),
      forkSessionId: canTryFork ? parentAgentSessionId : undefined,
      onEvents: async (events) => {
        if (runState.cancelled) return;
        for (const event of events) {
          this.deps.broadcast('heteroSideQuestionEvent', { event, requestId });
        }
      },
      onForkFallback: () => {
        mode = 'fallback';
        return fallbackBlocks;
      },
      onRawMessage: () => {},
      onRuntimeStatus: () => {},
      onSessionId: () => {},
      onStderr: () => {},
      operationId: requestId,
      prompt: initialBlocks,
      sessionId: requestId,
    });

    runState.cancel = () => session.close('SIGTERM');
    await session.run();
    return mode;
  }

  private async runClaudeCode(ctx: {
    canTryFork: boolean;
    childEnv: Record<string, string | undefined>;
    command?: string;
    cwd: string;
    parentAgentSessionId?: string;
    params: AskHeteroSideQuestionParams;
    runState: ActiveRun;
  }): Promise<SideQuestionExecutionMode> {
    const { canTryFork, childEnv, command, cwd, parentAgentSessionId, params, runState } = ctx;
    const { requestId } = params;

    if (canTryFork && parentAgentSessionId) {
      const forkResult = await this.runSpawned({
        agentType: 'claude-code',
        bufferErrorForFallback: true,
        childEnv,
        command,
        cwd,
        extraArgs: ['--fork-session', ...sanitizeClaudeForkArgs(params.args ?? [])],
        includePartialMessages: true,
        prompt: buildSideQuestionPrompt({ forked: true, question: params.question }),
        requestId,
        resumeSessionId: parentAgentSessionId,
        runState,
      });
      if (runState.cancelled) return 'fork';
      if (forkResult.emittedOutput || (!forkResult.error && forkResult.exitCode === 0)) {
        return 'fork';
      }
    }

    const fallback = await this.runSpawned({
      agentType: 'claude-code',
      childEnv,
      command,
      cwd,
      extraArgs: sanitizeClaudeForkArgs(params.args ?? []),
      includePartialMessages: true,
      prompt: buildSideQuestionPrompt({
        forked: false,
        history: params.history,
        question: params.question,
      }),
      requestId,
      runState,
    });
    if (fallback.error) throw new Error(fallback.error);
    return 'fallback';
  }

  private async runCodex(ctx: {
    canTryFork: boolean;
    childEnv: Record<string, string | undefined>;
    command?: string;
    cwd: string;
    parentAgentSessionId?: string;
    params: AskHeteroSideQuestionParams;
    runState: ActiveRun;
  }): Promise<SideQuestionExecutionMode> {
    const { canTryFork, childEnv, command, cwd, parentAgentSessionId, params, runState } = ctx;
    const { requestId } = params;

    if (canTryFork && parentAgentSessionId) {
      const forkResult = await this.runCodexExecFork({
        args: params.args ?? [],
        childEnv,
        command: command || 'codex',
        cwd,
        parentAgentSessionId,
        prompt: buildSideQuestionPrompt({ forked: true, question: params.question }),
        requestId,
        runState,
      });
      if (runState.cancelled) return 'fork';
      if (forkResult.emittedOutput || (!forkResult.error && forkResult.exitCode === 0)) {
        return 'fork';
      }
    }

    const fallback = await this.runSpawned({
      agentType: 'codex',
      childEnv,
      command,
      cwd,
      extraArgs: params.args,
      prompt: buildSideQuestionPrompt({
        forked: false,
        history: params.history,
        question: params.question,
      }),
      requestId,
      runState,
    });
    if (fallback.error) throw new Error(fallback.error);
    return 'fallback';
  }

  private async runCodexExecFork(ctx: {
    args: string[];
    childEnv: Record<string, string | undefined>;
    command: string;
    cwd: string;
    parentAgentSessionId: string;
    prompt: string;
    requestId: string;
    runState: ActiveRun;
  }): Promise<{ emittedOutput: boolean; error?: string; exitCode: number | null }> {
    const cleanExtraArgs = sanitizeCodexForkArgs(ctx.args);
    const hasExecutionFlag = cleanExtraArgs.some((arg) =>
      CODEX_EXECUTION_MODE_FLAGS.includes(arg as (typeof CODEX_EXECUTION_MODE_FLAGS)[number]),
    );
    const forkArgs = [
      'exec',
      'fork',
      ...CODEX_REQUIRED_ARGS,
      '--ephemeral',
      ...(hasExecutionFlag ? [] : CODEX_DEFAULT_EXECUTION_ARGS),
      ...cleanExtraArgs,
      ctx.parentAgentSessionId,
      '-',
    ];
    const childEnv = getHeterogeneousAgentSpawnEnv(
      'codex',
      ctx.childEnv as Record<string, string>,
      process.env,
    );
    const spawnPlan = await resolveCliSpawnPlan(ctx.command, forkArgs, childEnv);
    const proc = spawnManaged(spawnPlan.command, spawnPlan.args, {
      cwd: ctx.cwd,
      detached: process.platform !== 'win32',
      env: spawnPlan.env ?? childEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    ctx.runState.cancel = () => {
      try {
        proc.kill('SIGTERM');
      } catch {
        // ignore kill failures after exit
      }
    };

    const pipeline = new AgentStreamPipeline({
      agentType: 'codex',
      cwd: ctx.cwd,
      env: childEnv,
      operationId: ctx.requestId,
    });

    let emittedOutput = false;
    let firstError: string | undefined;
    let exitCode: number | null = null;
    const stderrChunks: string[] = [];

    proc.stderr?.on('data', (chunk: Buffer | string) => {
      stderrChunks.push(chunk.toString());
    });

    const emitBatch = (events: AgentStreamEvent[]) => {
      if (ctx.runState.cancelled) return;
      for (const event of events) {
        if (isMeaningfulOutputEvent(event)) emittedOutput = true;
        const err = readErrorText(event);
        if (err) {
          firstError ??= err;
          if (!emittedOutput) continue;
        }
        this.deps.broadcast('heteroSideQuestionEvent', { event, requestId: ctx.requestId });
      }
    };

    const exitPromise = new Promise<number | null>((resolve, reject) => {
      proc.on('exit', (code) => {
        exitCode = code;
        resolve(code);
      });
      proc.on('error', reject);
    });

    proc.stdin?.end(ctx.prompt);

    try {
      if (proc.stdout) {
        for await (const chunk of proc.stdout) {
          if (ctx.runState.cancelled) break;
          emitBatch(await pipeline.push(chunk as Buffer));
        }
      }
      if (!ctx.runState.cancelled) {
        emitBatch(await pipeline.flush());
      }
      await exitPromise;
    } catch (error) {
      firstError ??= error instanceof Error ? error.message : String(error);
    }

    if (!firstError && exitCode !== 0 && !emittedOutput) {
      firstError = stderrChunks.join('').trim() || `codex exec fork exited with code ${exitCode}`;
    }

    return { emittedOutput, error: firstError, exitCode };
  }

  private async runSpawned(ctx: {
    agentType: string;
    bufferErrorForFallback?: boolean;
    childEnv: Record<string, string | undefined>;
    command?: string;
    cwd: string;
    extraArgs?: string[];
    includePartialMessages?: boolean;
    prompt: string;
    requestId: string;
    resumeSessionId?: string;
    runState: ActiveRun;
  }): Promise<{ emittedOutput: boolean; error?: string; exitCode: number | null }> {
    const cleanEnv = Object.fromEntries(
      Object.entries(ctx.childEnv).filter(([, value]) => value !== undefined),
    ) as Record<string, string>;

    const handle: SpawnAgentHandle = await spawnAgent({
      agentType: ctx.agentType,
      command: ctx.command,
      cwd: ctx.cwd,
      env: cleanEnv,
      extraArgs: ctx.extraArgs,
      includePartialMessages: ctx.includePartialMessages,
      operationId: ctx.requestId,
      prompt: ctx.prompt,
      resumeSessionId: ctx.resumeSessionId,
    });

    ctx.runState.cancel = () => {
      if (handle.interrupt) handle.interrupt('SIGTERM');
      else handle.kill('SIGTERM');
    };

    let emittedOutput = false;
    let firstError: string | undefined;

    try {
      for await (const event of handle.events) {
        if (ctx.runState.cancelled) break;
        if (isMeaningfulOutputEvent(event)) emittedOutput = true;
        const err = readErrorText(event);
        if (err) {
          firstError ??= err;
          if (ctx.bufferErrorForFallback && !emittedOutput) continue;
        }
        this.deps.broadcast('heteroSideQuestionEvent', { event, requestId: ctx.requestId });
      }
      const exit = await handle.exit;
      if (!firstError && exit.code !== 0 && exit.code !== null && !emittedOutput) {
        firstError = `Process exited with code ${exit.code}`;
      }
      return { emittedOutput, error: firstError, exitCode: exit.code };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { emittedOutput, error: firstError ?? message, exitCode: 1 };
    }
  }
}
