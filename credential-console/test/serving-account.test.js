import assert from 'node:assert/strict';
import test from 'node:test';
import {
  API_KEY_PLAN,
  servingAccountHeaders,
  servingAccountPlan,
} from '../lib/serving-account.js';

test('serving-account headers are percent-encoded so any alias is a legal header value', () => {
  const headers = servingAccountHeaders({ id: 'acc_1', alias: '主账号 pro' }, { plan: 'pro' });
  assert.equal(headers['x-gateway-account-alias'], encodeURIComponent('主账号 pro'));
  assert.equal(decodeURIComponent(headers['x-gateway-account-alias']), '主账号 pro');
  assert.equal(headers['x-gateway-account-id'], 'acc_1');
  assert.equal(headers['x-gateway-account-plan'], 'pro');
  assert.ok(Object.values(headers).every((value) => /^[\x21-\x7e]+$/.test(value)));
});

test('empty values are left out and a missing account adds nothing', () => {
  assert.deepEqual(servingAccountHeaders(null), {});
  assert.deepEqual(servingAccountHeaders({ id: 'a', alias: '  ' }), { 'x-gateway-account-id': 'a' });
});

test('the plan comes from the usage poll, an API-key account says so, and a failing poll is ignored', () => {
  assert.equal(servingAccountPlan({ id: 'a', provider: 'codex' }, () => ({ plan_type: 'plus' })), 'plus');
  assert.equal(servingAccountPlan({ id: 'a', provider: 'codex' }, () => null), null);
  assert.equal(servingAccountPlan({ id: 'a', provider: 'codex' }, () => { throw new Error('x'); }), null);
  assert.equal(servingAccountPlan({ id: 'a', provider: 'codex', codex_auth: 'api-key' }, () => null), API_KEY_PLAN);
});
