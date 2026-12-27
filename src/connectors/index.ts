import { ashby, greenhouse, lever, oracle, smartrecruiters } from './boards.ts';
import { phenom } from './phenom.ts';
import { sitemap } from './sitemap.ts';
import type { Connector } from './types.ts';
import { workday } from './workday.ts';

export const connectors: Record<string, Connector> = {
  workday,
  phenom,
  sitemap,
  // iCIMS career sites publish a sitemap and JobPosting data. Set detailSuffix to "?in_iframe=1" in the registry.
  icims: sitemap,
  greenhouse,
  lever,
  ashby,
  smartrecruiters,
  oracle,
};
