import { describe, expect, test } from 'vitest';
import { DELAY_SCALE_MESSAGE, loadConfig } from '../../src/config.js';

describe('GATEWAY_DELAY_SCALE', () => {
  test('defaults to 1', () => {
    expect(loadConfig({ NODE_ENV: 'production' }).GATEWAY_DELAY_SCALE).toBe(1);
  });

  test('delay scale below 1 requires NODE_ENV=test', () => {
    expect(() => loadConfig({ NODE_ENV: 'production', GATEWAY_DELAY_SCALE: '0.5' })).toThrow(DELAY_SCALE_MESSAGE);
    expect(() => loadConfig({ NODE_ENV: 'development', GATEWAY_DELAY_SCALE: '0.1' })).toThrow(DELAY_SCALE_MESSAGE);
    expect(loadConfig({ NODE_ENV: 'test', GATEWAY_DELAY_SCALE: '0.01' }).GATEWAY_DELAY_SCALE).toBe(0.01);
    expect(loadConfig({ NODE_ENV: 'production', GATEWAY_DELAY_SCALE: '2' }).GATEWAY_DELAY_SCALE).toBe(2);
  });

  test('rejects non positive values', () => {
    expect(() => loadConfig({ NODE_ENV: 'test', GATEWAY_DELAY_SCALE: '0' })).toThrow();
    expect(() => loadConfig({ NODE_ENV: 'test', GATEWAY_DELAY_SCALE: 'abc' })).toThrow();
  });
});
