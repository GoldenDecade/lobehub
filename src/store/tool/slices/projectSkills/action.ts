import type { ListProjectSkillsResult } from '@lobechat/electron-client-ipc';
import { useEffect } from 'react';

import { createReplicaSlice, recordLens, type ReplicaSyncResult } from '@/libs/replica';
import { projectSkillService } from '@/services/projectSkill';
import { useIsDeviceRpcEnabled } from '@/store/device';
import { type StoreSetter } from '@/store/types';
import { setNamespace } from '@/utils/storeDebug';

import { type ToolStore } from '../../store';
import { EMPTY_PROJECT_SKILLS, projectSkillsResource } from './projection';

const n = setNamespace('projectSkills');

type Setter = StoreSetter<ToolStore>;

export const createProjectSkillsSlice = (set: Setter, get: () => ToolStore, _api?: unknown) =>
  new ProjectSkillsActionImpl(set, get, _api);

export class ProjectSkillsActionImpl {
  readonly #skills;

  constructor(set: Setter, get: () => ToolStore, _api?: unknown) {
    void _api;
    this.#skills = createReplicaSlice(projectSkillsResource, {
      actionPrefix: n('projectSkills'),
      // A host without a scanner answers `undefined`; settle it as an empty scan
      // so the entry stops reading as loading.
      fetcher: async ({ agentType, deviceId, workingDirectory }) =>
        (await projectSkillService.listProjectSkills({
          agentType,
          deviceId,
          scope: workingDirectory,
        })) ?? EMPTY_PROJECT_SKILLS,
      get,
      set,
      stateKey: 'projectSkillsReplica',
      view: recordLens<ToolStore, ListProjectSkillsResult>('projectSkillsMap'),
    });
  }

  /**
   * Scan the project and execution-device skills of one device + directory,
   * shared by the `/` slash menu and the working-sidebar Skills section. A bound
   * `deviceId` scans over the `device.listProjectSkills` RPC, the local desktop
   * over Electron IPC. Pass `undefined` workingDirectory to keep it inert. Read
   * the scan with `projectSkillsSelectors`, not from the return value.
   */
  useFetchProjectSkills = (
    workingDirectory: string | undefined,
    deviceId?: string,
    agentType?: string,
  ): ReplicaSyncResult => {
    const rpcEnabled = useIsDeviceRpcEnabled(deviceId);

    // `useSync(..., { enabled: false })` skips both storage hydration and network
    // sync. Hydrate persisted scans explicitly while offline so cached skills
    // still paint without firing remote RPCs.
    useEffect(() => {
      if (!workingDirectory || rpcEnabled) return;
      void this.#skills.hydrate({ agentType, deviceId, workingDirectory });
    }, [agentType, deviceId, rpcEnabled, workingDirectory]);

    return this.#skills.useSync(
      workingDirectory ? { agentType, deviceId, workingDirectory } : null,
      {
        // Revalidate on focus so newly installed CLI skills or updated plugins
        // surface without restarting the desktop app; dedupingInterval bounds disk scans.
        dedupingInterval: 10_000,
        enabled: rpcEnabled,
        revalidateOnFocus: rpcEnabled,
      },
    );
  };
}

export type ProjectSkillsAction = Pick<ProjectSkillsActionImpl, keyof ProjectSkillsActionImpl>;
