import { execFile, spawn } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import * as os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { detectHeterogeneousCliCommand } from '@lobechat/heterogeneous-agents/resolveCliCommand';
import { isRecord } from '@lobechat/utils/object';
import matter from 'gray-matter';

import type { ProjectSkillItem, ProjectSkillSource } from './types';

const execFileAsync = promisify(execFile);

/** agy has no `skills list`; enabled plugins come from this, with a config fallback. */
const PLUGIN_LIST_TIMEOUT_MS = 4000;
const PLUGIN_LIST_CACHE_TTL_MS = 60_000;
const ACP_COMMANDS_TIMEOUT_MS = 6000;
const ACP_COMMANDS_CACHE_TTL_MS = 5 * 60_000;

/**
 * Interactive TUI/App commands and LobeHub built-in commands that `agy acp`
 * advertises in `available_commands_update` but should not appear as raw
 * `cliSkill` prompt items.
 */
const NON_SKILL_ANTIGRAVITY_ACP_COMMANDS = new Set([
  'agents',
  'btw',
  'clear',
  'compact',
  'config',
  'context',
  'copy',
  'credits',
  'diff',
  'effort',
  'exit',
  'goal',
  'model',
  'new',
  'newtopic',
  'permissions',
  'quit',
  'resume',
  'settings',
  'statusline',
  'tasks',
  'title',
  'usage',
]);

export interface ListAntigravitySkillsOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  home?: string;
  /** Whether to probe `agy acp` for dynamic slash commands (`/boost`, `/plan`, …). Defaults to true. */
  includeAcpCommands?: boolean;
}

interface AntigravityScanRoot {
  source: Extract<
    ProjectSkillSource,
    'antigravity-builtin' | 'antigravity-global' | 'antigravity-plugin'
  >;
  sourceRoot: string;
}

/**
 * `agy` stores skills outside the working directory. Discovery order is the
 * order callers should prefer on a name collision (a skill the user installed
 * beats a plugin skill, which beats the CLI's own builtins):
 *
 * - global: `~/.gemini/config/skills/<name>/SKILL.md`, `~/.gemini/antigravity-cli/skills/<name>/SKILL.md`,
 *   `~/.gemini/antigravity/skills/<name>/SKILL.md`
 * - plugin: `~/.gemini/config/plugins/<plugin>/skills/<name>/SKILL.md`, only
 *   for plugins `agy plugin list --json` reports enabled (config.json when the
 *   CLI is missing or too slow)
 * - builtin: `~/.gemini/antigravity-cli/builtin/skills/<name>/SKILL.md`,
 *   `~/.gemini/antigravity-cli/builtin/contrib/skills/<name>/SKILL.md`,
 *   `~/.gemini/antigravity/builtin/skills/<name>/SKILL.md`
 *
 * Skills marked `disable-slash-command: true` are internal (the swarm pane, UI
 * navigation) and never appear as a `/name` the user can type.
 */
export const antigravitySkillRoots = (home = os.homedir()): AntigravityScanRoot[] => [
  {
    source: 'antigravity-global',
    sourceRoot: path.join(home, '.gemini', 'config', 'skills'),
  },
  {
    source: 'antigravity-global',
    sourceRoot: path.join(home, '.gemini', 'antigravity-cli', 'skills'),
  },
  {
    source: 'antigravity-global',
    sourceRoot: path.join(home, '.gemini', 'antigravity', 'skills'),
  },
  {
    source: 'antigravity-plugin',
    sourceRoot: path.join(home, '.gemini', 'config', 'plugins'),
  },
  {
    source: 'antigravity-builtin',
    sourceRoot: path.join(home, '.gemini', 'antigravity-cli', 'builtin', 'skills'),
  },
  {
    source: 'antigravity-builtin',
    sourceRoot: path.join(home, '.gemini', 'antigravity-cli', 'builtin', 'contrib', 'skills'),
  },
  {
    source: 'antigravity-builtin',
    sourceRoot: path.join(home, '.gemini', 'antigravity', 'builtin', 'skills'),
  },
];

const readString = (data: Record<string, unknown>, field: string) => {
  const value = data[field];
  return typeof value === 'string' ? value.trim() : undefined;
};

/** True when the skill is an internal helper agy itself will not expand from `/name`. */
export const isSlashCommandDisabled = (data: Record<string, unknown>): boolean => {
  const value = data['disable-slash-command'];
  return value === true || value === 'true';
};

