import { sweepEnabled } from './end-of-day.job';

describe('sweepEnabled', () => {
  it('en prod barre salvo =0', () => {
    expect(sweepEnabled({ stage: 'prod' })).toBe(true);
    expect(sweepEnabled({ stage: 'prod', sweep: '0' })).toBe(false);
  });
  it('en dev solo con =1', () => {
    expect(sweepEnabled({ stage: 'dev' })).toBe(false);
    expect(sweepEnabled({ stage: 'dev', sweep: '1' })).toBe(true);
    expect(sweepEnabled({})).toBe(false);
  });
});
