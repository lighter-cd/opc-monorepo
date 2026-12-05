import {
  nowIso,
  type DeviceCapabilityRecord,
  type ProjectCandidateRecord,
  type Store,
} from '../store/database.js';

/**
 * 只读能力层状态与历史项目候选。
 * 安装/回滚/扫描/删除已迁移到设备维护扩展（MaintenanceService），这里不再生成助手 prompt。
 */
export class CapabilityService {
  constructor(private readonly store: Store) {}

  status(deviceId: string): DeviceCapabilityRecord {
    return (
      this.store.getDeviceCapability(deviceId) ?? {
        deviceId,
        release: null,
        commit: null,
        ref: null,
        version: null,
        targets: {},
        status: 'missing',
        installedAt: null,
        lastDeployTaskId: null,
        lastError: null,
        updatedAt: nowIso(),
      }
    );
  }

  candidates(deviceId: string): ProjectCandidateRecord[] {
    return this.store.listProjectCandidates(deviceId);
  }
}
