import {
  extractRetailProductNames, retailerForPayee, shouldHoldForRetailSync,
} from '../src/transaction/retail-hold';
import TransactionFilterer from '../src/transaction/transaction-filterer';
import TagService from '../src/transaction/tag-service';
import GivenActualData from './test-doubles/given/given-actual-data';
import * as config from '../src/config';

const cfg = { retailers: ['Target', 'Costco'], holdDays: 14 };
const today = new Date('2026-12-04T12:00:00Z');

describe('retailerForPayee', () => {
  it('matches bank descriptors and cleaned payee names at the start', () => {
    expect(retailerForPayee(['TARGET 00012345 OAKLAND CA'], cfg.retailers)).toBe('Target');
    expect(retailerForPayee(['TARGET.COM *'], cfg.retailers)).toBe('Target');
    expect(retailerForPayee(['Costco Whse #0123'], cfg.retailers)).toBe('Costco');
  });

  it('does not hold payees that merely contain the name', () => {
    expect(retailerForPayee(['Contribution Vanguard Target'], cfg.retailers)).toBeNull();
    expect(retailerForPayee(['Targetted Ads LLC'], cfg.retailers)).toBeNull();
  });
});

describe('shouldHoldForRetailSync', () => {
  it('holds a fresh, untagged retailer charge', () => {
    expect(shouldHoldForRetailSync({ date: '2026-12-01', notes: '' }, 'Target', undefined, cfg, today)).toBe(true);
  });

  it('releases it once the hold expires', () => {
    expect(shouldHoldForRetailSync({ date: '2026-11-10', notes: '' }, 'Target', undefined, cfg, today)).toBe(false);
  });

  it('releases a tagged single-item order and the children of a tagged parent', () => {
    expect(shouldHoldForRetailSync({ date: '2026-12-01', notes: 'x #Target-Order-ID 912' }, 'Target', undefined, cfg, today)).toBe(false);
    const parent = { notes: 'link #Target-Order-ID 912', payeeName: 'Target' };
    expect(shouldHoldForRetailSync({ date: '2026-12-01', notes: 'Diapers' }, 'Target', parent, cfg, today)).toBe(false);
    const handSplit = { notes: '', payeeName: 'Target' };
    expect(shouldHoldForRetailSync({ date: '2026-12-01', notes: '' }, 'Target', handSplit, cfg, today)).toBe(false);
  });

  it('ignores other payees', () => {
    expect(shouldHoldForRetailSync({ date: '2026-12-01' }, 'Safeway', undefined, cfg, today)).toBe(false);
  });
});

describe('extractRetailProductNames', () => {
  it('reads split and single product names', () => {
    expect(extractRetailProductNames('l #Target-Order-ID 9 #Target-Product-Name-Split-1 Diapers #Target-Cost-Split-1 USD 1.00 #Target-Product-Name-Split-2 Paper towels #Target-Cost-Split-2 USD 2.00'))
      .toEqual(['Diapers', 'Paper towels']);
    expect(extractRetailProductNames('l #Target-Order-ID 9 #Target-Product-Name Crayons')).toEqual(['Crayons']);
    expect(extractRetailProductNames('bank memo')).toBeNull();
  });
});

describe('TransactionFilterer retailSyncWorkflow', () => {
  const sut = new TransactionFilterer(new TagService('#actual-ai', '#actual-ai-miss'));
  afterEach(() => config.toggleFeature('retailSyncWorkflow', false));

  it('holds recent Target charges only when the feature is on', () => {
    const accounts = GivenActualData.createSampleAccounts();
    const categories = GivenActualData.createSampleCategories();
    const recent = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    const transactions = [
      GivenActualData.createTransaction('t1', -4200, 'TARGET 00012345 OAKLAND CA', '', undefined, GivenActualData.ACCOUNT_MAIN, recent),
      GivenActualData.createTransaction('t2', -1200, 'Normal Store', '', undefined, GivenActualData.ACCOUNT_MAIN, recent),
    ];
    expect(sut.filterUncategorized(transactions, accounts, categories, []).map((t) => t.id)).toEqual(['t1', 't2']);
    config.toggleFeature('retailSyncWorkflow', true);
    expect(sut.filterUncategorized(transactions, accounts, categories, []).map((t) => t.id)).toEqual(['t2']);
  });
});
