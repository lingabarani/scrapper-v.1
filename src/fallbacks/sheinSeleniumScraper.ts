import 'dotenv/config';

process.env.SELENIUM_PORTAL = 'shein';

await import('./zaraSeleniumScraper.js');
