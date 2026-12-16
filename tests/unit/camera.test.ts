import { expect, it } from 'vitest';
import { cameraName } from '../../src/raw/camera.ts';

it('übersetzt Apples Kennung und lässt anderes stehen', () => {
  expect(cameraName('Apple', 'iPhone13,2 back camera')).toBe('Apple iPhone 12');
  expect(cameraName('Fujifilm', 'X-T1')).toBe('Fujifilm X-T1');
  expect(cameraName('Apple', 'iPhone99,9')).toBe('Apple iPhone99,9');
});
