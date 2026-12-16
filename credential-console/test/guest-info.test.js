import assert from 'node:assert/strict';
import test from 'node:test';

import { GUEST_DEFAULT_MODELS, guestKeyInfo, guestModelList } from '../lib/guest-info.js';
import { GUEST_RELAY_FALLBACK_PRICE } from '../lib/guest-keys.js';

const key = (fields = {}) => ({
  id: 'k1',
  name: 'friend',
  budget_micro_usd: 5_000_000,
  spent_micro_usd: 1_250_000,
  spent_by_provider: { claude: 0, codex: 0, relay: 1_250_000 },
  relay_models: ['deepseek-1214', 'gone-model'],
  requests: 3,
  last_charged_at: '2026-12-16T00:00:00.000Z',
  public_access: false,
  devices: {},
  ...fields,
});

test('a key with only third-party models lists them, priced, for both clients', () => {
  const relay = {
    active: () => true,
    allows: (model) => model === 'deepseek-1214',
    guestPrice: () => ({ row: GUEST_RELAY_FALLBACK_PRICE, priced: false }),
  };
  const info = guestKeyInfo({ key: key(), relay });
  assert.equal(info.remaining_usd, 3.75);
  assert.equal(info.spent_usd_by.third_party, 1.25);
  assert.deepEqual(info.accounts, { claude: false, codex: false });
  assert.deepEqual(info.models.map((model) => [model.id, model.kind, model.available]), [
    ['deepseek-1214', 'third_party', true],
    ['gone-model', 'third_party', false],
  ]);
  assert.deepEqual(info.models[0].clients, ['claude-code', 'codex']);
  assert.equal(info.models[0].price.output_usd_per_m, GUEST_RELAY_FALLBACK_PRICE.output_usd_per_m);
  assert.equal(info.models[0].price.cached_input_usd_per_m, GUEST_RELAY_FALLBACK_PRICE.cached_input_usd_per_m);
});

test('subscription models follow the key\'s accounts, the configured list and the block rules', () => {
  const info = guestKeyInfo({
    key: key({ relay_models: [], devices: { claude: { revoked: false }, codex: { revoked: true } } }),
    models: { claude: ['claude-opus-5-5', 'claude-fable-5-2'], codex: ['gpt-6-luna'] },
    blockRules: [{ id: 'r', enabled: true, patterns: ['claude-fable*'], message_en: 'no', message_zh: '' }],
  });
  assert.deepEqual(info.models.map((model) => model.id), ['claude-opus-5-5']);
  assert.equal(info.models[0].price.input_usd_per_m, 4);
  assert.deepEqual(info.accounts, { claude: true, codex: false });
});

test('the model lists come from the environment or the defaults', () => {
  assert.deepEqual(guestModelList(' a, b ,a,, ', ['x']), ['a', 'b']);
  assert.deepEqual(guestModelList('', GUEST_DEFAULT_MODELS.codex), [...GUEST_DEFAULT_MODELS.codex]);
  assert.deepEqual(guestModelList(undefined, ['x']), ['x']);
});
