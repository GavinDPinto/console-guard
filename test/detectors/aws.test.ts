import { describe, expect, it } from 'vitest';
import {
  awsDetector,
  formatAccountId,
  parseAccountId,
  parseArn,
  parseMenuLabel,
  ssoPermissionSet,
} from '../../src/detectors/aws';
import { emptyContext, loadFixture } from '../helpers';

describe('AWS helpers', () => {
  it('parses account IDs with or without dashes', () => {
    expect(parseAccountId('1234-5678-9012')).toBe('123456789012');
    expect(parseAccountId('Account ID: 123456789012')).toBe('123456789012');
    expect(parseAccountId('12345678901')).toBeUndefined();
    expect(parseAccountId('1234567890123')).toBeUndefined();
    expect(parseAccountId(undefined)).toBeUndefined();
  });

  it('formats account IDs', () => {
    expect(formatAccountId('123456789012')).toBe('1234-5678-9012');
    expect(formatAccountId('not-an-id')).toBe('not-an-id');
  });

  it('extracts the permission set from IAM Identity Center role names', () => {
    expect(ssoPermissionSet('AWSReservedSSO_AdministratorAccess_0123456789abcdef')).toBe('AdministratorAccess');
    expect(ssoPermissionSet('AWSReservedSSO_Read_Only_Access_fedcba9876543210')).toBe('Read_Only_Access');
    expect(ssoPermissionSet('DeployRole')).toBeUndefined();
  });

  it('parses STS and IAM ARNs', () => {
    expect(
      parseArn('arn:aws:sts::123456789012:assumed-role/AWSReservedSSO_AdministratorAccess_0123456789abcdef/jane@example.com'),
    ).toEqual({ accountId: '123456789012', role: 'AdministratorAccess', user: 'jane@example.com', sso: true });
    expect(parseArn('arn:aws:sts::210987654321:assumed-role/DeployRole/ci')).toEqual({
      accountId: '210987654321',
      role: 'DeployRole',
      user: 'ci',
      sso: false,
    });
    expect(parseArn('arn:aws:iam::555566667777:user/admins/carol')).toEqual({ accountId: '555566667777', user: 'carol', sso: false });
    expect(parseArn('arn:aws:iam::555566667777:root')).toEqual({ accountId: '555566667777', user: 'root', sso: false });
    expect(parseArn('arn:aws-us-gov:sts::555566667777:assumed-role/Admin/x')?.accountId).toBe('555566667777');
    expect(parseArn('arn:aws:s3:::my-bucket')).toBeNull();
    expect(parseArn('')).toBeNull();
  });

  it('parses account menu labels', () => {
    expect(parseMenuLabel('AdministratorAccess/jane@example.com @ acme-prod')).toEqual({
      role: 'AdministratorAccess',
      user: 'jane@example.com',
      accountName: 'acme-prod',
    });
    expect(parseMenuLabel('bob @ 1234-5678-9012')).toEqual({ user: 'bob', accountId: '123456789012' });
    expect(parseMenuLabel('AWSReservedSSO_ReadOnly_0123456789abcdef/jane')).toEqual({ role: 'ReadOnly', user: 'jane' });
    expect(parseMenuLabel(undefined)).toEqual({});
  });
});

describe('awsDetector', () => {
  it('matches console hosts only', () => {
    expect(awsDetector.matchesHost('console.aws.amazon.com')).toBe(true);
    expect(awsDetector.matchesHost('us-east-1.console.aws.amazon.com')).toBe(true);
    expect(awsDetector.matchesHost('111122223333-x7k2pq9a.us-east-1.console.aws.amazon.com')).toBe(true);
    expect(awsDetector.matchesHost('signin.aws.amazon.com')).toBe(false);
    expect(awsDetector.matchesHost('console.aws.amazon.com.evil.example')).toBe(false);
  });

  it('reads the SSO role, alias and account ID from the navigation bar', () => {
    const fixture = loadFixture('aws/sso-role.html');
    const id = awsDetector.detect({ ...fixture, cookie: '' });
    expect(id).toMatchObject({
      cloud: 'aws',
      accountId: '123456789012',
      accountName: 'acme-prod',
      role: 'AdministratorAccess',
      user: 'jane@example.com',
    });
    expect(id?.sources).toEqual(['aws:nav-menu']);
  });

  it('agrees with the aws-userInfo cookie when both are present', () => {
    const id = awsDetector.detect(loadFixture('aws/sso-role.html'));
    expect(id?.accountId).toBe('123456789012');
    expect(id?.accountName).toBe('acme-prod');
  });

  it('reads the awsc-session-data meta tag before the navigation renders', () => {
    const id = awsDetector.detect(loadFixture('aws/session-meta.html'));
    expect(id).toMatchObject({
      accountId: '210987654321',
      accountName: 'acme-staging',
      role: 'DeployRole',
      user: 'ci-session',
    });
    expect(id?.sources).toContain('aws:session-meta');
  });

  it('supports the legacy navigation bar and IAM users', () => {
    const id = awsDetector.detect(loadFixture('aws/iam-user-legacy.html'));
    expect(id).toMatchObject({ accountId: '210987654321', accountName: 'acme-dev', user: 'bob' });
    expect(id?.role).toBeUndefined();
  });

  it('uses the multi-session host name and ignores a cookie from another session', () => {
    const id = awsDetector.detect(loadFixture('aws/multi-session.html'));
    expect(id).toMatchObject({ accountId: '111122223333', role: 'ReadOnly', user: 'jane' });
    // The cookie says "other-account" / 444455556666: it must not leak into this tab.
    expect(id?.accountName).toBeUndefined();
    expect(id?.sources).not.toContain('aws:userinfo-cookie');
  });

  it('falls back to the cookie when the page markup is unrecognizable', () => {
    const id = awsDetector.detect(loadFixture('aws/redesigned.html'));
    expect(id).toMatchObject({ accountId: '555566667777', accountName: 'acme-dev', user: 'carol' });
    expect(id?.sources).toEqual(['aws:userinfo-cookie']);
  });

  it('returns null (without throwing) when nothing is recognizable', () => {
    const fixture = loadFixture('aws/redesigned.html');
    expect(awsDetector.detect({ ...fixture, cookie: '' })).toBeNull();
    expect(awsDetector.detect(emptyContext('https://console.aws.amazon.com/'))).toBeNull();
  });

  it('survives a malformed cookie', () => {
    const fixture = loadFixture('aws/sso-role.html');
    const id = awsDetector.detect({ ...fixture, cookie: 'aws-userInfo=%7Bnot-json' });
    expect(id?.accountId).toBe('123456789012');
  });

  it('does not pick up account-ID-shaped numbers from page content', () => {
    const fixture = loadFixture('aws/sso-role.html');
    fixture.doc.querySelector('[data-testid="awsc-copy-accountid"]')?.remove();
    fixture.doc.querySelector('[data-testid="awsc-nav-account-menu-button"] [title]')?.setAttribute('title', 'Admin/jane');
    fixture.doc.querySelector('[data-testid="awsc-nav-account-menu-button"] span span')!.textContent = 'Admin/jane';
    const id = awsDetector.detect({ ...fixture, cookie: '' });
    expect(id?.accountId).toBeUndefined();
    expect(id?.role).toBe('Admin');
  });
});
