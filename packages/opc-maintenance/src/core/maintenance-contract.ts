/** OPC maintenance 扩展的身份与白名单；与 contracts/opc-maintenance-v1.json 对齐。 */
export const OPC_MAINTENANCE_EXTENSION = 'opc';
export const OPC_MAINTENANCE_VERSION = 1;

export const OPC_MAINTENANCE_METHODS = [
  'capabilities.status',
  'capabilities.install',
  'capabilities.rollback',
  'projects.scan',
  'projects.profile',
  'projects.forget',
] as const;

export type OpcMaintenanceMethod = (typeof OPC_MAINTENANCE_METHODS)[number];

export const OPC_MAINTENANCE_SCOPES: Record<OpcMaintenanceMethod, string> = {
  'capabilities.status': 'device:read',
  'capabilities.install': 'device:maintain',
  'capabilities.rollback': 'device:maintain',
  'projects.scan': 'device:read',
  'projects.profile': 'device:read',
  'projects.forget': 'device:maintain',
};

export const OPC_FORGET_SCOPES = {
  dryRun: 'device:read',
  apply: 'device:maintain',
} as const;

export const OPC_MAINTENANCE_ERROR_CODES = [
  'invalid_request',
  'unsupported_scope',
  'method_not_supported',
  'dev_install_exists',
  'commit_mismatch',
  'checksum_mismatch',
  'install_lock',
  'permission_denied',
  'not_installed',
  'backup_failed',
  'timeout',
  'aborted',
  'internal',
] as const;

export type OpcMaintenanceErrorCode = (typeof OPC_MAINTENANCE_ERROR_CODES)[number];
