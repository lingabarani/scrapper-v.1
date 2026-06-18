import { portals } from '../config/portals.js';
import { runPortal } from '../utils/portalRunner.js';
import type { PortalRunSummary, RunnerOptions } from '../types/metadata.js';

export function runSheinCrawler(options: Omit<RunnerOptions, 'portal'>): Promise<PortalRunSummary> {
  return runPortal(portals.shein, { ...options, portal: 'shein' });
}
