import 'dotenv/config';
import type { PortalKey } from './types/metadata.js';
import { portalKeys } from './config/portals.js';
import { runPortals } from './utils/portalRunner.js';

interface CliArgs {
  portal: PortalKey | 'all';
  startUrl?: string;
  maxImagesPerPortal: number;
}

const args = parseArgs(process.argv.slice(2));
await runPortals(args);

function parseArgs(argv: string[]): CliArgs {
  const values = Object.fromEntries(
    argv
      .filter((arg) => arg.startsWith('--'))
      .map((arg) => {
        const [key, ...rest] = arg.slice(2).split('=');
        return [key, rest.join('=') || 'true'];
      }),
  );

  const portal = (values.portal ?? 'all') as PortalKey | 'all';
  if (portal !== 'all' && !portalKeys.includes(portal)) {
    throw new Error(`Invalid --portal=${portal}. Use one of: all, ${portalKeys.join(', ')}`);
  }

  return {
    portal,
    startUrl: values.startUrl,
    maxImagesPerPortal: Number(values.maxImagesPerPortal ?? process.env.MAX_IMAGES_PER_PORTAL ?? 25),
  };
}