interface ParsedSkillFile {
  description?: string;
  disabled: boolean;
  name?: string;
}

const parseSkillFile = (raw: string): ParsedSkillFile => {
  try {
    const { data } = matter(raw) as { data: Record<string, unknown> };
    return {
      description: readString(data, 'description'),
      disabled: isSlashCommandDisabled(data),
      name: readString(data, 'name'),
    };
  } catch {
    return { disabled: false };
  }
};

const listChildDirs = async (dir: string): Promise<string[]> => {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter(
        (entry) => (entry.isDirectory() || entry.isSymbolicLink()) && !entry.name.startsWith('.'),
      )
      .map((entry) => entry.name);
  } catch {
    return [];
  }
};

/**
 * A name agy can expand from a leading `/name`. Anything with whitespace or a
 * slash would serialize into a command agy cannot match, so it is dropped
 * rather than offered.
 */
const isInvocableName = (name: string) => /^[\w.-]+(?::[\w.-]+)?$/.test(name);

const readSkillItem = async (
  skillDir: string,
  source: AntigravityScanRoot['source'],
): Promise<ProjectSkillItem | null> => {
  try {
    const skillFile = path.join(skillDir, 'SKILL.md');
    const parsed = parseSkillFile(await readFile(skillFile, 'utf8'));
    if (parsed.disabled) return null;

    const name = parsed.name || path.basename(skillDir);
    if (!isInvocableName(name)) return null;

    return {
      description: parsed.description || undefined,
      name,
      path: skillFile,
      previewRoot: skillDir,
      scope: 'device',
      skillDir,
      source,
    };
  } catch {
    return null;
  }
};

interface PluginListEntry {
  enabled?: boolean;
  path?: string;
}

interface CacheEntry<T> {
  expiresAt: number;
  promise: Promise<T>;
}

const pluginDirsCache = new Map<string, CacheEntry<string[]>>();
const acpCommandsCache = new Map<string, CacheEntry<ProjectSkillItem[]>>();

export const resetAntigravitySkillsCache = (): void => {
  pluginDirsCache.clear();
  acpCommandsCache.clear();
};

const fetchEnabledPluginDirs = async (home: string, env: NodeJS.ProcessEnv): Promise<string[]> => {
  try {
    const status = await detectHeterogeneousCliCommand('antigravity', 'agy', env).catch(() => ({
      available: false as const,
      path: undefined,
      resolvedPathEnv: undefined,
    }));
    const command = status.available && status.path ? status.path : 'agy';
    const spawnEnv =
      status.available && status.resolvedPathEnv ? { ...env, PATH: status.resolvedPathEnv } : env;
    const { stdout } = await execFileAsync(command, ['plugin', 'list', '--json'], {
      env: spawnEnv,
      timeout: PLUGIN_LIST_TIMEOUT_MS,
      windowsHide: true,
    });
    const parsed = JSON.parse(stdout) as unknown;
    if (!Array.isArray(parsed)) return readEnabledPluginDirsFromConfig(home);

    return parsed
      .filter((entry): entry is PluginListEntry => !!entry && typeof entry === 'object')
      .filter((entry) => entry.enabled !== false && typeof entry.path === 'string')
      .map((entry) => entry.path as string);
  } catch {
    return readEnabledPluginDirsFromConfig(home);
  }
};

/** Plugins `agy` itself would load. Cached per home; a missing or slow CLI falls back to config. */
const listEnabledPluginDirs = async (home: string, env: NodeJS.ProcessEnv): Promise<string[]> => {
  const now = Date.now();
  const cached = pluginDirsCache.get(home);
  if (cached && cached.expiresAt > now) return cached.promise;

  const promise = fetchEnabledPluginDirs(home, env).catch((error) => {
    pluginDirsCache.delete(home);
    throw error;
  });
  pluginDirsCache.set(home, { expiresAt: now + PLUGIN_LIST_CACHE_TTL_MS, promise });
  return promise;
};

/**
 * The rule agy uses when it cannot be asked: a config.json entry wins, and a
 * plugin without one is enabled unless its own plugin.json says `disabled`.
 */
