import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { blockNetwork, failOnUnmockedRequests } from './network-guard';

blockNetwork();

afterEach(async () => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
  document.documentElement.classList.remove('dark');
  await failOnUnmockedRequests();
});
