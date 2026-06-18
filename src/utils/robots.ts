import { logger } from './logger.js';

export async function robotsAllowed(targetUrl: string, userAgent = '*'): Promise<boolean> {
  if (process.env.RESPECT_ROBOTS_TXT?.toLowerCase() === 'false') return true;
  try {
    const parsed = new URL(targetUrl);
    const robotsUrl = `${parsed.origin}/robots.txt`;
    const response = await fetch(robotsUrl, { headers: { 'User-Agent': userAgent } });
    if (!response.ok) return true;
    const body = await response.text();
    return isAllowedByRobots(body, parsed.pathname, userAgent);
  } catch (error) {
    logger.warn('Robots check failed open', { targetUrl, error: String(error) });
    return true;
  }
}

function isAllowedByRobots(robotsText: string, pathname: string, userAgent: string): boolean {
  const groups = robotsText.split(/\n(?=User-agent:)/i);
  const matching = groups.filter((group) => {
    const agents = [...group.matchAll(/^User-agent:\s*(.+)$/gim)].map((match) => match[1].trim().toLowerCase());
    return agents.includes('*') || agents.includes(userAgent.toLowerCase());
  });
  for (const group of matching) {
    for (const match of group.matchAll(/^Disallow:\s*(.*)$/gim)) {
      const rule = match[1].trim();
      if (rule && pathname.startsWith(rule)) return false;
    }
  }
  return true;
}
