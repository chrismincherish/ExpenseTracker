import { parseEntry } from '../js/parser.js';
import { DEFAULT_CATEGORIES } from '../js/db.js';
import { parseAmountToCents, formatMoney, formatDate, todayISO } from '../js/util.js';
const categories = DEFAULT_CATEGORIES.map(([k,n,ex,kw],i)=>({id:`cat_${k}`,name:n,keywords:kw,sortOrder:i}));
const accounts = [
 {id:'acc_cash',name:'Cash',aliases:['cash'],isDefault:true,archived:false},
 {id:'acc_dbs',name:'DBS',aliases:['dbs'],archived:false},
 {id:'acc_ocbc',name:'OCBC 365',aliases:['ocbc'],archived:false},
 {id:'acc_citi',name:'Citibank Miles',aliases:['citi','citibank','citibank miles'],archived:false},
 {id:'acc_uob',name:'UOB One',aliases:['uob','uob one'],archived:false},
 {id:'acc_posb',name:'POSB Everyday',aliases:['posb','everyday','posb everyday'],archived:false},
 {id:'acc_paylah',name:'Paylah!',aliases:['paylah','lah','paylah!'],archived:false},
 {id:'acc_paynow',name:'PayNow',aliases:['paynow'],archived:false},
];
const today='2026-11-27'; // Friday
const ctx={accounts,categories,today};
const cases = [
 ['Lunch 6.50 DBS', {amountCents:650, description:'Lunch', categoryId:'cat_food', pay:'acc_dbs:650', date:today}],
 ['Grab 14.20 yesterday', {amountCents:1420, categoryId:'cat_transport', pay:'acc_cash:1420', date:'2026-11-26', description:'Grab'}],
 ['Dinner DBS 25 Cash 15', {amountCents:4000, pay:'acc_dbs:2500,acc_cash:1500', description:'Dinner'}],
 ['Dinner 40 DBS 25 Cash', {amountCents:4000, pay:'acc_dbs:2500,acc_cash:1500'}],
 ['Fairprice 52.30 12/11', {amountCents:5230, categoryId:'cat_groceries', date:'2026-11-12'}],
 ['Book 18 #education', {categoryId:'cat_education', amountCents:1800, description:'Book'}],
 ['2 coffees 9.40', {amountCents:940, description:'2 coffees', categoryId:'cat_food'}],
 ['kopi 1.4', {amountCents:140, categoryId:'cat_food', description:'Kopi'}],
 ['Taxi DBS 12', {amountCents:1200, pay:'acc_dbs:1200', categoryId:'cat_transport'}],
 ['Lunch 6.50 via ocbc', {pay:'acc_ocbc:650', description:'Lunch'}],
 ['Lunch 6.50 OCBC 365', {pay:'acc_ocbc:650', description:'Lunch'}],
 ['Movie $15 mon', {amountCents:1500, date:'2026-11-23', categoryId:'cat_entertainment'}],
 ['tithe 200 1 nov', {amountCents:20000, date:'2026-11-01', categoryId:'cat_giving'}],
 ['Hotel 1,250.00 15 dec', {amountCents:125000, date:'2025-12-15'}],
 ['Lunch', {ok:false}],
 ['Lunch 0', {ok:false}],
 ['Dinner 20 DBS 25 Cash', {ok:false}],
 ['Lunch 6.50 HSBC', {unknownAccount:'HSBC', description:'Lunch HSBC'}],
 ['12.50', {ok:true, description:'Others'}],
 ['Grabfood 23.10', {categoryId:'cat_food'}],
  ['Netflix 18.98', {categoryId:'cat_subscriptions'}],
  ['ChatGPT 30 citi', {categoryId:'cat_subscriptions', pay:'acc_citi:3000'}],
  ['Badminton court 12 paylah!', {categoryId:'cat_sports', pay:'acc_paylah:1200'}],
  ['AIA premium 250 uob one', {categoryId:'cat_insurance', pay:'acc_uob:25000'}],
  ['Vet 80 lah', {categoryId:'cat_pets', pay:'acc_paylah:8000'}],
  ['Allowance for mum 300 paynow', {categoryId:'cat_family', pay:'acc_paynow:30000'}],
  ['Aircon servicing 90', {categoryId:'cat_bills'}],
  ['Shampoo 7.90 posb everyday', {categoryId:'cat_personal', pay:'acc_posb:790', description:'Shampoo'}],
  ['Book 25', {categoryId:'cat_education'}],
];
let fail=0;
for (const [input, exp] of cases) {
  const r = parseEntry(input, ctx);
  const got = {...r, pay: r.payments.map(p=>`${p.accountId}:${p.amountCents}`).join(',')};
  for (const [k,v] of Object.entries(exp)) {
    if (got[k] !== v) { fail++; console.log('FAIL', JSON.stringify(input), k, 'expected', v, 'got', got[k], r.error||''); }
  }
}
const amt = [['6.5',650],['6.50',650],['$6.50',650],['S$6.50',650],['.5',50],['1,200',120000],['0.1',10],['1.005',null],['abc',null],['12',1200],['19.99',1999]];
for (const [s,e] of amt) if (parseAmountToCents(s)!==e) {fail++;console.log('AMT FAIL',s,parseAmountToCents(s));}
if (formatMoney(123456)!=='$1,234.56') {fail++;console.log('fmt',formatMoney(123456));}
if (formatDate('2026-11-07')!=='07 Nov 2026') {fail++;console.log(formatDate('2026-11-07'));}
console.log('today SGT', todayISO());
console.log(fail?`${fail} failures`:'all passed');
