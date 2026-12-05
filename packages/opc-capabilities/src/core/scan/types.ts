export interface DiscoveredProject {
  path: string;
  lastUsedAt?: string;
  evidence: string[];
}

export interface SessionAdapterLimits {
  maxFiles: number;
  maxLineBytes: number;
}

export interface SessionAdapter {
  kind: string;
  detect(home: string): Promise<boolean> | boolean;
  scan(home: string, limits: SessionAdapterLimits): Promise<DiscoveredProject[]>;
}

export interface ScanSourceReport {
  kind: string;
  detected: boolean;
  found: number;
  error?: string;
}

export interface ScannedAgent {
  kind: string;
  lastUsedAt?: string;
}

export interface ScannedProject {
  path: string;
  name: string;
  exists: boolean;
  confidence: 'high' | 'medium' | 'low';
  agents: ScannedAgent[];
  evidence: string[];
  lastUsedAt?: string;
}

export interface ScanReport {
  kind: 'scan';
  version: 1;
  generatedAt: string;
  home: string;
  roots: string[];
  projects: ScannedProject[];
  sources: ScanSourceReport[];
  warnings: string[];
  truncated: boolean;
}

export interface ScanOptions {
  home?: string;
  roots?: string[];
  maxProjects?: number;
  maxFiles?: number;
  timeoutMs?: number;
}