const readEnabledPluginDirsFromConfig = async (home: string): Promise<string[]> => {
  const pluginsDir = path.join(home, '.gemini', 'config', 'plugins');
  const names = await listChildDirs(pluginsDir);

  let configured: Record<string, { enabled?: boolean }> = {};
  try {
    const raw = JSON.parse(
      await readFile(path.join(home, '.gemini', 'config', 'config.json'), 'utf8'),
    ) as { plugins?: unknown };
    if (raw.plugins && typeof raw.plugins === 'object' && !Array.isArray(raw.plugins)) {
      configured = raw.plugins as Record<string, { enabled?: boolean }>;
    }
  } catch {
    // No config — every plugin decides for itself.
  }

  const enabled: string[] = [];
  for (const name of names) {
    const entry = configured[name];
    if (entry && entry.enabled === false) continue;
    if (!entry) {
      try {
        const plugin = JSON.parse(
          await readFile(path.join(pluginsDir, name, 'plugin.json'), 'utf8'),
        ) as { disabled?: boolean };
        if (plugin.disabled === true) continue;
      } catch {
        // A plugin without plugin.json is still a directory agy may load.
      }
    }
    enabled.push(path.join(pluginsDir, name));
  }
  return enabled;
};

const scanFlatRoot = async (root: AntigravityScanRoot): Promise<ProjectSkillItem[]> => {
  const names = await listChildDirs(root.sourceRoot);
  const skills = await Promise.all(
    names.map((name) => readSkillItem(path.join(root.sourceRoot, name), root.source)),
  );
  return skills.filter((skill): skill is ProjectSkillItem => skill !== null);
};

const scanPluginRoot = async (
  root: AntigravityScanRoot,
  home: string,
  env: NodeJS.ProcessEnv,
): Promise<ProjectSkillItem[]> => {
  const pluginRootEntries = await listChildDirs(root.sourceRoot);
  if (pluginRootEntries.length === 0) return [];

  const pluginDirs = (await listEnabledPluginDirs(home, env)).filter((dir) =>
    dir.startsWith(root.sourceRoot + path.sep),
  );

  const groups = await Promise.all(
    pluginDirs.map(async (pluginDir) => {
      const names = await listChildDirs(path.join(pluginDir, 'skills'));
      const skills = await Promise.all(
        names.map((name) => readSkillItem(path.join(pluginDir, 'skills', name), root.source)),
      );
      return skills.filter((skill): skill is ProjectSkillItem => skill !== null);
    }),
  );
  return groups.flat();
};

const firstLineDescription = (raw: unknown): string | undefined => {
  if (typeof raw !== 'string') return undefined;
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
};

export const extractAntigravityAcpCommandItems = (rawList: unknown): ProjectSkillItem[] => {
  if (!Array.isArray(rawList)) return [];
  const items: ProjectSkillItem[] = [];
  const seen = new Set<string>();

  for (const entry of rawList) {
    if (!isRecord(entry) || typeof entry.name !== 'string') continue;
    const name = entry.name.trim().replace(/^\/+/, '');
    if (!name || !isInvocableName(name)) continue;

    const lower = name.toLowerCase();
    if (NON_SKILL_ANTIGRAVITY_ACP_COMMANDS.has(lower) || seen.has(lower)) continue;
    seen.add(lower);

    items.push({
      description: firstLineDescription(entry.description),
      name,
      path: '',
      previewRoot: '',
      scope: 'device',
      skillDir: `antigravity-command:${name}`,
      source: 'antigravity-builtin',
    });
  }

  return items;
};

