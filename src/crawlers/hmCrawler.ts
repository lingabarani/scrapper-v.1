import { portals } from '../config/portals.js';
import { runPortal } from '../utils/portalRunner.js';
import type { PortalRunSummary, RunnerOptions } from '../types/metadata.js';

export function runHmCrawler(options: Omit<RunnerOptions, 'portal'>): Promise<PortalRunSummary> {
  return runPortal(portals.hm, { ...options, portal: 'hm' });
}
