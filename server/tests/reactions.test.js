const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId, msgId;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	const chatRes = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
	chatId = chatRes.body.chat._id;

	const a = await t.socketFor(ann.token);
	msgId = '65f000000000000000000099';
	const sent = t.waitFor(a, 'messageSent');
	a.emit('newMessage', { chatId, message: 'react to this', _id: msgId });
	await sent;
	a.close();
});
after(() => t.stop());

test('reacting via socket updates both participants live and persists on reload', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];

	const liveA = t.waitFor(a, 'messageReactionUpdated');
	const liveB = t.waitFor(b, 'messageReactionUpdated');
	const ack = await new Promise((r) => b.emit('toggleReaction', { messageId: msgId, emoji: '❤️' }, r));

	assert.equal(ack.ok, true);
	assert.deepEqual(ack.reactions, [{ user: bob.user._id, emoji: '❤️' }]);
	assert.deepEqual(await liveA, { chatId, messageId: msgId, reactions: [{ user: bob.user._id, emoji: '❤️' }] });
	assert.deepEqual(await liveB, { chatId, messageId: msgId, reactions: [{ user: bob.user._id, emoji: '❤️' }] });

	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	assert.deepEqual(body.messages[0].reactions, [{ user: bob.user._id, emoji: '❤️' }]);
});

test('one reaction per person per message: changing replaces it and toggling the same emoji removes it', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];

	// Bob changes ❤️ -> 👍
	const ackChange = await new Promise((r) => b.emit('toggleReaction', { messageId: msgId, emoji: '👍' }, r));
	assert.equal(ackChange.ok, true);
	assert.deepEqual(ackChange.reactions, [{ user: bob.user._id, emoji: '👍' }]);

	// Ann also reacts 👍 (both users share the message)
	const liveForBob = t.waitFor(b, 'messageReactionUpdated');
	const ackAnn = await new Promise((r) => a.emit('toggleReaction', { messageId: msgId, emoji: '👍' }, r));
	assert.equal(ackAnn.ok, true);
	assert.equal(ackAnn.reactions.length, 2);
	assert.equal((await liveForBob).reactions.length, 2);

	// Bob clicks 👍 again -> Bob's reaction is removed, Ann's remains
	const ackToggleOff = await new Promise((r) => b.emit('toggleReaction', { messageId: msgId, emoji: '👍' }, r));
	assert.equal(ackToggleOff.ok, true);
	assert.deepEqual(ackToggleOff.reactions, [{ user: ann.user._id, emoji: '👍' }]);
});

test('REST reaction endpoints update and delete reactions and broadcast live events', async () => {
	const a = await t.socketFor(ann.token);
	const livePut = t.waitFor(a, 'messageReactionUpdated');
	const putRes = await t.api('PUT', `/messages/${msgId}/reactions`, { token: bob.token, body: { emoji: '😂' } });
	assert.equal(putRes.status, 200);
	assert.equal(putRes.body.reactions.some((r) => r.user === bob.user._id && r.emoji === '😂'), true);
	await livePut;

	const liveDel = t.waitFor(a, 'messageReactionUpdated');
	const delRes = await t.api('DELETE', `/messages/${msgId}/reactions`, { token: bob.token });
	assert.equal(delRes.status, 200);
	assert.equal(delRes.body.reactions.some((r) => r.user === bob.user._id), false);
	await liveDel;
});

test('outsiders and invalid emojis or message ids are rejected', async () => {
	const c = await t.socketFor(cat.token);
	const b = await t.socketFor(bob.token);

	const outsiderSock = await new Promise((r) => c.emit('toggleReaction', { messageId: msgId, emoji: '🔥' }, r));
	assert.equal(outsiderSock.ok, false);

	const outsiderPut = await t.api('PUT', `/messages/${msgId}/reactions`, { token: cat.token, body: { emoji: '🔥' } });
	assert.equal(outsiderPut.status, 404);

	const outsiderDel = await t.api('DELETE', `/messages/${msgId}/reactions`, { token: cat.token });
	assert.equal(outsiderDel.status, 404);

	const badEmojiSock = await new Promise((r) => b.emit('toggleReaction', { messageId: msgId, emoji: '<script>1</script>' }, r));
	assert.equal(badEmojiSock.ok, false);

	const emptyEmojiSock = await new Promise((r) => b.emit('toggleReaction', { messageId: msgId, emoji: '   ' }, r));
	assert.equal(emptyEmojiSock.ok, false);

	const badEmojiRest = await t.api('PUT', `/messages/${msgId}/reactions`, { token: bob.token, body: { emoji: 'not-emoji' } });
	assert.equal(badEmojiRest.status, 400);

	const badIdRest = await t.api('PUT', '/messages/not-an-id/reactions', { token: bob.token, body: { emoji: '👍' } });
	assert.equal(badIdRest.status, 400);

	const missingMsgRest = await t.api('PUT', '/messages/65f000000000000000000000/reactions', { token: bob.token, body: { emoji: '👍' } });
	assert.equal(missingMsgRest.status, 404);
});