const probeAntigravityAcpCommands = (
  commandPath: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
  resolvedPathEnv?: string,
): Promise<ProjectSkillItem[]> => {
  const spawnEnv: NodeJS.ProcessEnv = { ...env };
  if (resolvedPathEnv) spawnEnv.PATH = resolvedPathEnv;

  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(commandPath, ['acp'], {
        cwd,
        env: spawnEnv,
        shell: process.platform === 'win32' && /\.(?:bat|cmd)$/i.test(commandPath),
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
      });
    } catch {
      resolve([]);
      return;
    }

    let settled = false;
    let sessionSent = false;
    let buffer = '';

    const finish = (items: ProjectSkillItem[]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.stdin?.end();
      } catch {
        // Ignore close errors.
      }
      if (!child.killed) {
        try {
          child.kill();
        } catch {
          // Ignore already-exited errors.
        }
      }
      resolve(items);
    };

    const handleLine = (rawLine: string): boolean => {
      const line = rawLine.trim();
      if (!line) return false;
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        return false;
      }
      if (!isRecord(message)) return false;

      if (!sessionSent && message.id === 1 && !message.error) {
        sessionSent = true;
        try {
          child.stdin?.write(
            `${JSON.stringify({
              id: 2,
              jsonrpc: '2.0',
              method: 'session/new',
              params: { cwd, mcpServers: [] },
            })}\n`,
          );
        } catch {
          finish([]);
          return true;
        }
        return false;
      }

      if (message.method === 'session/update' && isRecord(message.params)) {
        const update = message.params.update;
        if (
          isRecord(update) &&
          (update.sessionUpdate === 'available_commands_update' ||
            update.session_update === 'available_commands_update')
        ) {
          const rawList = Array.isArray(update.availableCommands)
            ? update.availableCommands
            : Array.isArray(update.available_commands)
              ? update.available_commands
              : undefined;
          if (rawList) {
            finish(extractAntigravityAcpCommandItems(rawList));
            return true;
          }
        }
      }

      return false;
    };

    const timer = setTimeout(() => finish([]), ACP_COMMANDS_TIMEOUT_MS);
    timer.unref?.();

    child.stdin?.on('error', () => {});
    child.on('error', () => finish([]));
    child.stdout?.on('data', (chunk: Buffer | string) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (handleLine(line)) return;
      }
    });
    child.on('close', () => {
      if (!settled && buffer.trim()) {
        handleLine(buffer);
      }
      finish([]);
    });

    try {
      child.stdin?.write(
        `${JSON.stringify({
          id: 1,
          jsonrpc: '2.0',
          method: 'initialize',
          params: {
            clientCapabilities: {
              fs: { readTextFile: false, writeTextFile: false },
              terminal: false,
            },
            clientInfo: { name: 'lobehub-skill-probe', version: '1.0.0' },
            protocolVersion: 1,
          },
        })}\n`,
      );
    } catch {
      finish([]);
    }
  });
};

const loadAntigravityAcpCommands = async (
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<ProjectSkillItem[]> => {
  const status = await detectHeterogeneousCliCommand('antigravity', 'agy', env).catch(() => ({
    available: false as const,
    path: undefined,
    resolvedPathEnv: undefined,
    version: undefined,
  }));
  if (!status.available || !status.path) return [];

  const resolvedCwd = path.resolve(cwd);
  const cacheKey = `${status.path}@${status.version ?? ''}::${resolvedCwd}`;
  const now = Date.now();
  const cached = acpCommandsCache.get(cacheKey);
  if (cached && cached.expiresAt > now) return cached.promise;

  const promise = probeAntigravityAcpCommands(
    status.path,
    resolvedCwd,
    env,
    status.resolvedPathEnv,
  ).then(
    (items) => {
      if (items.length === 0) acpCommandsCache.delete(cacheKey);
      return items;
    },
    () => {
      acpCommandsCache.delete(cacheKey);
      return [];
    },
  );
  acpCommandsCache.set(cacheKey, { expiresAt: now + ACP_COMMANDS_CACHE_TTL_MS, promise });
  return promise;
};

/**
 * agy's own skills, in preference order. A name already seen is dropped, so a
 * user skill shadows a plugin skill of the same name and the menu offers one
 * `/name`. Also merges prompt-executable ACP commands (`/boost`, `/plan`, …).
 */
export const listAntigravitySkills = async (
  options: ListAntigravitySkillsOptions | string = {},
): Promise<ProjectSkillItem[]> => {
  const opts: ListAntigravitySkillsOptions =
    typeof options === 'string' ? { home: options } : options;
  const home = opts.home ?? os.homedir();
  const env = opts.env ?? process.env;
  const cwd = opts.cwd ?? home;
  const includeAcpCommands = opts.includeAcpCommands ?? true;

  const roots = antigravitySkillRoots(home);
  const [rootGroups, acpCommands] = await Promise.all([
    Promise.all(
      roots.map((root) =>
        root.source === 'antigravity-plugin' ? scanPluginRoot(root, home, env) : scanFlatRoot(root),
      ),
    ),
    includeAcpCommands ? loadAntigravityAcpCommands(cwd, env) : Promise.resolve([]),
  ]);

  const seen = new Set<string>();
  const skills: ProjectSkillItem[] = [];

  for (const found of rootGroups) {
    for (const skill of found) {
      const key = skill.name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      skills.push(skill);
    }
  }

  for (const cmd of acpCommands) {
    const key = cmd.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    skills.push(cmd);
  }

  return skills;
};
