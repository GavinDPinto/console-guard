import { describe, expect, it } from 'vitest';
import { azureDetector, subscriptionFromUrl, tenantFromUrl } from '../../src/detectors/azure';
import { emptyContext, loadFixture } from '../helpers';

describe('Azure URL helpers', () => {
  it('finds subscription IDs in plain and encoded portal URLs', () => {
    expect(subscriptionFromUrl(new URL('https://portal.azure.com/#@x/resource/subscriptions/3F2504E0-4F89-11D3-9A0C-0305E82C3301/overview'))).toBe(
      '3f2504e0-4f89-11d3-9a0c-0305e82c3301',
    );
    expect(
      subscriptionFromUrl(new URL('https://portal.azure.com/#view/X/resourceId/%2Fsubscriptions%2F9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d%2Fx')),
    ).toBe('9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d');
    expect(subscriptionFromUrl(new URL('https://portal.azure.com/#view/X/subscriptionId/9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d'))).toBe(
      '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
    );
    expect(subscriptionFromUrl(new URL('https://portal.azure.com/#home'))).toBeUndefined();
    expect(subscriptionFromUrl(new URL('https://portal.azure.com/#view/X/%E0%A4%A'))).toBeUndefined();
  });

  it('finds the tenant in the hash or path', () => {
    expect(tenantFromUrl(new URL('https://portal.azure.com/#@Contoso.onmicrosoft.com/resource/x'))).toBe('contoso.onmicrosoft.com');
    expect(tenantFromUrl(new URL('https://portal.azure.com/fabrikam.com/#home'))).toBe('fabrikam.com');
    expect(tenantFromUrl(new URL('https://portal.azure.com/#home'))).toBeUndefined();
  });
});

describe('azureDetector', () => {
  it('matches portal hosts only', () => {
    expect(azureDetector.matchesHost('portal.azure.com')).toBe(true);
    expect(azureDetector.matchesHost('ms.portal.azure.com')).toBe(true);
    expect(azureDetector.matchesHost('portal.azure.com.evil.example')).toBe(false);
  });

  it('reads subscription, directory and user on a resource page', () => {
    const id = azureDetector.detect(loadFixture('azure/resource-overview.html'));
    expect(id).toMatchObject({
      cloud: 'azure',
      accountId: '3f2504e0-4f89-11d3-9a0c-0305e82c3301',
      accountName: 'Contoso Payments Production',
      directory: 'CONTOSO',
      directoryDomain: 'contoso.onmicrosoft.com',
      user: 'jane@contoso.com',
    });
    expect(id?.sources).toEqual(['azure:url', 'azure:avatar-menu', 'azure:essentials']);
  });

  it('reports the directory on pages without a subscription', () => {
    const id = azureDetector.detect(loadFixture('azure/home.html'));
    expect(id).toMatchObject({ directory: 'CONTOSO DEV', user: 'jane@contoso.com' });
    expect(id?.accountId).toBeUndefined();
  });

  it('decodes resource IDs embedded in the hash', () => {
    const id = azureDetector.detect(loadFixture('azure/encoded-resource-id.html'));
    expect(id).toMatchObject({ accountId: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d', directory: 'FABRIKAM' });
  });

  it('still detects from the URL after a redesign', () => {
    const id = azureDetector.detect(loadFixture('azure/redesigned.html'));
    expect(id).toMatchObject({
      accountId: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
      directoryDomain: 'fabrikam.onmicrosoft.com',
    });
    expect(id?.user).toBeUndefined();
  });

  it('returns null when only the signed-in user is known', () => {
    expect(azureDetector.detect(loadFixture('azure/signed-in-user-only.html'))).toBeNull();
    expect(azureDetector.detect(emptyContext('https://portal.azure.com/'))).toBeNull();
  });
});
