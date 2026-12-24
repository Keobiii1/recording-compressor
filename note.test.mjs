// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { noteText, fileName } from './note.js';
import { readWebhook } from './discord.js';

test('note leaves out what was not filled in', () => {
  assert.equal(noteText({ title: 'Save offline', result: 'failed', details: ' Duplicated ', tester: 'Ana' }), '**Save offline**\n❌ Failed\nDuplicated\nTested by Ana');
  assert.equal(noteText({ title: '', result: '', details: '', tester: '' }), '');
});
test('file name uses the test name, without characters Windows refuses', () => {
  assert.equal(fileName('a.mp4', 'Save: visit / offline?', 0, 1), 'Save visit offline.mp4');
  assert.equal(fileName('Recording 1.mp4', '', 1, 2), 'Recording 1 - small (part 2 of 2).mp4');
});
test('only real Discord webhook links are accepted', () => {
  assert.equal(readWebhook(' https://discordapp.com/api/v10/webhooks/123/ab-C_d '), 'https://discord.com/api/webhooks/123/ab-C_d');
  for (const bad of ['', 'https://discord.com/channels/1/2', 'https://evil.com/api/webhooks/1/a', 'https://discord.com.evil.com/api/webhooks/1/a']) assert.equal(readWebhook(bad), null);
});
