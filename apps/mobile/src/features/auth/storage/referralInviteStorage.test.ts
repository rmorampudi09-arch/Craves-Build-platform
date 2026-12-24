import {parseReferralInviteUrl} from './referralInviteStorage';

const token = `eyJ2IjoxfQ.${'a'.repeat(43)}`;

describe('parseReferralInviteUrl', () => {
  it('reads the signed invite and accepted terms from the craves.in invite page', () => {
    expect(
      parseReferralInviteUrl(`craves://r/FUMGPBK9GA68ZJMV?t=${token}&terms=craves-chef-referral-terms-v1-2026-10-12`),
    ).toEqual({attributionToken: token, termsVersion: 'craves-chef-referral-terms-v1-2026-10-12'});
  });

  it('ignores other links and unsigned invites', () => {
    expect(parseReferralInviteUrl('craves://orders/1')).toBeNull();
    expect(parseReferralInviteUrl('craves://r/FUMGPBK9GA68ZJMV?terms=v1')).toBeNull();
    expect(parseReferralInviteUrl(`craves://r/FUMGPBK9GA68ZJMV?t=${token}`)).toBeNull();
    expect(parseReferralInviteUrl(`craves://r/fumgpbk9ga68zjmv?t=${token}&terms=v1`)).toBeNull();
  });
});
