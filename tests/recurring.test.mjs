import { occurrence, dueOccurrences, firstOnOrAfter, describeSchedule, monthlyEquivalentCents } from '../js/recurring.js';
let fail = 0;
const eq = (label, got, exp) => { if (JSON.stringify(got) !== JSON.stringify(exp)) { fail++; console.log('FAIL', label, 'got', got, 'expected', exp); } };

const m31 = { frequency: 'monthly', startDate: '2026-01-31', active: true };
eq('31st clamps', [0, 1, 2, 3].map((n) => occurrence(m31, n)), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
const leap = { frequency: 'yearly', startDate: '2024-02-29', active: true };
eq('leap yearly', [0, 1, 4].map((n) => occurrence(leap, n)), ['2024-02-29', '2025-02-28', '2028-02-29']);
const wk = { frequency: 'weekly', startDate: '2026-11-02', active: true };
eq('weekly', occurrence(wk, 3), '2026-11-23');

// Catch-up: started 5 Sep, opened on 27 Nov -> Sep, Oct, Nov due; next 5 Dec
const netflix = { frequency: 'monthly', startDate: '2026-09-05', nextDate: '2026-09-05', active: true };
eq('catch up', dueOccurrences(netflix, '2026-11-27'), { dates: ['2026-09-05', '2026-10-05', '2026-11-05'], nextDate: '2026-12-05' });
// Nothing due yet
eq('not yet', dueOccurrences({ ...netflix, nextDate: '2026-12-05' }, '2026-11-27'), { dates: [], nextDate: '2026-12-05' });
// Due today counts
eq('due today', dueOccurrences({ ...netflix, nextDate: '2026-11-27', startDate: '2026-10-27' }, '2026-11-27').dates, ['2026-11-27']);
// End date stops it
const ending = { ...netflix, endDate: '2026-10-31' };
eq('end date', dueOccurrences(ending, '2026-11-27'), { dates: ['2026-09-05', '2026-10-05'], nextDate: null });
// Paused
eq('paused', dueOccurrences({ ...netflix, active: false }, '2026-11-27').dates, []);
// Edit after generation: next from day after last generated
eq('first on/after', firstOnOrAfter(m31, '2026-03-01').date, '2026-03-31');
eq('describe', [describeSchedule(netflix), describeSchedule(m31), describeSchedule(wk), describeSchedule(leap)],
  ['Monthly on the 5th', 'Monthly on the 31st (or last day)', 'Weekly on Monday', 'Yearly on 29 Feb']);
eq('monthly equiv', [monthlyEquivalentCents({ frequency: 'yearly', amountCents: 120000 }), monthlyEquivalentCents({ frequency: 'weekly', amountCents: 1000 })], [10000, 4333]);
console.log(fail ? `${fail} failures` : 'recurring: all passed');
