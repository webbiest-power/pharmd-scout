import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { classify, type Classification, type PostingText } from '../src/classify/index.ts';
import { clip, EXCERPT_WORDS } from '../src/classify/excerpt.ts';
import { worthReading } from '../src/classify/semantic.ts';
import { readJobPage } from '../src/connectors/sitemap.ts';
import type { ConnectorContext, PostingIdentity } from '../src/connectors/types.ts';
import { readWorkdayDetail } from '../src/connectors/workday.ts';
import { blocksToText, htmlToBlocks } from '../src/html.ts';
import { loadRegistry, sourcesOf } from '../src/registry.ts';
import { checkLink } from '../src/verify.ts';
import { sitemap } from '../src/connectors/sitemap.ts';

// Short phrases taken from postings read on December 27, 2026. Each one broke a rule, or easily could have.
const read = (description: string, extra: Partial<PostingText> = {}): Promise<Classification> =>
  classify({ employer: 'Test', title: 'Lead Director, Payer Relations', locations: ['Remote'], countries: ['United States of America'], workTypeLabel: null, employmentLabel: 'Full time', description, ...extra });

describe('wording from real qualifications', () => {
  test('section names count as headings even when they are not bold', async () => {
    const text = blocksToText(htmlToBlocks('<p>Preferred Qualifications</p><ul><li>Advanced degree such as MBA, PharmD, JD</li></ul><p>Education</p><ul><li>Master’s degree preferred.</li></ul>'));
    assert.match(text, /^# Preferred Qualifications$/m);
    assert.equal((await read(text)).degree.status, 'Preferred');
  });
  test('"Completion of Doctor of Pharmacy" is a requirement, not a coworker', async () => {
    assert.equal((await read('# Required Qualifications:\n- Completion of Doctor of Pharmacy (PharmD) degree')).degree.status, 'Required');
  });
  test('a pharmacist as one example of accepted experience does not make it a pharmacist job', async () => {
    const result = await read('# BASIC QUALIFICATIONS\n- Bachelor’s Degree\n- 2 years of experience in relevant Healthcare/Scientific roles (e.g., RN, Pharmacist, PT, OT, etc.)');
    assert.notEqual(result.decision, 'publish');
  });
  test('two states at hire, the other license later', async () => {
    const { license } = await read('# Required Qualifications\n- Active and unrestricted TX and/or AZ pharmacist license.\n- Must obtain secondary license within 90 days of hire.');
    assert.deepEqual([license.states, license.timing, license.anotherLater], [['AZ', 'TX'], 'at hire', true]);
  });
  test('a license due after a residency starts is not needed at hire', async () => {
    const { license } = await read('# Minimum Requirements:\n- Pharmacy Licensure in any US State (within 90 days of residency start)');
    assert.deepEqual([license.status, license.scope, license.timing], ['Required', 'any state', 'after hire']);
  });
});

describe('what the first live search got wrong', () => {
  test('sentences that only sound like pharmacy are not compared by meaning', () => {
    for (const line of ['Pharmacy experience.', 'Associate degree and 6 years of sales experience within pharmaceutical, biotech or medical device industries', 'Doctorate degree and 2 years of patient services, and/or access and reimbursement, experience', 'Must be a licensed pharmacy technician in Florida', 'College degree preferred or equivalent pharmacy benefit management experience', 'PhD in Pharmacology, Neuroscience or a related field', 'Nursing, CHES or other clinical licensure and clinical practices experience in a clinical role']) assert.equal(worthReading(line), false, line);
    for (const line of ['Graduation from an ACPE-accredited professional pharmacy program', 'Registered with the New Jersey Board of Pharmacy', 'Clinical doctorate with a background in drug therapy management', 'Must be a licensed healthcare professional such as a pharmacist or nurse practitioner']) assert.equal(worthReading(line), true, line);
  });
  test('a license named only in the title', async () => {
    const { decision, license, country } = await read('# Requirements\n- Doctor of Pharmacy (PharmD) or equivalent advanced degree and be a licensed Pharmacist', { title: 'Clinical Pharmacist (TX License Required)', locations: ['Remote', 'Corporate'], countries: [] });
    assert.deepEqual([decision, country, license.status, license.states], ['publish', 'us', 'Required', ['TX']]);
  });
});

describe('a doctoral degree in pharmacy without the letters PharmD', () => {
  const degreeOf = async (line: string) => { const { decision, degree } = await read(`# Requirements\n- ${line}`, { title: 'Director, HEOR (Remote)', locations: ['Ridgefield, CT'] }); return [decision, degree.status]; };
  test('counts when it stands next to medicine or nursing', async () => {
    assert.deepEqual(await degreeOf('PhD in relevant discipline orDoctoral degree from an accredited institution in a clinical discipline (e.g. medicine, pharmacy, nursing) andformal training in HEOR'), ['publish', 'Accepted']);
    assert.deepEqual(await degreeOf('Terminal degree in a health science (medicine, pharmacy) preferred'), ['publish', 'Preferred']);
  });
  test('waits for a person when it may be a research degree, and a postdoctoral post is not a degree', async () => {
    assert.deepEqual(await degreeOf('Preferred: Master’s Degree or Doctoral Degree (e.g., PhD) in pharmacy, life sciences or chemistry'), ['review', 'Unspecified']);
    assert.deepEqual(await degreeOf('Doctorate in chemistry, pharmacy or biology'), ['review', 'Unspecified']);
    assert.deepEqual(await degreeOf('Postdoctoral training in a clinical pharmacy lab'), ['exclude', 'Unspecified']);
  });
});

describe('wording from real remote and office statements', () => {
  const pharmd = '# Requirements\n- PharmD required\n';
  test('"Remote is NOT an option" is a no', async () => {
    for (const line of ['Remote is NOT an option for this position.', 'This position is not a remote position.', 'No remote work.', 'Remote work is not available for this role.']) {
      const result = await read(`${pharmd}${line}`, { locations: ['South San Francisco, California, United States'] });
      assert.deepEqual([result.decision, result.remote.status], ['exclude', 'not remote'], line);
    }
    // One state left out is a limit on where you live, not a no to remote work.
    const limited = await read(`${pharmd}This is a remote position. Remote work is not available in California.`);
    assert.deepEqual([limited.decision, limited.remote.excludedStates], ['publish', ['CA']]);
  });
  test('states named for an internet allowance or a pay rule are not where you must live', async () => {
    const { remote } = await read(`${pharmd}Location: Must reside in Ohio or Texas only.\nAssociates who live and work from Home in the state of California, Illinois, Montana, or South Dakota will be provided a bi-weekly payment for their internet expense.\nFor candidates who are based in New York, the salary range is higher.`, { locations: ['Remote Ohio'] });
    assert.deepEqual([remote.scope, remote.states], ['listed states', ['OH', 'TX']]);
  });
  test('a yes/no field behind the page is not enough next to an office address', async () => {
    const office = await read(pharmd, { locations: ['Tulsa, OK, United States', 'Applicants in United States'], workTypeLabel: 'Remote: yes' });
    assert.deepEqual([office.decision, office.reasons], ['review', ['Only a yes/no field behind the page says remote. The words of the posting do not']]);
    assert.equal((await read(pharmd, { locations: ['Home, PA, United States'], workTypeLabel: 'Remote (TELECOMMUTE)' })).decision, 'publish');
    assert.equal((await read(`${pharmd}Location: Remote with up to 25% travel`, { locations: ['Saint Louis, MO, United States'], workTypeLabel: 'Remote: yes' })).decision, 'publish');
    assert.equal((await read(pharmd, { locations: ['Atlanta, GA, United States'], workTypeLabel: 'Remote' })).decision, 'publish');
  });
  test('country fields: Germany is not Delaware, and a state named in the title settles a bare "Remote"', async () => {
    for (const [country, label] of [['DE', 'München, Bavaria, Germany'], ['AR', 'Buenos Aires, Argentina'], ['Chinese Mainland', 'Shanghai, Chinese Mainland']] as const) {
      assert.equal((await read(`${pharmd}This is a remote role.`, { countries: [country], locations: [label] })).country, 'foreign', country);
    }
    const bare = await read(`${pharmd}This is a Remote/Work-From-Home role.\nMust Reside in New Mexico or in Arizona`, { countries: [], locations: ['Remote'], title: 'Clinical Pharmacist (Remote in Arizona or New Mexico)' });
    assert.deepEqual([bare.decision, bare.country, bare.remote.states], ['publish', 'us', ['AZ', 'NM']]);
  });
  test('"requires you to work within our pharmacy and not from your home" beats talk of remote order entry', async () => {
    const { decision, reasons } = await read(`${pharmd}This position requires you to work within our licensed pharmacy and not from your home.\nJoin our remote pharmacy team. Remote order entry and evaluation.`, { title: 'Pharmacist 7on/7off Overnight', locations: ['Stafford, TX'] });
    assert.deepEqual([decision, reasons], ['exclude', ['The posting rules out remote work']]);
  });
  test('a pharmacist license from a named state settles the country of a bare "Remote"', async () => {
    const licensed = await read('# Requirements\n- PharmD or BS in Pharmacy\n- Active Tennessee pharmacist license required', { title: 'Clinical Pharmacist - TN License Required', countries: [], locations: ['Remote'] });
    assert.deepEqual([licensed.decision, licensed.country], ['publish', 'us']);
    assert.equal((await read(pharmd, { countries: [], locations: ['Remote'] })).country, 'unclear');
  });
  test('pay printed as a minimum and a maximum under two headings', async () => {
    const { pay } = await read(`${pharmd}This is a remote role.\n# Pay Range Minimum:\n$108,600.00\n# Pay Range Maximum:\n$184,200.00`);
    assert.deepEqual([pay?.min, pay?.max, pay?.unit], [108600, 184200, 'year']);
  });
  test('travel under its own heading counts, and a checklist of physical demands does not', async () => {
    const { travel } = await read(`${pharmd}# Travel Requirement:\n0% - 25%\n# Physical demands\nTravel regularly from the office to various work sites or from site-to-site: Rarely`);
    assert.deepEqual([travel?.maxPercent, travel?.text], [25, '0% - 25%']);
  });
  test('"remote candidates based in the U.S. will be considered" beats a one-state label', async () => {
    const { remote } = await read(`${pharmd}Location: Fully remote candidates based in the U.S. will be considered.`, { locations: ['Work At Home-Rhode Island'], workTypeLabel: 'Remote' });
    assert.deepEqual([remote.scope, remote.scopeBasis], ['nationwide', 'text']);
  });
  test('"must live in the U.S." does not promise every state', async () => {
    assert.equal((await read(`${pharmd}This is a remote role. Candidates must live in the United States.`)).remote.scope, 'not stated');
  });
  test('a state that comes only from a label says so', async () => {
    const { remote } = await read(pharmd, { locations: ['Work At Home-Texas'] });
    assert.deepEqual([remote.scope, remote.scopeBasis, remote.states], ['listed states', 'label', ['TX']]);
  });
  test('telecommuting with a monthly office visit is not fully remote', async () => {
    const text = `${pharmd}If you are located within commuting distance of Phoenix, AZ, you will have the flexibility to telecommute* with one office visit per month as you take on some tough challenges.`;
    assert.equal((await read(text, { locations: ['Phoenix, Arizona'] })).decision, 'exclude');
    assert.equal((await read(text, { locations: ['Phoenix, Arizona'], title: 'Clinical Manager - Remote' })).decision, 'review');
  });
  test('a share of time in the office is an office requirement', async () => {
    assert.equal((await read(`${pharmd}You will be expected to work in-person at your assigned office location more than 50% of time per week.`, { locations: ['Bloomington, MN'] })).decision, 'exclude');
  });
  test('a job marked Remote whose text says hybrid goes to a person, one marked Hybrid is left out', async () => {
    const text = `${pharmd}Location: Remote/Hybrid in Saint Louis, MO. A hybrid position means that you will be expected to work in-person.`;
    assert.equal((await read(text, { workTypeLabel: 'Remote', title: 'Managed Care Resident - Remote/Hybrid' })).decision, 'review');
    assert.equal((await read(text, { workTypeLabel: 'Hybrid', title: 'Managed Care Resident - Remote/Hybrid' })).decision, 'exclude');
  });
  test('"virtual will be considered" sends even a job marked Hybrid to a person, with those words as evidence', async () => {
    const text = `${pharmd}This is a hybrid role in Saint Louis, MO. If the best candidate lives elsewhere, virtual will be considered.`;
    const result = await read(text, { workTypeLabel: 'Hybrid' });
    assert.equal(result.decision, 'review');
    assert.match(result.evidence.remote[0]!.text, /virtual will be considered/);
    assert.equal((await read(`${pharmd}This is a hybrid role in Saint Louis, MO. Relocation will be considered.`, { workTypeLabel: 'Hybrid' })).decision, 'exclude');
  });
  test('an #LI-Remote tag counts, #LI-Hybrid and #LI-Onsite count against, and the two together go to a person', async () => {
    const where = { locations: ['United States'] };
    assert.equal((await read(`${pharmd}#LI-AB1\n#LI-REMOTE`, where)).decision, 'publish');
    assert.equal((await read(`${pharmd}#LI-Hybrid`, where)).decision, 'exclude');
    assert.equal((await read(`${pharmd}# Equal Opportunity\nWe welcome everyone.\n#LI-Onsite`, where)).decision, 'exclude');
    assert.equal((await read(`${pharmd}#LI-Remote #LI-Hybrid`, where)).decision, 'review');
  });
  test('hybrid that applies only to people near an office is a flag, not a refusal', async () => {
    const encouraged = await read(`${pharmd}#LI-REMOTE\nWe support remote working, and we encourage new hires who are based within a short commute of one of our offices to work on a hybrid basis.`, { locations: ['United States'] });
    assert.equal(encouraged.decision, 'publish');
    assert.match(encouraged.remote.officeIfNearby!, /hybrid|office/);
    assert.deepEqual([encouraged.remote.scope, encouraged.remote.residency], ['not stated', null]);
    const unless = await read(`${pharmd}Work Location: This role is remote with some travel, unless the candidate is located near a company site where we work in a hybrid setting.`, { locations: ['US: USA Remote'], workTypeLabel: 'Remote' });
    assert.deepEqual([unless.decision, unless.remote.scope], ['publish', 'nationwide']);
    // Without any remote statement for everyone else, living near the office is the whole arrangement.
    assert.equal((await read(`${pharmd}Candidates who live within 50 miles of our office will work a hybrid schedule.`, { locations: ['Columbus, Ohio'] })).decision, 'exclude');
  });
  test('a sales territory is left out even when its label says Remote', async () => {
    const result = await read(`${pharmd}Drive sales in assigned territory to maximize approved business objectives.\nMust reside within a workable distance of all business locations in the assigned territory.`, { locations: ['United States - Texas - Remote'] });
    assert.equal(result.decision, 'exclude');
  });
  test('a tobacco policy that names 21 states is not a rule about where you live', async () => {
    const { remote } = await read(`${pharmd}Candidates in such states who use tobacco/nicotine will not be considered for employment. These states include: Alabama, Alaska, Arizona, Texas, Utah, Vermont, and Washington State.`, { locations: ['United States Work at Home'] });
    assert.deepEqual([remote.scope, remote.excludedStates], ['nationwide', []]);
  });
  test('an office rule that depends on where you live becomes a flag', async () => {
    const { decision, remote } = await read(`${pharmd}Candidates will be required to adhere to in-office policies but may have the flexibility to work remotely if their location falls outside of in-office location requirements.\nYou'll enjoy the flexibility to work remotely* from anywhere within the U.S.`, { locations: ['Dublin, Ohio'] });
    assert.deepEqual([decision, remote.scope], ['publish', 'nationwide']);
    assert.match(remote.officeIfNearby!, /in-office/);
  });
});

describe('facts as employers print them', () => {
  const pharmd = '# Requirements\n- PharmD required\n';
  test('pay on a line of its own, and pay written as "22 - 37 USD / hourly"', async () => {
    assert.equal((await read(`${pharmd}# Pay Range\nThe typical pay range for this role is:\n$105,000.00 - $176,000.00`)).pay?.max, 176000);
    const hourly = (await read(`${pharmd}We anticipate offering an hourly rate of 22 - 37 USD / hourly, depending on relevant factors.`)).pay!;
    assert.deepEqual([hourly.min, hourly.max, hourly.unit], [22, 37, 'hour']);
  });
  test('the pharmacists’ rate is used when nurses and pharmacists are paid differently', async () => {
    const pay = (await read('# Licenses\n- RN or RPh license required\nPay: $34-$37 per hour for RNs\n$50-$52 per hour for RPHs\nThis is a fully remote position.')).pay!;
    assert.deepEqual([pay.min, pay.max, pay.unit], [50, 52, 'hour']);
  });
  test('the range for this job beats a company-wide average, and is never blended with it', async () => {
    const pay = (await read(`${pharmd}The typical offering range for this position is $150,000 to $165,000 annually.\n# Salary Range*\n$94,500 - 148,060`)).pay!;
    assert.deepEqual([pay.min, pay.max], [150000, 165000]);
  });
  test('a range on its own line after a sentence about pay, and "$119,360- to $205,896"', async () => {
    assert.equal((await read(`${pharmd}The anticipated wage for this position is\n$153,000 - $246,400`)).pay?.max, 246400);
    assert.equal((await read(`${pharmd}The salary* range for this specific position is $119,360- to $205,896.`)).pay?.max, 205896);
    assert.equal((await read(`${pharmd}We raised a new round.\n$50,000,000 - $60,000,000`)).pay, null);
  });
  test('a preferred time zone is not a required one, and all named zones are kept', async () => {
    const one = (await read(`${pharmd}This is a fully remote position, with preference given to candidates located in the Central or Eastern time zones. During the first six months, the selected candidate must be available for work hours that overlap with the team’s 8:00 AM–4:30 PM Pacific schedule.`)).hours;
    assert.deepEqual(one.map(({ zones, preferred, atFirst }) => [zones, preferred, atFirst]), [[['Pacific'], false, true], [['Central', 'Eastern'], true, false]]);
    assert.equal((await read(`${pharmd}This is a fully remote position, with preference given to candidates located in the Central or Eastern time zones.`)).remote.residency, null);
    assert.match((await read(`${pharmd}This is a remote position. Candidates must reside in the Eastern time zone.`)).remote.residency!, /Eastern/);
    const zones = async (sentence: string) => (await read(`${pharmd}${sentence}`)).hours.map(({ zones: names, preferred }) => [names, preferred]);
    assert.deepEqual(await zones('Work Style: Remote, with preference for candidates in an Eastern time zone'), [[['Eastern'], true]]);
    assert.deepEqual(await zones('Performed US-remote with a strong preference for EST.'), [[['Eastern'], true]]);
    assert.deepEqual(await zones('This role is a remote role, ideally within GMT or PST time zones'), [[['GMT', 'Pacific'], true]]);
    assert.deepEqual(await zones('We are hiring for the 10:30 am - 7:00 pm CST shift.'), [[['Central'], false]]);
    assert.deepEqual(await zones('Work Hours are in the Central Standard Time Zone and must be willing to work in that Time Zone.'), [[['Central'], false]]);
    assert.deepEqual(await zones('The schedule is Monday–Friday, 9:00 AM–6:00 PM in your local time zone.'), [[[], false]]);
    assert.deepEqual(await zones('You will work with the central pharmacy team.'), []);
  });
  test('travel wording shows how much, not only the word', async () => {
    const travel = async (sentence: string) => (await read(`${pharmd}This is a remote position.\n${sentence}`)).travel!;
    assert.match((await travel("Travel: While this is a remote position, occasional travel to Humana's offices for training or meetings may be required.")).text, /^occasional travel/);
    assert.equal((await travel('Ability to travel domestically and internationally as business needs require, approximately 10%.')).maxPercent, 10);
  });
  test('"Travel: No" and "Travel: Yes, 25 % of the Time"', async () => {
    assert.equal((await read(`${pharmd}Travel: No`)).travel?.maxPercent, 0);
    assert.equal((await read(`${pharmd}Travel: Yes, 25 % of the Time`)).travel?.maxPercent, 25);
  });
  test('the end date Workday gives is the first closed day', () => {
    const context = { today: '2026-12-27', timeZone: 'America/New_York' } as ConnectorContext;
    const detail = readWorkdayDetail(context, 200, JSON.stringify({ jobPostingInfo: { title: 'x', jobReqId: '1', startDate: '2026-12-21', endDate: '2027-01-01' } }), 'https://x.example.org/');
    assert.equal(detail.closesOn, '2026-12-31');
  });
});

// Found on December 27, 2026 by reading every card on the live list next to its posting.
describe('facts that were wrong or missing on live cards', () => {
  const pharmacist = { title: 'Clinical Pharmacist, Part D Interventions' };
  test('"You should get in touch if" is a list of qualifications', async () => {
    const card = await read('You should get in touch if:\n- You have a PharmD from an ACPE-accredited program and an active, unrestricted pharmacist license in good standing in New Jersey and/or Georgia.\n- You’re willing to obtain additional state licenses as needed.', pharmacist);
    assert.deepEqual([card.degree.status, card.license.status, card.license.states, card.license.timing], ['Required', 'Required', ['GA', 'NJ'], 'at hire']);
    assert.notEqual((await read('If you have a PharmD, you can also apply for our fellowship.', pharmacist)).degree.status, 'Required');
  });
  test('a mention without a strength is not shown as "not named"', async () => {
    const card = await read('# What you will love\n- A PharmD opens many doors here.', pharmacist);
    assert.deepEqual([card.degree.status, card.degree.unclear], ['Unspecified', true]);
    assert.equal((await read('# What you will love\n- Good medicine opens many doors here.', pharmacist)).degree.unclear, undefined);
  });
  test('a credential line under a licensure heading', async () => {
    const director = { title: 'Senior Director Infusion Pharmacy Operations' };
    const card = await read('# Licensure / Certification / Registration\nRequired Credential(s):\n- Pharmacist obtained prior to hire date or job transfer date. Active and unrestricted license required.\n# Education\n- Master’s degree or Doctorate of Pharmacy preferred.', director);
    assert.deepEqual([card.license.status, card.degree.status, card.views.includes('pharmacist')], ['Required', 'Preferred', true]);
    assert.equal((await read('# Licensure / Certification / Registration\n- Pharmacy Technician obtained within 90 days of hire.', director)).license.status, 'Not stated');
    // On its own, "pharmacy license" can be the store's. Under this heading it is the applicant's.
    assert.equal((await read('# LICENSES and CERTIFICATIONS\n- Pharmacy license', { title: 'Senior Pharmacist' })).license.status, 'Required');
    assert.equal((await read('# Required\n- Pharmacy license', { title: 'Senior Pharmacist (Hybrid/Remote)' })).license.status, 'Required');
    assert.notEqual((await read('# About us\n- Our pharmacy license covers 50 states.', director)).license.status, 'Required');
  });
  test('a list of states in a sentence that only says license', async () => {
    const { license } = await read('# Qualifications\n- Active pharmacy license(s) in state of residence as well as state of original licensure.\n- Must hold at least one active license in the following states - IL, IN, WI, NE, SD, ND, IA, MI, MO, or MT.', { title: 'PRN Pharmacist, Remote' });
    assert.deepEqual([license.status, license.scope, license.states.length, license.alsoResidence], ['Required', 'listed states', 10, true]);
  });
  test('"must reside and be licensed in California" sets the home state too', async () => {
    const { remote } = await read('# Candidates must reside and be licensed in California\n# Required\n- Active Pharmacist license in good standing in the state of California', { title: 'Clinical Pharmacist Telepharmacy' });
    assert.deepEqual([remote.scope, remote.scopeBasis, remote.states], ['listed states', 'text', ['CA']]);
    const other = await read('# Required\n- Active Pharmacist license in good standing in the state of California', { title: 'Clinical Pharmacist Telepharmacy' });
    assert.equal(other.remote.scope, 'not stated');
  });
  test('offices listed next to "remote (US)" do not limit where you live', async () => {
    const degree = '# Requirements\n- Advanced graduate degree (PharmD, PhD, MD)\n';
    const { remote, hours } = await read(`${degree}- Location: Indianapolis, IN; San Diego, CA; Boston/Cambridge, MA; or remote (US) with quarterly travel to Indianapolis.\n- Ability to work well across cultures and time zones.`, { locations: ['US Remote', 'Indianapolis, Indiana'] });
    assert.deepEqual([remote.scope, remote.states, hours], ['nationwide', [], []]);
    const near = await read(`${degree}Location: Remote (US-based). Candidates located in New York, New Jersey, Pennsylvania, or Delaware are preferred.`);
    assert.equal(near.remote.scope, 'nationwide');
    assert.match(near.remote.residency!, /New York/);
    assert.deepEqual((await read(`${degree}Remote within the United States. You must reside in Texas.`)).remote.states, ['TX']);
  });
  test('the country in "US Advertising" is not where you can live', async () => {
    const degree = '# Requirements\n- PharmD preferred';
    const place = { locations: ['Mettawa, IL'], workTypeLabel: 'Remote' };
    assert.equal((await read(degree, { ...place, title: 'Senior Manager, Regulatory Affairs US Advertising and Promotion - Immunology - Remote' })).remote.scope, 'not stated');
    for (const title of ['Senior Manager, Regulatory Affairs - Remote US', 'Senior Manager, Regulatory Affairs (US Remote)', 'Senior Manager - Remote, United States', 'Senior Manager (Remote - Nationwide)']) assert.equal((await read(degree, { ...place, title })).remote.scope, 'nationwide', title);
  });
  test('an office rule for people near Washington, D.C.', async () => {
    const { remote, decision } = await read('# Requirements\n- PharmD preferred\n# Location\nYou’ll enjoy the flexibility to work remotely from anywhere within the U.S.\nFor all hires in the Minneapolis or Washington, D.C. area, you will be required to work in the office a minimum of four days per week.');
    assert.equal(decision, 'publish');
    assert.match(remote.officeIfNearby!, /^For all hires in the Minneapolis or Washington, D\.C\. area/);
    assert.notEqual((await read('# Requirements\n- PharmD preferred\nYou will work in the office a minimum of four days per week.')).decision, 'publish');
  });
  test('travel support is a benefit, and a stray dot does not hide the pay', async () => {
    const card = await read('# Requirements\n- PharmD preferred\n# Benefits\n- Travel support for safe healthcare services\n# Pay\nThe potential base pay range for this role is $99,000. - $115,000. The actual salary offered may vary.');
    assert.deepEqual([card.travel, card.pay?.min, card.pay?.max], [null, 99000, 115000]);
  });
  test('the last day to apply, as employers write it', async () => {
    const on = async (line: string) => (await read(`# Requirements\n- PharmD preferred\n${line}`)).deadline;
    const days: [string, string, boolean][] = [
      ['We anticipate the application window for this opening will close on: 12/31/2026', '2026-12-31', true],
      ['Application window anticipated to close: 1/12/27 *if interested in opportunity, please submit application as soon as possible', '2027-01-12', true],
      ['Application Deadline: 01-18-2027', '2027-01-18', false],
      ['# Application Deadline 12/31/2026', '2026-12-31', false],
      ['Anticipated Job Posting End Date: 1/2/2027', '2027-01-02', true],
      ['Amgen anticipates accepting applications until 1/8/2027; however, we may continue accepting applications beyond this date.', '2027-01-08', true],
      ['Applications for this position will be accepted until January 15, 2027.', '2027-01-15', false],
      ['APPLICATION DEADLINE: Monday, January 11, 2027', '2027-01-11', false],
      ['- Advert closes: 2027-01-03', '2027-01-03', false],
    ];
    for (const [line, day, estimated] of days) assert.deepEqual(await on(line), { on: day, estimated }, line);
    for (const line of ['Deadline for internal applications: 12/25/2026', 'Fellowship end date: August 11, 2028', 'This is a fixed-term project role through February 1, 2029.', 'Incumbents in role as of 12/1/2022 have until 12/31/2026 to obtain the certification.', 'Hiring incentive for candidates hired through December 31, 2026.']) assert.equal(await on(line), null, line);
  });
  test('the excerpt about travel shows the share that counts', async () => {
    const { travel } = await read('# Requirements\n- PharmD preferred\n- Demonstrates flexibility in schedule and willingness to travel frequently (at least 30% and as high as 50% during busy periods).');
    assert.equal(travel?.maxPercent, 50);
    assert.match(travel!.text, /50%/);
  });
});

describe('short excerpts', () => {
  test('a number is not left hanging at the end', () => {
    const years = /\b\d{1,2}[-\d+]*\s+years\b/;
    assert.equal(clip('7-10+ years in biotech/pharmaceutical industry; 5-7+ years in regulatory labeling with several global filings behind you', years).text, '7-10+ years in biotech/pharmaceutical industry');
    assert.match(clip('You can expect to be on the road for customer visits, with overnight travel of up to 25% of the time in most months of the year', /travel/, /\d+\s?%/).text, /25%/);
  });
  const samples = [
    'You will enjoy the flexibility to work remotely * from anywhere within the U.S. as you take on some tough challenges with a team that cares.',
    'Bachelor’s degree from an American Council on Pharmaceutical Education (ACPE) accredited college or university in the United States (PharmD preferred)',
  ];
  test('never longer than the limit, always word for word, and they keep the words that matter', () => {
    const [remote, degree] = [clip(samples[0]!, /work remotely/, /anywhere within the U\.S\./), clip(samples[1]!, /PharmD/, /preferred/)];
    for (const [part, whole] of [[remote, samples[0]!], [degree, samples[1]!]] as const) {
      assert.ok(whole.includes(part.text));
      assert.ok(part.text.split(/\s+/).length <= EXCERPT_WORDS);
    }
    assert.match(remote.text, /work remotely \* from anywhere within the U\.S\./);
    assert.match(degree.text, /PharmD preferred/);
  });
});

describe('UnitedHealth Group pages', () => {
  const source = sourcesOf(loadRegistry()).find((item) => item.id === 'uhg-careers')!;
  const url = 'https://careers.unitedhealthgroup.com/job/irvine/outpatient-clinical-pharmacist-remote/34088/104317239376';
  const page = (parts: { apply?: string; body?: string; heading?: string } = {}) =>
    `<html><body><h1>${parts.heading ?? 'Outpatient Clinical Pharmacist - Remote'}</h1><p>Irvine, California</p><h2>Outpatient Clinical Pharmacist - Remote</h2><div>Requisition number: 2403632</div><div>Primary location: Irvine, California</div><div>Date posted: 12/07/2026</div><div>Travel: No</div><h3>Share this job</h3><ul><li><a>X (opens in new window)</a></li><li>Email</li></ul>${parts.body ?? '<p><strong>Required Qualifications:</strong></p><ul><li>Active, unrestricted California State Pharmacy License</li></ul>'}<div><a href="${parts.apply ?? 'https://uhg.taleo.net/careersection/10000/jobapply.ftl?job=2403632'}">Apply</a></div><h2>Benefits</h2><p>Senior Pharmacy Technician</p></body></html>`;
  const context = (text: string): ConnectorContext => ({
    source, today: '2026-12-27', timeZone: 'America/New_York', windowDays: 30,
    http: { requestCount: 0, request: async (requested) => ({ requestedUrl: requested, finalUrl: requested, status: 200, contentType: 'text/html', text }) },
  });
  const posting: PostingIdentity = { requisitionId: '2403632', title: 'Outpatient Clinical Pharmacist - Remote', url, listingKey: url };

  test('reads the job from what the page shows when the search-engine data is missing', () => {
    const detail = readJobPage(context(page()), page(), url, null);
    assert.deepEqual([detail.requisitionId, detail.title, detail.posted.on, detail.locations], ['2403632', posting.title, '2026-12-07', ['Irvine, California']]);
    assert.match(detail.descriptionHtml, /Travel: No.*California State Pharmacy License/s);
    assert.doesNotMatch(detail.descriptionHtml, /Technician|opens in new window/);
  });
  test('a page without a job is unread, not closed', () => {
    assert.throws(() => readJobPage(context('<h1>Careers</h1>'), '<h1>Careers</h1>', url, null), (error: Error) => error.name === 'HttpError');
    assert.throws(() => readJobPage(context(''), '<p>This job is no longer available.</p>', url, null), (error: Error) => error.name === 'PostingGone');
  });
  test('open only when the page links to the application form for the same requisition', async () => {
    assert.equal((await checkLink(context(page()), sitemap, posting)).state, 'open');
    assert.equal((await checkLink(context(page({ apply: 'https://uhg.taleo.net/careersection/10000/jobapply.ftl?job=9999999' })), sitemap, posting)).state, 'retry');
    assert.equal((await checkLink(context(page({ heading: 'Search jobs' })), sitemap, posting)).state, 'retry');
  });
});

describe('where you can live', () => {
  const pharmd = '# Requirements\n- PharmD required\n';
  test('every state on a location label is read, also codes that look like words', async () => {
    const { remote } = await read(pharmd, { locations: ['Remote-FL', 'Remote-MO', 'Remote-PA', 'USA-OR-Remote', 'Remote, IN', 'Work at Home - Ohio'] });
    assert.deepEqual([remote.scope, remote.scopeBasis, remote.states], ['listed states', 'label', ['FL', 'IN', 'MO', 'OH', 'OR', 'PA']]);
  });
  test('a shouted OR is not Oregon', async () => {
    assert.deepEqual((await read(`${pharmd}This is a remote position. You must reside in Arizona, Florida, Ohio, OR Texas.`)).remote.states, ['AZ', 'FL', 'OH', 'TX']);
    assert.deepEqual((await read(`${pharmd}This is a remote position. You must reside in WA, OR, or CA.`)).remote.states, ['CA', 'OR', 'WA']);
  });
  test('a preferred state is not a required one', async () => {
    const { remote } = await read(`${pharmd}Work Location: Remote, with preference for candidates residing in Florida.`, { locations: ['Remote Nationwide'] });
    assert.deepEqual([remote.scope, remote.states], ['nationwide', []]);
    assert.match(remote.residency!, /preference/);
  });
  test('"not within commuting distance will not be considered" means near a listed office, and the card says so', async () => {
    const text = `${pharmd}Virtual: This role enables associates to work virtually full-time.\nPlease note that per our policy on hybrid/virtual work, candidates not within a reasonable commuting distance from the posting location(s) will not be considered for employment.`;
    const { decision, remote } = await read(text, { locations: ['IN-INDIANAPOLIS, 220 VIRGINIA AVE', 'Georgia - Atlanta', 'PR-SAN JUAN, 654 MAIN AVE'] });
    assert.deepEqual([decision, remote.scope, remote.states], ['publish', 'near an office', ['GA', 'IN', 'PR']]);
    assert.match(remote.residency!, /commuting distance/);
  });
  test('"US-Nationwide-FIELD" covers the country, and "the U.S. or Puerto Rico" is not only Puerto Rico', async () => {
    assert.equal((await read(`${pharmd}This is a remote position.`, { locations: ['US-Nationwide-FIELD'] })).remote.scope, 'nationwide');
    assert.notDeepEqual((await read(`${pharmd}This is a remote position. Candidates must reside in the United States or Puerto Rico.`)).remote.states, ['PR']);
  });
});

describe('mostly remote, visits and heavy travel', () => {
  const pharmd = '# Requirements\n- PharmD required\n';
  test('"primarily remote" with on-site meetings goes to a person', async () => {
    const result = await read(`${pharmd}# Location\nThis role is primarily remote, with expectations to be on-site for training, quarterly meetings, and from time to time.`, { locations: ['Reading, PA', 'Remote, Pennsylvania'] });
    assert.deepEqual([result.decision, result.reasons], ['review', ['The posting says the job is mostly remote, not fully remote']]);
    assert.match(result.evidence.remote[0]!.text, /primarily remote/);
  });
  test('a fully remote job with required on-site training is shown with a flag', async () => {
    const result = await read(`${pharmd}Virtual: This role enables associates to work virtually full-time, with the exception of required in-person training sessions.`, { locations: ['United States'] });
    assert.equal(result.decision, 'publish');
    assert.match(result.remote.onsiteAtTimes!, /in-person training/);
    // Company policy about other jobs, interviews and duties are not visits.
    for (const text of ['Unless specified as primarily virtual, associates are required to work at a company location once per week.', 'Final interviews are held in person after meetings with the team.', '# Responsibilities\n- Deliver onsite training to customers']) {
      const other = await read(`${pharmd}This is a fully remote position.\n${text}`);
      assert.deepEqual([other.decision, other.remote.onsiteAtTimes], ['publish', null], text);
    }
  });
  test('heavy travel is a flag when the text says remote, and a question when only a label does', async () => {
    const travel = '- Willingness to travel up to 50–75%';
    const stated = await read(`${pharmd}${travel}\nLocation: This role is a remote role`, { locations: ['Remote, Colorado', 'Remote, NV', 'Remote, WY', 'Remote, WA', 'Remote, OR'] });
    assert.deepEqual([stated.decision, stated.travel?.maxPercent, stated.remote.states.length], ['publish', 75, 5]);
    assert.match(stated.evidence.remote[0]!.text, /This role is a remote role/);
    assert.equal((await read(`${pharmd}${travel}`, { locations: ['Remote, Colorado'] })).decision, 'review');
    assert.equal((await read(`${pharmd}- Travel up to 90%\nThis is a remote position.`)).decision, 'review');
  });
});

describe('whose qualification is it', () => {
  test('"advanced degree required, PharmD (preferred) or PhD" accepts a PharmD and prefers it', async () => {
    const { degree } = await read('# What you bring\n- Advanced degree required, PharmD (preferred) or PhD. OR, MBA or MPH\nThis is a fully remote position.');
    assert.deepEqual([degree.status, degree.alsoPreferred], ['Accepted', true]);
    assert.equal((await read('# What you bring\n- Bachelor’s degree required, PharmD preferred\nThis is a fully remote position.')).degree.status, 'Preferred');
  });
  test('a PharmD accepted by one unit of the company goes to a person', async () => {
    const result = await read('# Education/Experience\n- Bachelor’s degree in business required.\n- For Acme Specialty Pharmacy, substitution of a PharmD coupled with 9 years of experience is acceptable.\nThis is a fully remote position.');
    assert.deepEqual([result.decision, result.reasons], ['review', ['A PharmD is named for one part of the company only']]);
    const perDegree = await read('# Education\n- For PharmD, 2 years of experience; for PhD, 4 years of experience.\nThis is a fully remote position.');
    assert.deepEqual([perDegree.decision, perDegree.degree.status], ['publish', 'Accepted']);
    assert.equal((await read('# Education\n- Master’s degree required. Substitution of a PharmD is acceptable.\nThis is a fully remote position.')).degree.status, 'Accepted');
  });
  test('pharmacy as one of many college majors is not a PharmD qualification', async () => {
    const remote = 'This is a fully remote position.';
    assert.equal((await read(`# Qualifications\n- Bachelor’s degree in business, healthcare, pharmacy, finance, analytics, or a related field.\n${remote}`)).decision, 'exclude');
    assert.equal((await read(`# Qualifications\n- Bachelor’s degree in Pharmacy required.\n${remote}`)).decision, 'review');
    assert.equal((await read(`# Qualifications\n- Advanced degree in nursing, public health, pharmacy, or life sciences.\n${remote}`)).decision, 'review');
  });
});

// A second app built from the same request read some sentences better than this one. These are written after its test cases.
describe('wording a second app read better', () => {
  const lead = { title: 'Clinical strategy lead', locations: [] as string[] };
  const page = (...lines: string[]) => blocksToText(htmlToBlocks(lines.map((line) => `<p>${line}</p>`).join('')));
  const judge = (lines: string[], extra: Partial<PostingText> = {}) => read(page(...lines), { ...lead, employmentLabel: null, ...extra });

  test('limited, temporary or possible remote work is not a remote job', async () => {
    for (const line of [
      'Remote work is limited to one day per week.', 'You may work from home occasionally.', 'Must spend two days each week at headquarters.', 'All team members are expected on campus weekly.',
      'Work on site at our facility every month.', 'This position is field\u2011based.', 'Travel throughout the assigned region.', 'Everyone must comply with our in-office expectations.', 'You will work in our call center.',
      'Temporarily remote.', 'This job is remote until March.', 'Remote for the first six months.',
    ]) assert.notEqual((await judge(['PharmD required.', 'Remote position.', line])).decision, 'publish', line);
    assert.equal((await judge(['PharmD required.', 'Remote work may be considered.'], { workTypeLabel: 'Remote' })).decision, 'review');
    assert.equal((await judge(['PharmD required.', 'Employees working remotely must follow our telecommuter policy.'])).decision, 'review');
  });
  test('sentences that only sound like a limit leave a remote job alone', async () => {
    for (const line of [
      'If you will be working at home occasionally or permanently, the internet connection must be fast.', 'You will work from home and occasionally travel to meetings.', 'Fully remote, 40 hours, four days per week.',
      'Works in an office environment and uses a computer.', 'Work from your home office daily.', 'Lead weekly on-site meetings with clients.', 'Training is remote for the first two weeks.',
      'You will work at home 5 days per week.', 'Supports clients that work in an office.', 'We meet at our campus each quarter.', 'You may work from home or from any of our offices.', 'Associates who work remotely follow our data security policy.',
    ]) assert.equal((await judge(['PharmD required.', 'This is a fully remote position.', line])).decision, 'publish', line);
  });
  test('a rule only for people who live near an office is a warning, not a reason to leave the job out', async () => {
    const { decision, remote } = await judge(['PharmD required.', 'Remote nationwide.', 'You may work remotely if your location is outside the regional limits.']);
    assert.deepEqual([decision, remote.officeIfNearby], ['publish', 'You may work remotely if your location is outside the regional limits.']);
  });
  test('where: the mainland, and a country named only next to "remote"', async () => {
    assert.deepEqual((await judge(['PharmD required.', 'Fully remote. May live anywhere in the contiguous United States.'])).remote.excludedStates, ['AK', 'HI']);
    assert.equal((await judge(['A PharmD is required.', 'Remote in United States.'], { countries: [] })).decision, 'publish');
  });
  test('a home state and a license state in one sentence stay apart', async () => {
    for (const line of ['Candidates must reside in Ohio and hold an active pharmacist license in Kentucky.', 'You must have an active Kentucky pharmacist license and reside in Ohio.']) {
      const { license, remote } = await judge(['Fully remote.', line]);
      assert.deepEqual([license.states, remote.states], [['KY'], ['OH']], line);
    }
    const both = await judge(['Fully remote.', 'Must reside and be licensed as a pharmacist in Ohio.']);
    assert.deepEqual([both.license.states, both.remote.states], [['OH'], ['OH']]);
  });
  test('licenses: one now and one later, either one, and none at all', async () => {
    const later = (await judge(['Fully remote.', 'Must be licensed as a pharmacist in Ohio and obtain Kentucky licensure within 60 days of hire.'])).license;
    assert.deepEqual([later.states, later.timing, later.anotherLater], [['KY', 'OH'], 'at hire', true]);
    const either = await judge(['Fully remote.', 'PharmD or RPh license']);
    assert.deepEqual([either.degree.status, either.license.status, either.views], ['Accepted', 'Accepted', ['eligible']]);
    const none = await judge(['Fully remote.', 'Doctor of Pharmacy required. No pharmacist license required.']);
    assert.deepEqual([none.degree.status, none.license.status, none.views], ['Required', 'Not required', ['hidden']]);
    assert.deepEqual((await judge(['Fully remote.', 'Licensed as a pharmacist in the state of Ohio.'])).license.states, ['OH']);
  });
  test('who the employer is looking for', async () => {
    assert.deepEqual((await judge(['Required qualifications', 'You must be a pharmacist.', 'Fully remote.'])).views, ['pharmacist']);
    assert.deepEqual((await judge(['We are hiring experienced clinical pharmacists.', 'Fully remote.'])).views, ['pharmacist']);
    for (const line of ['We are seeking a coordinator to support our pharmacists.', 'Your work must be reviewed by a pharmacist.', 'Experience working with a licensed pharmacist is required.']) assert.deepEqual((await judge(['Fully remote.', line])).views, [], line);
    for (const title of ['Pharmacist Assistant', 'Pharmacy Aide']) assert.equal((await judge(['PharmD preferred.', 'Fully remote.'], { title })).decision, 'exclude', title);
    assert.equal((await judge(['PharmD preferred.', 'Fully remote.'], { title: 'Pharmacy Assistant Director' })).decision, 'publish');
  });
  test('a list of degrees on its own line, and a PharmD that is valued', async () => {
    assert.equal((await judge(['Fully remote.', 'MD, PharmD or PhD'])).degree.status, 'Accepted');
    assert.equal((await judge(['Fully remote.', 'A Doctor of Pharmacy is highly valued but not essential.'])).degree.status, 'Preferred');
    assert.equal((await judge(['Fully remote.', 'PharmD applicants are welcome.'])).degree.status, 'Accepted');
  });
  test('one rate of pay, but not a bonus', async () => {
    assert.deepEqual((({ min, max, unit }) => [min, max, unit])((await judge(['PharmD required.', 'Fully remote.', 'We pay $62.50 per hour.'])).pay!), [62.5, 62.5, 'hour']);
    for (const line of ['Get a $500 sign-on bonus.', 'Night differential of $8 per hour.', 'All colleagues earn at least $18 per hour.']) assert.equal((await judge(['PharmD required.', 'Fully remote.', line])).pay, null, line);
  });
});
