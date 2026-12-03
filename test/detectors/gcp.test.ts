import { describe, expect, it } from 'vitest';
import { gcpDetector, isProjectId, projectNameFromTitle } from '../../src/detectors/gcp';
import { emptyContext, loadFixture } from '../helpers';

describe('GCP helpers', () => {
  it('validates project IDs', () => {
    expect(isProjectId('acme-prod-381207')).toBe(true);
    expect(isProjectId('example.com:legacy-proj')).toBe(true);
    expect(isProjectId('Acme-Prod')).toBe(false);
    expect(isProjectId('short')).toBe(false);
    expect(isProjectId('1starts-with-digit')).toBe(false);
    expect(isProjectId('ends-with-dash-')).toBe(false);
    expect(isProjectId(null)).toBe(false);
  });

  it('reads the project name from three-part page titles only', () => {
    expect(projectNameFromTitle('VM instances – Compute Engine – Acme Production – Google Cloud console')).toBe('Acme Production');
    expect(projectNameFromTitle('Reports – Billing – Google Cloud console')).toBeUndefined();
    expect(projectNameFromTitle('Welcome – Google Cloud console')).toBeUndefined();
    expect(projectNameFromTitle('Something else entirely')).toBeUndefined();
  });
});

describe('gcpDetector', () => {
  it('matches the console host only', () => {
    expect(gcpDetector.matchesHost('console.cloud.google.com')).toBe(true);
    expect(gcpDetector.matchesHost('cloud.google.com')).toBe(false);
  });

  it('reads project ID, name, organization and user', () => {
    const id = gcpDetector.detect(loadFixture('gcp/project-dashboard.html'));
    expect(id).toMatchObject({
      cloud: 'gcp',
      accountId: 'acme-prod-381207',
      accountName: 'Acme Production',
      directory: '889900112233',
      user: 'jane@example.com',
    });
    expect(id?.sources).toEqual(['gcp:url', 'gcp:project-switcher', 'gcp:account-chip']);
  });

  it('uses the project switcher when the URL has no project', () => {
    const id = gcpDetector.detect(loadFixture('gcp/no-project-param.html'));
    expect(id).toMatchObject({ accountName: 'acme-sandbox' });
    expect(id?.accountId).toBeUndefined();
  });

  it('returns null when no project is selected', () => {
    expect(gcpDetector.detect(loadFixture('gcp/select-a-project.html'))).toBeNull();
  });

  it('still detects the project from the URL after a redesign', () => {
    const id = gcpDetector.detect(loadFixture('gcp/redesigned.html'));
    expect(id).toMatchObject({ accountId: 'acme-staging-55' });
    expect(id?.accountName).toBeUndefined();
  });

  it('reads /projects/<id>/ paths', () => {
    const id = gcpDetector.detect(emptyContext('https://console.cloud.google.com/iam-admin/serviceaccounts/details/1?project=&x=/projects/acme-dev-1234/'));
    expect(id).toBeNull(); // only the path counts, not other query params
    const fromPath = gcpDetector.detect(emptyContext('https://console.cloud.google.com/projects/acme-dev-1234/settings'));
    expect(fromPath?.accountId).toBe('acme-dev-1234');
  });

  it('ignores malformed project parameters', () => {
    expect(gcpDetector.detect(emptyContext('https://console.cloud.google.com/home?project=%3Cscript%3E'))).toBeNull();
  });
});
