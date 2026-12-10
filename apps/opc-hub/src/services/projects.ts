import { basename } from 'node:path';
import { PUBLIC_CODES, PublicError } from '../errors.js';
import { isDeviceId, str } from '../protocol/guards.js';
import { nowIso, type ProjectRecord, type Store } from '../store/database.js';
import { randomId } from '../util/ids.js';
import type { DeviceService } from './devices.js';

export interface CreateProjectInput {
  name?: string;
  deviceId: string;
  cwd: string;
  defaultAgent?: string;
  description?: string;
  source?: string;
}

export interface UpdateProjectInput {
  name?: string;
  cwd?: string;
  defaultAgent?: string | null;
  description?: string | null;
}

export class ProjectService {
  constructor(
    private readonly store: Store,
    private readonly devices: DeviceService,
  ) {}

  list(deviceId?: string): ProjectRecord[] {
    return this.store.listProjects(deviceId);
  }

  get(id: string): ProjectRecord {
    const project = this.store.getProject(id);
    if (!project) throw new PublicError(404, PUBLIC_CODES.notFound, '项目不存在');
    return project;
  }

  detail(id: string): {
    project: ProjectRecord;
    device: ReturnType<DeviceService['get']>;
    tasks: ReturnType<Store['listTasks']>;
  } {
    const project = this.get(id);
    return {
      project,
      device: this.devices.get(project.deviceId),
      tasks: this.store.listTasks({
        deviceId: project.deviceId,
        cwd: project.cwd,
        limit: 50,
      }),
    };
  }

  create(input: CreateProjectInput): ProjectRecord {
    if (!isDeviceId(input.deviceId)) {
      throw new PublicError(400, PUBLIC_CODES.invalidDeviceId, '设备 ID 非法');
    }
    if (!this.devices.get(input.deviceId)) {
      throw new PublicError(404, PUBLIC_CODES.notFound, '设备不存在');
    }
    const cwd = input.cwd.trim();
    if (!cwd) throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'cwd 不能为空');
    if (!cwd.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(cwd)) {
      throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'cwd 必须是绝对路径');
    }
    if (this.store.findProject(input.deviceId, cwd)) {
      throw new PublicError(409, PUBLIC_CODES.conflict, '该设备上已存在同一 cwd 的项目');
    }
    const now = nowIso();
    const project: ProjectRecord = {
      id: randomId('prj_', 8),
      name: (input.name?.trim() || basename(cwd)).slice(0, 120),
      deviceId: input.deviceId,
      cwd,
      defaultAgent: input.defaultAgent?.trim() || null,
      description: input.description?.trim() || null,
      source: input.source ?? 'manual',
      lastSeenAt: now,
      createdAt: now,
      updatedAt: now,
    };
    this.store.saveProject(project);
    return project;
  }

  update(id: string, input: UpdateProjectInput): ProjectRecord {
    const project = this.get(id);
    if (input.cwd !== undefined) {
      const cwd = input.cwd.trim();
      if (!cwd) throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'cwd 不能为空');
      const existing = this.store.findProject(project.deviceId, cwd);
      if (existing && existing.id !== id) {
        throw new PublicError(409, PUBLIC_CODES.conflict, '该设备上已存在同一 cwd 的项目');
      }
      project.cwd = cwd;
    }
    if (input.name !== undefined) {
      const name = input.name.trim();
      if (!name) throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'name 不能为空');
      project.name = name.slice(0, 120);
    }
    if (input.defaultAgent !== undefined) {
      project.defaultAgent = input.defaultAgent?.trim() || null;
    }
    if (input.description !== undefined) {
      project.description = input.description?.trim() || null;
    }
    project.updatedAt = nowIso();
    this.store.saveProject(project);
    return project;
  }

  delete(id: string): void {
    if (!this.store.deleteProject(id)) {
      throw new PublicError(404, PUBLIC_CODES.notFound, '项目不存在');
    }
  }

  importCandidates(
    deviceId: string,
    paths: string[],
    source = 'session-scan',
  ): { created: ProjectRecord[]; skipped: Array<{ path: string; reason: string }> } {
    if (!isDeviceId(deviceId)) {
      throw new PublicError(400, PUBLIC_CODES.invalidDeviceId, '设备 ID 非法');
    }
    const wanted = new Set(paths);
    const candidates = this.store
      .listProjectCandidates(deviceId, 1000)
      .filter((candidate) => wanted.has(candidate.path));
    const created: ProjectRecord[] = [];
    const skipped: Array<{ path: string; reason: string }> = [];
    for (const candidate of candidates) {
      if (this.store.findProject(deviceId, candidate.path)) {
        skipped.push({ path: candidate.path, reason: '已存在' });
        continue;
      }
      const project = this.create({
        deviceId,
        cwd: candidate.path,
        name: candidate.name,
        ...(candidate.agents[0]?.kind ? { defaultAgent: candidate.agents[0].kind } : {}),
        source,
      });
      project.lastSeenAt = candidate.lastUsedAt ?? project.lastSeenAt;
      this.store.saveProject(project);
      created.push(project);
    }
    this.store.markProjectCandidatesImported(
      deviceId,
      created.map((project) => project.cwd),
    );
    return { created, skipped };
  }
}

export function parseProjectUpdate(body: Record<string, unknown>): UpdateProjectInput {
  const update: UpdateProjectInput = {};
  if (body['name'] !== undefined) update.name = String(body['name']);
  if (body['cwd'] !== undefined) update.cwd = String(body['cwd']);
  if (body['defaultAgent'] !== undefined) {
    update.defaultAgent = body['defaultAgent'] === null ? null : str(body['defaultAgent']);
  }
  if (body['description'] !== undefined) {
    update.description = body['description'] === null ? null : str(body['description']);
  }
  return update;
}
