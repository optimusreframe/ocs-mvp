import test from 'node:test';
import assert from 'node:assert/strict';
import { localApiErrorMessage } from './local-api-error-message.js';

test('maps common API failures to fixed messages without reflecting server details', () => {
  const serverSecret = 'Synthetic private response detail';
  for (const status of [400, 401, 403, 404, 409, 412, 422, 429, 503]) {
    const message = localApiErrorMessage(status, serverSecret);
    assert.equal(typeof message, 'string');
    assert.equal(message.includes(serverSecret), false);
  }
  assert.match(localApiErrorMessage(404), /Sin acceso o registro fuera del scope/);
});

test('server failures produce a fixed service message without reflecting infrastructure details', () => {
  for (const status of [500, 502, 504, 599]) {
    assert.equal(
      localApiErrorMessage(status, 'Synthetic proxy or database detail'),
      'El servicio local no pudo completar la solicitud. Revisa la conexión e inténtalo de nuevo.',
    );
  }
});

test('unknown or invalid status values produce a bounded generic message', () => {
  assert.equal(localApiErrorMessage(600), 'La API local respondió con estado 600.');
  assert.equal(localApiErrorMessage(undefined), 'La API local respondió con estado desconocido.');
});
